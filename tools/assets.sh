#!/usr/bin/env bash
# Fetch only the browser distributions. Do not run package install hooks.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd -P)
dest=$1
mkdir -p "$dest"
if [[ -d $2/static ]]; then cp -R "$2/static/." "$dest/"; fi
# The adjacent contract is the one generated for this build.
spec=$(dirname "$dest")/openapi.json
[[ -f $spec ]] || { echo 'Missing generated OpenAPI contract' >&2; exit 1; }
jq -e 'any(.. | objects; has("text/html"))' "$spec" >/dev/null || exit 0
project=$2
uses() {
    find "$project" -type f \( -name '*.rt' -o -name '*.mjs' -o -name '*.js' \) -exec grep -Fl "$1" {} + | grep . >/dev/null
}
cache=${RWF_ASSET_CACHE:-${XDG_CACHE_HOME:-$HOME/.cache}/rwf/browser}
mkdir -p "$cache"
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
if uses marked.mjs; then copy_asset marked lib/marked.esm.js marked.mjs; fi
if uses purify.mjs; then copy_asset dompurify dist/purify.es.mjs purify.mjs; fi
cp "$root"/browser/rwf-*.mjs "$dest/"
if [[ ${3:-} == dev ]]; then
    # Ship only route templates. No extra OpenAPI request, even on a cold offline start.
    jq -c '.paths | keys' "$spec" | sed 's/^/const templates = /;s/$/;/' > "$dest/devtools.mjs"
    cat "$root/browser/devtools.mjs" >> "$dest/devtools.mjs"
    cp "$root"/browser/devtools-{panel,diagnostics,network,views,style,icons}.mjs "$dest/"
    printf '\nimport "./devtools.mjs";\n' >> "$dest/rwf-htmx.mjs"
    sed -i 's|^const inspect = null;$|import {trace as inspect} from "./devtools.mjs";|' "$dest/rwf-auto-refresh.mjs"
    sed -i "s|^let simulatedOutage=false;$|let simulatedOutage=['offline','unavailable'].includes(window.rwfDevtools.health().network);|" "$dest/rwf-auto-refresh.mjs"
fi
if uses 'swagger()'; then
    mkdir -p "$dest/swagger-ui"
    unpack swagger-ui-dist package/swagger-ui.css package/swagger-ui-bundle.js
    cp "$tmp/package/"swagger-ui* "$dest/swagger-ui/"
    cp "$root/browser/swagger-ui-init.js" "$dest/swagger-ui/"
fi
if uses /static/ui-sdk/; then
    mkdir -p "$dest/ui-sdk"
    unpack @ui-sdk/web package/browser
    (cd "$tmp/package/browser" && find web.js web -type f -name '*.js' -print0 | tar -cf - --null -T -) | tar -xf - -C "$dest/ui-sdk"
fi
