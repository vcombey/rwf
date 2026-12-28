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
"$cli" new journal --journal
unexpected=$(LC_ALL=C find hello journal -name '*[A-Z]*' ! -name README.md)
[[ -z $unexpected ]] || { echo "Expected lowercase application paths: $unexpected" >&2; exit 1; }
[[ -s journal/migrations/000_journal_schema.sql && -s journal/fixtures.sql ]]
bash "${cli%/*}/tools/stage.sh" app "$dir/verified" journal journal
for folder in specs proofs; do
    cmp "journal/$folder/lib.antt" "verified/$folder/Lib.antt"
done
# Cross two batch boundaries. Treat both jq syntax in paths and UTF-8 source
# contents as data, and rediscover the files after a rename and a removal.
mkdir packed
for ((i=0; i<128; i++)); do printf 'module %s\n' "$i" >"packed/$i.rt"; done
odd=$'a $foo "bar"\n.rt'
printf 'été\n$foo\n' >"packed/$odd"
bash "${cli%/*}/tools/stage.sh" app "$dir/first" packed hello
jq -e --arg odd "$odd" 'length == 129 and .[$odd] == "été\n$foo\n" and
    (. as $files | all(range(0;128); $files["\(.).rt"] == "module \(.)\n"))' first/source.json >/dev/null
mv "packed/$odd" packed/renamed.rt
unlink packed/0.rt
bash "${cli%/*}/tools/stage.sh" app "$dir/second" packed hello
jq -e --arg odd "$odd" 'length == 128 and .["renamed.rt"] == "été\n$foo\n" and
    (has($odd) or has("0.rt") | not)' second/source.json >/dev/null
echo 'PASS batched staging, special paths, renames and deletions'
# A downloaded project has the same installation path as any local app.
cat >psql <<'PSQL'
#!/bin/sh
set -eu
test "$1 $2 $3 $4 $5" = "-X -v ON_ERROR_STOP=1 -1 -f"
test $# -eq 6
grep -q 'rwf_runtime.change_notifications' "$6"
grep -q 'FUNCTION rwf_notify_table_change' "$6"
echo installed >refresh-log
PSQL
chmod +x psql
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
    echo '{"routes/new/[id]/comments/[comment_id]/get.rt":"test"}' >missing.json
    exit
fi
echo '{"route_home.rt":"routes/get.rt"}' >sources.json
echo '{}' >openapi.json
jq -e 'has("model/account/login.rt")' source.json >/dev/null || exit 1
mkdir -p model/account
echo '#![dialect(Rust)]' >model/account/login.rt
if test "${1:-}" = --incremental; then
    if test -f .rwf-previous; then cat .rwf-previous >> "$EVENTS.cache"
    else echo cold >> "$EVENTS.cache"; fi
    jq -r '.["model/account/login.rt"]' source.json | head -1 >.rwf-next
fi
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
stub='hello/routes/new/[id]/comments/[comment_id]/get.rt'
grep -qx test "$stub"
echo edited >"$stub"
"$cli" sync --app hello
grep -qx edited "$stub"
for invalid in '[]' '[id' 'id]' '[0id]' '[a-b]' 'foo[id]' '[../outside]'; do
    jq -n --arg segment "$invalid" '{"routes/\($segment)/get.rt":"invalid"}' >invalid.json
    if bash "${cli%/*}/tools/sync.sh" hello invalid.json; then exit 1; fi
done
echo 'PASS nested parameter folders and rejection of malformed segments'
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
: >events.cache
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
# First rebuild sees the previous verdict. The rejected source must never
# become a reusable snapshot. An obsolete but verified build may be reused.
[[ $(cat events.cache) == $'cold\n#![dialect(Rust)]\n#![dialect(Rust)]\nintermediate' ]]
if kill -0 "$initial" 2>/dev/null; then exit 1; fi
# A corrupted snapshot and a different verified generator both force misses.
for sum in "$dir"/rwf-*/generator.sum; do
    [[ -s $sum ]]
    echo corrupted >"${sum%.sum}"
done
echo changed >hello/model/account/login.rt
await_event served 3
echo '# different generator' >>generator
echo another >hello/model/account/login.rt
await_event served 4
[[ $(tail -2 events.cache) == $'cold\ncold' ]]
echo 'PASS dev discards corrupted and incompatible snapshots'
echo 'PASS dev keeps the previous process on failure and discards obsolete builds'
