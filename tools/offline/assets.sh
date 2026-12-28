#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd -P)
pkg=$1 static=$2
dest=$static/offline
cache=${RWF_ASSET_CACHE:-${XDG_CACHE_HOME:-$HOME/.cache}/rwf/browser}
mkdir -p "$dest/pg" "$cache"
tmp=$(mktemp -d "$cache/.pglite-XXXXXXXX")
trap 'rm -r "$tmp"' EXIT
version=0.6.4
sha=d148a7fdf80d9268334514679fb33dda91e3c7e6693bbedc4475e26b4e5da855
archive=pglite-$version.tgz
if [[ ! -f $cache/$archive ]]; then
    curl -fsS --retry 2 "https://registry.npmjs.org/@electric-sql/pglite/-/$archive" -o "$tmp/$archive"
    [[ $(openssl dgst -sha256 -r <"$tmp/$archive" | cut -d' ' -f1) == "$sha" ]]
    mv "$tmp/$archive" "$cache/"
fi
[[ $(openssl dgst -sha256 -r <"$cache/$archive" | cut -d' ' -f1) == "$sha" ]] || { echo 'PGlite checksum mismatch' >&2; exit 1; }
tar -xf "$cache/$archive" -C "$tmp" package/dist package/LICENSE
cp "$tmp/package/LICENSE" "$tmp/package/dist/"{*.js,*.wasm,pglite.data} "$dest/pg/"
cp "$pkg/"{routes.wasm,offline.json} "$root"/browser/offline-*.mjs "$dest/"
dev=false
if [[ ${3:-} == dev ]]; then
    dev=true
    cp "$root"/browser/devtools-{network,replica}.mjs "$dest/"
    sed -i 's|^const inspector = null;$|import * as inspector from "/static/devtools.mjs";|' "$dest/offline-client.mjs"
    sed -i 's/^const DEV = false;$/const DEV = true;/' "$dest/offline-worker.mjs"
    sed -i 's|^const inspector = null;$|import * as inspector from "./devtools-replica.mjs";|' "$dest/offline-worker.mjs"
fi
printf '\nimport "/_rwf/offline/offline-client.mjs";\n' >> "$static/rwf-htmx.mjs"
cat >> "$static/rwf-auto-refresh.mjs" <<'JS'

document.addEventListener('rwf:offline-refresh', event => {
  patch({kind:'page',target:document.body},event.detail);
});
JS
# Only public static files enter Cache Storage. Never list viewer or HTML responses.
(
    cd "$static"
    find . -type f ! -name sw.js ! -path './swagger-ui/*' | LC_ALL=C sort > "$tmp/files"
    hash=$(while IFS= read -r file; do openssl dgst -sha256 "$file"; done < "$tmp/files" | openssl dgst -sha256 -r | cut -d' ' -f1)
    printf "const DEV=%s;\nconst CACHE='rwf-shell-%s';\nconst ASSETS=" "$dev" "$hash"
    jq -Rsc 'split("\n")[:-1] | map(if startswith("./offline/") then "/_rwf/"+.[2:] else "/static/"+.[2:] end)' "$tmp/files"
    if [[ $dev == true ]]; then sed 's/^export //' "$root/browser/devtools-network.mjs"; fi
    cat "$root/browser/offline-sw.js"
) > "$dest/sw.js"
