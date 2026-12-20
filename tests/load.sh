#!/usr/bin/env bash
# Only run on a fresh Journal fixture database that has no other clients.
set -euo pipefail
app=${1:?absolute path to the verified Journal executable}
: "${PGDATABASE:?set the disposable fixture database name}"
tmp=$(mktemp -d)
pid=
cleanup() {
    if [[ -n $pid ]]; then kill "$pid" 2>/dev/null || :; wait "$pid" || :; fi
    rm -r "$tmp"
}
trap cleanup EXIT
connections() {
    psql -XAtq -c "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND backend_type='client backend' $1"
}
[[ $(connections '') == 0 ]]
RWF_WORKERS=1 "$app" --serve auto "$tmp/port" >"$tmp/log" 2>&1 &
pid=$!
for ((i=0;i<150;i++)); do [[ ! -s $tmp/port ]] || break; sleep .1; done
port=$(cat "$tmp/port")
# Hold a table lock briefly so all requests can be observed in flight.
psql -Xq -v ON_ERROR_STOP=1 -c 'BEGIN; LOCK TABLE articles IN ACCESS EXCLUSIVE MODE; SELECT pg_sleep(5); ROLLBACK;' >/dev/null &
locker=$!
for ((i=0;i<100;i++)); do [[ $(connections "AND wait_event='PgSleep'") == 0 ]] || break; sleep .02; done
jobs=()
for ((i=0;i<12;i++)); do
    (
        exec 7<>"/dev/tcp/127.0.0.1/$port"
        printf 'GET / HTTP/1.1\r\nHost: 127.0.0.1:%s\r\nConnection: close\r\n\r\n' "$port" >&7
        cat <&7 >"$tmp/$i"
        grep -q '^HTTP/1.1 200' "$tmp/$i"
    ) &
    jobs+=("$!")
done
peak=0
for ((i=0;i<100;i++)); do
    n=$(connections "AND wait_event_type='Lock'")
    if (( n > peak )); then peak=$n; fi
    (( peak < 12 )) || break
    sleep .04
done
wait "$locker"
for job in "${jobs[@]}"; do wait "$job"; done
echo "12 parallel requests, $peak blocked database connections"
[[ $peak == 12 ]]
# One worker multiplexed these requests. Idle leases are reset for reuse.
[[ $(connections "AND state='idle'") == 12 ]]
[[ $(connections "AND state LIKE 'idle in transaction%'") == 0 ]]
exec 7<>"/dev/tcp/127.0.0.1/$port"
printf 'GET / HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n' >&7
cat <&7 >"$tmp/reuse"
grep -q '^HTTP/1.1 200' "$tmp/reuse"
[[ $(connections '') == 12 ]]
kill "$pid"
wait "$pid" || :
pid=
for ((i=0;i<100;i++)); do [[ $(connections '') != 0 ]] || break; sleep .04; done
[[ $(connections '') == 0 ]]
echo 'PASS one worker multiplexed 12 requests, reused an idle lease and released the pool at shutdown'
