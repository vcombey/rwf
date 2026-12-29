#!/usr/bin/env bash
# Export static documents and index the very same sources used by the demos.
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ -f .env ]]; then set -a; source .env; set +a; fi
base=${PAGES_BASE_PATH-/rwf}
out=${1:-dist}
guide=${2:-site/guide.json}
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

# Keep the compiler, editorial data and HTTP headers
# outside the public directory even on a failed build.
work=$(mktemp -d)
work=$(cd "$work" && pwd -P)
trap 'rm -r "$work"' EXIT
# Keep source excerpts for other guide chapters out of the public Journal index.
jq -r '.. | objects | .file // empty' "$guide" | LC_ALL=C sort -u | read_sources > "$work/guide-sources.json"
repo="https://github.com/vcombey/rwf/blob/$(git rev-parse HEAD)"
# Resolve framework entry points against the commit visitors will open.
hook() {
    local line
    line=$(git grep -n -F -m1 "$3" HEAD -- "$2" | cut -d: -f3)
    printf '  ["%s", "%s/%s#L%s"],\n' "$1" "$repo" "$2" "$line"
}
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
    echo 'export const hooks = new Map(['
    hook auth.rt:login_url host/host.rt 'generated::login_url()'
    hook mcp.rt:tools compiler/routes.rt 'crate::mcp::tools()'
    hook offline.rt:routes tools/offline/catalog.mjs 'pub fn routes\('
    hook routes/get.rt:preview_message compiler/routes.rt '::preview_message({en}'
    hook routes/layout.rt:layout compiler/routes.rt '::layout(child'
    hook routes/loading.rt:loading compiler/loading.rt '::loading({arg})'
    hook routes/error.rt:error compiler/routes.rt '("error",500)'
    hook routes/not_found.rt:not_found compiler/routes.rt '("not_found",404)'
    echo '])'
} > "$out/assets/framework.mjs"
bash tools/stage.sh generator "$work/gen"
bash tools/stage.sh app "$work/app" "$PWD/site/app" "$PWD/site/app"
cp tests/compile.sh site/render.sh "$work/"
# Expand the chapter path from the same contract as url! and the GET actions.
jq -er --slurpfile guide "$guide" '
    .paths | to_entries[] | select(.value.get) | .key |
    if contains("{slug}") then
        . as $route | $guide[0][].pages[].slug |
        if test("^[a-z0-9-]+$") then . as $slug | $route | sub("[{]slug[}]"; $slug)
        else error("Invalid chapter slug") end
    else . end
' "$work/app/openapi.input.json" >"$work/routes"
for locale in en fr; do
    mkdir "$work/$locale"
    jq -ce --arg locale "$locale" --arg base "$base" --arg repo "$repo" --slurpfile files "$work/guide-sources.json" \
        -f site/data.jq "$guide" >"$work/$locale/site.json"
    jq -c '[.groups[].pages[] | {slug,title,intro}]' "$work/$locale/site.json" >"$out/assets/$locale.json"
done
if [[ -z ${RATTLE_ROOT:-} ]] && command -v rattle >/dev/null; then
    compiler=$(readlink -f "$(command -v rattle)")
    export RATTLE_ROOT=${compiler%/build/rattle}
fi
if [[ $(uname -sm) == 'Linux x86_64' && -x ${RATTLE_ROOT:-}/build/rattle ]]; then
    (cd "$work" && bash render.sh)
else
    engine=docker
    user=(--user "$(id -u):$(id -g)")
    if ! docker info >/dev/null 2>&1 && command -v podman >/dev/null; then
        engine=podman
        user=(--userns=keep-id)
    fi
    "$engine" run --rm --network none --platform linux/amd64 --entrypoint /bin/bash \
        "${user[@]}" -v "$work:/work" -w /opt/rattle/rattle \
        ghcr.io/ngomes82/rattle-toolchain@sha256:501c5389f850cc1356c63205587d2d76e04bedc8c134a5a1dbdc0458b72d5972 \
        -ec 'sha256sum -c ../binaries.sha256; export RATTLE_ROOT=$PWD; cd /work; bash render.sh'
fi
cp -R "$work/pages/." "$out/"
