#!/usr/bin/env bash
# Run as a separate process so a failed command aborts even during a dev rebuild.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd -P)
mode=$1 app=$2 contract=$3 dest=$4
cd "$RATTLE_ROOT"
workspace=$PWD
# Stable labels during a single dev session let Bazel reuse unchanged actions.
# Always stage fresh trees, including after a file was moved or deleted.
session=$(basename "$(dirname "$dest")")
if [[ $mode == dev && $session =~ ^rwf-[a-zA-Z0-9]+$ ]]; then
    gen=$workspace/rwf_gen_$session
    mkdir "$gen"
else
    gen=$(mktemp -d "$workspace/rwf_gen_XXXXXXXX")
fi
pkg=
trap 'rm -r "$gen"; if [[ -n $pkg ]]; then rm -r "$pkg"; fi' EXIT
if [[ $mode == dev && $session =~ ^rwf-[a-zA-Z0-9]+$ ]]; then
    mkdir "$workspace/rwf_app_$session"
    pkg=$workspace/rwf_app_$session
else
    pkg=$(mktemp -d "$workspace/rwf_app_XXXXXXXX")
fi
verify() {
    local path=$1 name=${1##*/} status=0
    bazel build "//$name:app" 2>"$path/log" || status=$?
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
(cd "$pkg" && "$workspace/bazel-bin/${gen##*/}/app")
if [[ $mode == generate ]]; then
    mkdir "$dest"
    if [[ -f $pkg/refresh.sql ]]; then cp "$pkg/refresh.sql" "$dest/"; fi
    if [[ -f $pkg/oauth_crypto.c ]]; then cp "$pkg/oauth_crypto.c" "$dest/"; fi
    cp -R "$pkg/coil_dep" "$pkg/rwf_host" "$dest/"
    cp "$pkg"/{BUILD.bazel,sources.json,openapi.json} "$dest/"
    (cd "$pkg" && find . \( -name "*.rt" -o -name "*.antt" \) -type f -print0 | tar -cf - --null -T -) | tar -xf - -C "$dest"
    exit
fi
verify "$pkg"
if [[ $mode != check ]]; then
    mkdir "$dest"
    cp "$workspace/bazel-bin/${pkg##*/}/app" "$dest/app"
    chmod 755 "$dest/app"
    if [[ -f $pkg/oauth_crypto.c ]]; then
        cp "$workspace/bazel-bin/${pkg##*/}/app.verdict.axioms" "$dest/"
    fi
    cp "$pkg/coil_dep/LICENSE" "$dest/COIL-LICENSE"
    cp "$pkg/openapi.json" "$dest/"
    bash "$root/tools/assets.sh" "$dest/static" "$contract"
fi
