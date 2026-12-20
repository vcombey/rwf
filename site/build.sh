#!/usr/bin/env bash
# Export static documents and index the very same sources used by the demos.
set -euo pipefail
cd "$(dirname "$0")/.."
base=${PAGES_BASE_PATH-/rwf}
out=${1:-dist}
[[ $base =~ ^(/[a-zA-Z0-9_-]+)*$ ]] || exit 1
[[ ! -e $out ]] || { echo "Choose a new output directory" >&2; exit 1; }
mkdir -p "$out"
cp -R site/assets "$out/"
touch "$out/.nojekyll"
cp browser/rwf-{htmx,layout}.mjs "$out/assets/"
# Use the same pinned browser distributions as the application.
(
    lock=$PWD/tools/archives.json
    cache=${RWF_ASSET_CACHE:-${XDG_CACHE_HOME:-$HOME/.cache}/rwf/browser}
    mkdir -p "$cache"
    tmp=$(mktemp -d "$cache/.site-XXXXXXXX")
    trap 'rm -r "$tmp"' EXIT
    extract_dir=$tmp
    source tools/archives.sh
    unpack htmx.org package/dist/htmx.min.js package/LICENSE
    cp "$tmp/package/dist/htmx.min.js" "$out/assets/"
    cp "$tmp/package/LICENSE" "$out/assets/htmx.LICENSE.txt"
    unpack morphdom package/dist/morphdom-esm.js package/LICENSE
    cp "$tmp/package/dist/morphdom-esm.js" "$out/assets/morphdom.mjs"
    cp "$tmp/package/LICENSE" "$out/assets/morphdom.LICENSE.txt"
)
list="$out/sources.list"
find src host compiler native examples starter -type f \( -name '*.rt' -o -name '*.yaml' -o -name '*.sql' -o -name '*.antt' -o -name '*.mjs' -o -name 'README.md' -o -name 'messages.mf2.json' \) | LC_ALL=C sort > "$list"
COPYFILE_DISABLE=1 tar -czf "$out/assets/journal.tar.gz" -T "$list"
while IFS= read -r file; do jq -Rsc --arg file "$file" '{($file):.}' <"$file"; done < "$list" |
jq -sc 'add' > "$out/assets/source.json"
unlink "$list"
for locale in en fr; do
    jq -c --arg lang "$locale" '[.[].pages[] | {slug, title:.title[if $lang=="fr" then 1 else 0 end], intro:.intro[if $lang=="fr" then 1 else 0 end]}]' site/guide.json >"$out/assets/$locale.json"
    jq -cn --rawfile shell site/templates/document.html --rawfile landing site/templates/index.html \
        --rawfile explorer site/templates/code.html --slurpfile files "$out/assets/source.json" \
        --arg locale "$locale" --arg base "$base" --argjson groups "$(cat site/guide.json)" -f site/pages.jq |
    while IFS= read -r page; do
        path=$(jq -r .path <<<"$page")
        mkdir -p "$out/${path%/*}"
        jq -r .body <<<"$page" >"$out/$path"
    done
done
