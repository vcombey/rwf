#!/usr/bin/env bash
# Exercise the exact Pages files with a local substitute for the download.
set -euo pipefail
tests=$(cd "$(dirname "$0")" && pwd -P)
export downloads=$(cd "${1:?CLI distribution directory required}" && pwd -P)
tmp=$(mktemp -d)
trap 'rm -r "$tmp"' EXIT
export HOME=$tmp XDG_CACHE_HOME="$tmp/cache" PATH="$tmp/.local/bin:$tmp:$PATH"
cd "$tmp"
cat >curl <<'CURL'
#!/usr/bin/env bash
set -eu
[[ $2 == https://vcombey.github.io/rwf/cli/rwf-* ]]
if [[ $2 == *.sha256 ]]; then
    cat "$downloads/${2##*/}"
else
    cp "$downloads/${2##*/}" "$4"
    if [[ ${corrupt:-} ]]; then echo damaged >>"$4"; fi
fi
CURL
chmod +x curl
bash "$downloads/install.sh"
rwf --version
rwf new 'hello world'
test -f 'hello world/routes/hello/[name]/get.rt'
rwf db check --app 'hello world'
rwf new journal --journal
test -s journal/migrations/000_journal_schema.sql
test -s journal/migrations/001_offline.sql
test -s journal/migrations/002_eager.sql
test -s journal/eager/users.rt
test -s journal/fixtures.sql
test ! -e journal/.rwf_session_key
cd journal/routes
if rwf start --port 65536 2>log; then exit 1; fi
grep -q 'Invalid port' log
cache=$XDG_CACHE_HOME
if [[ $(uname -s) == Darwin ]]; then cache="$HOME/Library/Caches"; fi
test -f "$cache"/rwf/versions/*/tools/start.sh
test -f "$cache"/rwf/versions/*/tools/offline/wasm.mjs
test -f "$cache"/rwf/versions/*/tools/offline/views.mjs
test -f "$cache"/rwf/versions/*/host/eager_sync.rt
if corrupt=1 rwf update 2>log; then exit 1; fi
grep -q 'checksum mismatch' log
rwf --version
rwf update
rwf --version
echo 'PASS packaged install, starter, Journal, nested discovery and atomic update'
python3 "$tests/start_browser.py"
