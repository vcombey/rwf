#!/usr/bin/env bash
# Run as a separate process so a failed command aborts even during a dev rebuild.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd -P)
mode=$1 app=$2 contract=$3 dest=$4
cd "$RATTLE_ROOT"
workspace=$PWD
# Stable labels let Bazel reuse verified actions across restarts. A concurrent
# build gets its own package, never another build's partially staged sources.
# Always stage fresh trees, including after a file was moved or deleted.
session=$(basename "$(dirname "$dest")")
package_dir() {
    local base=$workspace/rwf_$1
    if [[ $mode == dev ]] && mkdir "${base}_dev" 2>/dev/null; then
        echo "${base}_dev"
    else
        mktemp -d "${base}_XXXXXXXX"
    fi
}
gen=$(package_dir gen)
pkg=
trap 'rm -r "$gen"; if [[ -n $pkg ]]; then rm -r "$pkg"; fi' EXIT
pkg=$(package_dir app)
verify() {
    local path=$1 name=${1##*/} status=0
    if [[ ${RWF_PREVIEW:-} == 1 ]]; then
        if [[ $path == "$gen" ]]; then echo 'RWF · Checking the generator and its libraries…'
        else echo 'RWF · Checking the application…'; fi
    fi
    bazel build "//$name:app" 2>"$path/log" || status=$?
    if [[ ${RWF_PREVIEW:-} == 1 && $status == 0 ]]; then
        [[ -x $workspace/bazel-bin/$name/app ]]
        return
    fi
    if [[ -f $path/sources.json ]]; then
        jq -Rr --arg pattern "(?:[^[:space:]:]+/)?$name/(?<file>[a-zA-Z_0-9/]+[.]rt)(?=:[0-9]+)" \
            --arg src "$app/" --slurpfile map "$path/sources.json" \
            'gsub("(?<original>" + $pattern + ")"; if $map[0][.file] then $src + $map[0][.file] else .original end)' "$path/log" >&2
    else
        cat "$path/log" >&2
    fi
    if (( status != 0 )); then
        echo "Rattle verification failed for $name" >&2
        exit 1
    fi
    [[ -x $workspace/bazel-bin/$name/app ]]
}
bash "$root/tools/stage.sh" generator "$gen"
verify "$gen"
if [[ $mode == macros ]]; then
    "$workspace/bazel-bin/${gen##*/}/app" --macros
    exit
fi
bash "$root/tools/stage.sh" app "$pkg" "$app" "$contract"
if [[ $mode == sync ]]; then
    (cd "$pkg" && "$workspace/bazel-bin/${gen##*/}/app" --sync)
    bash "$root/tools/sync.sh" "$app" "$pkg/missing.json"
    exit
fi
if [[ -f $app/offline.rt ]]; then
    node "$root/tools/offline/catalog.mjs" "$app" "$pkg" "$mode"
fi
generator=$workspace/bazel-bin/${gen##*/}/app
cache=
if [[ $mode == dev && $session =~ ^rwf-[a-zA-Z0-9]+$ ]]; then
    # This directory belongs to rwf dev's mktemp, outside the application.
    # A new verified generator or a damaged snapshot forces a cold pass.
    cache=$(dirname "$dest")/generator
    digest() { openssl dgst -sha256 -r <"$1" | cut -d' ' -f1; }
    revision=$(digest "$generator")
    if [[ -f $cache && -f $cache.sum ]]; then
        cp "$cache" "$pkg/.rwf-previous"
        if [[ $(cat "$cache.sum") != "$revision $(digest "$pkg/.rwf-previous")" ]]; then
            unlink "$pkg/.rwf-previous"
        fi
    fi
    (cd "$pkg" && "$generator" --incremental)
else
    (cd "$pkg" && "$generator")
fi
if [[ -f $pkg/offline.json ]]; then
    node "$root/tools/offline/wasm.mjs" "$pkg"
fi
if [[ $mode == generate ]]; then
    mkdir "$dest"
    if [[ -f $pkg/oauth_crypto.c ]]; then cp "$pkg/oauth_crypto.c" "$dest/"; fi
    if [[ -f $pkg/mail_native.c ]]; then cp "$pkg/mail_native.c" "$dest/"; fi
    if [[ -f $pkg/offline.json ]]; then cp "$pkg"/{offline.json,routes.wasm} "$dest/"; fi
    cp -R "$pkg/coil_dep" "$pkg/rwf_host" "$dest/"
    cp "$pkg"/{BUILD.bazel,sources.json,openapi.json} "$dest/"
    (cd "$pkg" && find . \( -name "*.rt" -o -name "*.antt" \) -type f -print0 | tar -cf - --null -T -) | tar -xf - -C "$dest"
    exit
fi
verify "$pkg"
if [[ -n $cache && -f $pkg/.rwf-next ]]; then
    checksum=$(digest "$pkg/.rwf-next")
    mv "$pkg/.rwf-next" "$cache"
    printf '%s %s\n' "$revision" "$checksum" >"$cache.sum"
fi
if [[ $mode != check ]]; then
    mkdir "$dest"
    cp "$workspace/bazel-bin/${pkg##*/}/app" "$dest/app"
    chmod 755 "$dest/app"
    if [[ -f $pkg/oauth_crypto.c || -f $pkg/mail_native.c ]]; then
        cp "$workspace/bazel-bin/${pkg##*/}/app.verdict.axioms" "$dest/"
    fi
    cp "$pkg/coil_dep/LICENSE" "$dest/COIL-LICENSE"
    cp "$pkg/openapi.json" "$dest/"
    bash "$root/tools/assets.sh" "$dest/static" "$contract" "$mode"
    if [[ -f $pkg/offline.json ]]; then bash "$root/tools/offline/assets.sh" "$pkg" "$dest/static" "$mode"; fi
fi
