#!/usr/bin/env bash
# Fetch only the browser distributions. Do not run package install hooks.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd -P)
journal=$root/examples/journal
dest=$1
mkdir -p "$dest"
if [[ -d $2/static ]]; then cp -R "$2/static/." "$dest/"; fi
[[ $2 == "$journal" ]] || exit 0
cache=${RWF_ASSET_CACHE:-${XDG_CACHE_HOME:-$HOME/.cache}/rwf/browser}
mkdir -p "$cache" "$dest/swagger-ui" "$dest/ui-sdk"
tmp=$(mktemp -d "$cache/.install-XXXXXXXX")
trap 'rm -r "$tmp"' EXIT
# Resolve versions and integrity together from the lockfile.
lock=$root/tools/archives.json
extract_dir=$tmp
source "$root/tools/archives.sh"
copy_asset() {
    unpack "$1" "package/$2"
    cp "$tmp/package/$2" "$dest/$3"
}
copy_asset htmx.org dist/htmx.min.js htmx.min.js
copy_asset morphdom dist/morphdom-esm.js morphdom.mjs
copy_asset marked lib/marked.esm.js marked.mjs
copy_asset dompurify dist/purify.es.mjs purify.mjs
unpack swagger-ui-dist package/swagger-ui.css package/swagger-ui-bundle.js
cp "$tmp/package/"swagger-ui* "$dest/swagger-ui/"
unpack @ui-sdk/web package/browser
(cd "$tmp/package/browser" && find web.js web -type f -name '*.js' -print0 | tar -cf - --null -T -) | tar -xf - -C "$dest/ui-sdk"
cp "$root"/browser/rwf-*.mjs "$dest/"
cp "$root/browser/swagger-ui-init.js" "$dest/swagger-ui/"
