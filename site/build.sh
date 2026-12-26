#!/usr/bin/env bash
# Export static documents and index the very same sources used by the demos.
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ -f .env ]]; then set -a; source .env; set +a; fi
base=${PAGES_BASE_PATH-/rwf}
out=${1:-dist}
[[ $base =~ ^(/[a-zA-Z0-9_-]+)*$ ]] || exit 1
[[ ! -e $out ]] || { echo "Choose a new output directory" >&2; exit 1; }
mkdir -p "$out"
cp -R site/assets "$out/"
cp site/agent.md "$out/"
touch "$out/.nojekyll"
cp browser/rwf-{htmx,layout,loading}.mjs "$out/assets/"
# Browser analytics settings come from the environment; empty values leave PostHog off.
jq -rn --arg token "${POSTHOG_PROJECT_TOKEN-}" --arg host "${POSTHOG_HOST-}" \
    '@json "export const token = \($token)\nexport const host = \($host)"' >"$out/assets/posthog-config.mjs"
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
# Only tracked app files belong in the explorer and its downloadable project.
out=$(cd "$out" && pwd -P)
read_sources() {
    while IFS= read -r file; do
        jq -Rsc --arg file "$file" '{($file):.}' <"$file"
    done | jq -sc 'add'
}
(
    cd examples
    git ls-files -- journal > "$out/journal.list"
    COPYFILE_DISABLE=1 tar -czf "$out/assets/journal.tar.gz" -T "$out/journal.list"
    cd journal
    sed 's,^journal/,,' "$out/journal.list" | read_sources > "$out/assets/source.json"
)
unlink "$out/journal.list"

# Keep source excerpts for other guide chapters out of the public Journal index.
jq -r '.. | objects | .file // empty' site/guide.json | LC_ALL=C sort -u | read_sources > "$out/guide-sources.json"
repo="https://github.com/vcombey/rwf/blob/$(git rev-parse HEAD)"
# Link calls to the framework API on GitHub without bundling the runtime.
{
    printf 'export const framework = "%s/src/rwf.rt"\n' "$repo"
    printf 'export const api = new Map('
    awk '/^pub (async )?(fn|struct|enum|type|const|trait) / || /^macro_rules! / {
        name = $2 == "async" ? $4 : ($1 == "pub" ? $3 : $2)
        sub(/[^a-zA-Z0-9_].*/, "", name)
        print name, NR
    }' src/rwf.rt | jq -Rsc 'split("\n") | map(select(length > 0) | split(" ") | [.[0], (.[1]|tonumber)])'
    echo ')'
} > "$out/assets/framework.mjs"
for locale in en fr; do
    jq -c --arg lang "$locale" '[.[].pages[] | {slug, title:.title[if $lang=="fr" then 1 else 0 end], intro:.intro[if $lang=="fr" then 1 else 0 end]}]' site/guide.json >"$out/assets/$locale.json"
    jq -cn --rawfile shell site/templates/document.html --rawfile landing site/templates/index.html \
        --rawfile explorer site/templates/code.html --arg repo "$repo" --slurpfile files "$out/guide-sources.json" \
        --arg locale "$locale" --arg base "$base" --argjson groups "$(cat site/guide.json)" -f site/pages.jq |
    while IFS= read -r page; do
        path=$(jq -r .path <<<"$page")
        mkdir -p "$out/${path%/*}"
        jq -r .body <<<"$page" >"$out/$path"
    done
done
unlink "$out/guide-sources.json"
