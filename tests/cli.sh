#!/usr/bin/env bash
# No compiler or database needed. The program stand-in never opens a socket.
set -euo pipefail
cli=$(cd "$(dirname "$0")/.." && pwd -P)/rwf
dir=$(mktemp -d "${TMPDIR:-/tmp}/rwf-cli-XXXXXXXX")
active=
cleanup() {
    if [[ -n $active ]]; then kill "$active" 2>/dev/null || :; wait "$active" || :; fi
    rm -r "$dir"
}
trap cleanup EXIT
cd "$dir"
export PATH="$dir:$PATH" RATTLE_ROOT=$dir TMPDIR=$dir EVENTS=$dir/events FAIL=none
unset DATABASE_URL
"$cli" new --out hello
if "$cli" check 2>log; then exit 1; fi
grep -q 'No openapi.yaml found' log
mkdir -p hello/model/account
echo '#![dialect(Rust)]' > hello/model/account/login.rt
if "$cli" new --out hello 2>log; then exit 1; fi
"$cli" new --out laws
mkdir laws/specs
if bash "${cli%/*}/tools/stage.sh" app "$dir/partial" laws laws 2>log; then exit 1; fi
grep -q 'Missing application verification source specs/policy.rt' log
touch laws/policy.rt
if bash "${cli%/*}/tools/stage.sh" app "$dir/collision" laws laws 2>log; then exit 1; fi
grep -q 'policy.rt conflicts with the verification library specs/policy.rt' log
# A downloaded project has the same installation path as any local app.
cat >psql <<'PSQL'
#!/bin/sh
set -eu
test "$1 $2 $3 $4 $5" = "-X -v ON_ERROR_STOP=1 -1 -f"
grep -q 'FUNCTION rwf_watch' "$6"
test "$7" = -f
cmp "$8" hello/refresh.sql
echo installed >refresh-log
PSQL
chmod +x psql
if "$cli" install-refresh --app hello 2>log; then exit 1; fi
grep -q 'No refresh.sql' log
echo 'SELECT 1;' >hello/refresh.sql
"$cli" install-refresh --app hello
grep -q installed refresh-log
cat >bazel <<'BAZEL'
#!/bin/sh
set -eu
pkg=$(basename "$2" :app)
grep -q 'proved = True' "$pkg/BUILD.bazel"
mkdir -p "bazel-bin/$pkg"
if test -f "$pkg/contract.rt"; then
    cp generator "bazel-bin/$pkg/app"
    echo "$pkg" >> "$EVENTS.labels"
    echo generator >> "$EVENTS"
    test "$FAIL" != generator
else
    test -f "$pkg/http.rt" && test -f "$pkg/channel.rt"
    grep -q "const_eval = True" "$pkg/BUILD.bazel"
    cp program "bazel-bin/$pkg/app"
    echo program >> "$EVENTS"
    echo "$pkg/route_home.rt:4:12: diagnostic" >&2
    test "$FAIL" != program
    if test -f reject; then echo failed >> "$EVENTS"; exit 1; fi
    if test -f delay; then echo started >> "$EVENTS"; sleep 1; fi
fi
BAZEL
cat >generator <<'GEN'
#!/bin/sh
if test "${1:-}" = --sync; then
    echo '{"routes/new/get.rt":"test"}' >missing.json
    exit
fi
echo '{"route_home.rt":"routes/get.rt"}' >sources.json
echo '{}' >openapi.json
jq -e 'has("model/account/login.rt")' source.json >/dev/null || exit 1
mkdir -p model/account
echo '#![dialect(Rust)]' >model/account/login.rt
echo generated >> "$EVENTS"
GEN
cat >program <<'APP'
#!/bin/sh
port=$2
if [ "$port" = auto ]; then port=8091; fi
echo "$port" >"$3"
echo "served $$ $2" >> "$EVENTS"
exec sleep 60
APP
chmod +x bazel generator program
for FAIL in generator program; do
    for mode in build dev; do
        : >events
        if "$cli" "$mode" --out result --app hello 2>log; then exit 1; fi
        grep -q 'verification failed' log
        if [[ $FAIL == program ]]; then
            grep -q 'hello/routes/get.rt:4:12:' log
            [[ $(cat events) == $'generator\ngenerated\nprogram' ]]
        else
            [[ $(cat events) == generator ]]
        fi
        [[ ! -e result && -z $(find . -maxdepth 1 \( -name '.rwf-*' -o -name 'rwf_*' \) -print) ]]
    done
done
FAIL=none
"$cli" sync --app hello
echo edited >hello/routes/new/get.rt
"$cli" sync --app hello
grep -qx edited hello/routes/new/get.rt
for url in 'postgres://local:password@localhost/test' 'postgres://external/db' 'postgres://127.0.0.1/db?host=example' 'postgres://localhost/name%2Fother'; do
    if DATABASE_URL=$url "$cli" check --app hello 2>log; then exit 1; fi
done
DATABASE_URL='postgresql://j%6Furnal@localhost:5432/journal' "$cli" build --out result --app hello 2>log
[[ -x result/app && -f result/openapi.json && -s result/COIL-LICENSE ]]
"$cli" generate --app hello --out generated
[[ -f generated/model/account/login.rt && -e generated/openapi.json && ! -e generated/source.json ]]
[[ -s generated/coil_dep/src/lib.rs && -s generated/coil_dep/proofs/Lib.antt && -s generated/coil_dep/BUILD.bazel ]]
[[ -s generated/rwf_host/proofs/Lib.antt && -s generated/rwf_host/rules.rt ]]
grep -Fq '#![total]' generated/rwf_host/rules.rt
cmp generated/coil_dep/LICENSE result/COIL-LICENSE
# Never trust a cache hit until the archive has been checked.
mkdir bad-cache
rev=$(sed -n 's/^rev=//p' "${cli%/*}/tools/coil.sh")
printf 'corrupt' >"bad-cache/coil-$rev.tar.gz"
if RWF_ASSET_CACHE="$dir/bad-cache" "$cli" check --app hello 2>log; then exit 1; fi
grep -q 'Coil checksum mismatch' log
echo 'PASS runtime source staging, license and corrupted cache rejection'
echo 'PASS build and dev require both verdicts, map diagnostics and reject remote database URLs'
: >events.labels
: >events
"$cli" dev --app hello >log 2>&1 &
active=$!
await_event() {
    for ((i=0; i<240; i++)); do
        if [[ $(grep -c "^$1" events || :) == "$2" ]]; then return; fi
        kill -0 "$active" || break
        sleep 0.05
    done
    cat log events >&2
    exit 1
}
await_event served 1
initial=$(awk '/served/ {print $2}' events)
touch reject
echo broken >hello/model/account/login.rt
await_event failed 1
kill -0 "$initial"
mv reject delay
echo intermediate >hello/model/account/login.rt
await_event started 1
echo final >hello/model/account/login.rt
mv delay done
await_event served 2
[[ $(awk '/served/ {print $3}' events) == $'auto\n8091' ]]
[[ $(sort -u events.labels | wc -l) -eq 1 ]]
[[ $(grep -c '^generator' events) == 4 ]]
if kill -0 "$initial" 2>/dev/null; then exit 1; fi
echo 'PASS dev keeps the previous process on failure and discards obsolete builds'
