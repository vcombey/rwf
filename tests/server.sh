#!/usr/bin/env bash
# Only run on isolated Linux against the fully verified starter binary.
set -euo pipefail
app=${1:?absolute path to a verified starter}
tmp=$(mktemp -d)
first= second=
cleanup() {
    for pid in "$first" "$second"; do
        if [[ -n $pid ]]; then kill "$pid" 2>/dev/null || :; wait "$pid" || :; fi
    done
    rm -r "$tmp"
}
trap cleanup EXIT
ready() {
    for ((i=0;i<150;i++)); do
        if [[ -s $tmp/$1 ]]; then return; fi
        sleep 0.1
    done
    cat "$tmp/log" >&2
    exit 1
}
"$app" --serve auto "$tmp/a" >>"$tmp/log" 2>&1 &
first=$!
ready a
[[ $(cat "$tmp/a") == 8000 ]]
"$app" --serve auto "$tmp/b" >>"$tmp/log" 2>&1 &
second=$!
ready b
port=$(cat "$tmp/b")
[[ $port != 8000 ]]
if "$app" --serve 8000 >>"$tmp/log" 2>&1; then exit 1; fi
grep -q 'Cannot listen on 127.0.0.1:8000' "$tmp/log"
request() {
    exec 7<>"/dev/tcp/127.0.0.1/$port"
    printf 'GET /hello/Ada?private=secret-test HTTP/1.1\r\nAccept: application/json\r\n\r\n' >&7
    cat <&7 >"$tmp/response"
    exec 7>&-
    grep -q '^HTTP/1.1 200' "$tmp/response"
    grep -q '"name":"Ada"' "$tmp/response"
}
request
# Keep the input incomplete, then check overload and recovery.
fds=()
for ((i=0;i<64;i++)); do
    exec {fd}<>"/dev/tcp/127.0.0.1/$port"
    fds+=("$fd")
done
# Let all worker loops accept the backlog before the overflow probe.
sleep 0.3
exec 8<>"/dev/tcp/127.0.0.1/$port"
read -r -t 5 status <&8
exec 8>&-
[[ $status == 'HTTP/1.1 503 '* ]]
for fd in "${fds[@]}"; do exec {fd}>&-; done
sleep 0.4
request
grep -q '"cause":"capacity"' "$tmp/log"
grep -q '"operation":"hello".*"duration_ms":' "$tmp/log"
if grep -q secret-test "$tmp/log"; then exit 1; fi
echo 'PASS auto port 8000, occupied port fallback, explicit collision, 64 active connections, overload and recovery'
