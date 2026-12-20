#!/usr/bin/env bash
# Run from a verified Journal build in an isolated Linux network namespace.
set -euo pipefail
export LC_ALL=C
app=${1:?absolute path to the verified executable}
: "${PGDATABASE:?use a fresh disposable Journal database}"
tmp=$(mktemp -d)
pid=
cleanup() {
    if [[ -n $pid ]]; then kill "$pid" 2>/dev/null || :; wait "$pid" || :; fi
    if [[ ${ok:-} != yes ]]; then tail -10 "$tmp/log" >&2; fi
    rm -r "$tmp"
}
trap cleanup EXIT
listeners() {
    psql -XAtq -c "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND application_name='rwf-rattle' AND query='LISTEN rwf_rattle'"
}
[[ $(listeners) == 0 ]]
RWF_WORKERS=2 "$app" --serve auto "$tmp/port" >"$tmp/log" 2>&1 &
pid=$!
for ((i=0;i<150;i++)); do [[ ! -s $tmp/port ]] || break; sleep .1; done
port=$(cat "$tmp/port")
ws=()
for ((i=0;i<70;i++)); do
    exec {fd}<>"/dev/tcp/127.0.0.1/$port"
    printf 'GET /_rwf/live HTTP/1.1\r\nHost: 127.0.0.1:%s\r\nOrigin: http://127.0.0.1:%s\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Protocol: rwf3\r\n\r\n' "$port" "$port" >&"$fd"
    read -r -t 5 status <&"$fd"
    [[ $status == 'HTTP/1.1 101 '* ]]
    while read -r -t 5 line <&"$fd"; do [[ $line != $'\r' ]] || break; done
    ws+=("$fd")
done
[[ $(listeners) == 1 ]]
threads=(/proc/"$pid"/task/*)
(( ${#threads[@]} >= 2 && ${#threads[@]} < 10 ))
exec 7<>"/dev/tcp/127.0.0.1/$port"
printf 'GET / HTTP/1.1\r\nHost: 127.0.0.1:%s\r\nConnection: close\r\n\r\n' "$port" >&7
cat <&7 >"$tmp/page"
grep -q '^HTTP/1.1 200' "$tmp/page"
for fd in "${ws[@]}"; do
    printf '\211\200\000\000\000\000' >&"$fd"
    IFS= read -r -t 5 -N 1 pong <&"$fd"
    [[ $pong == $'\212' ]]
    exec {fd}>&-
done
ok=yes
echo "PASS 70 live sockets, ${#threads[@]} threads, 1 PostgreSQL LISTEN, HTTP 200 and 70 pongs"
