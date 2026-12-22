#!/usr/bin/env bash
# Only create absent files. Never follow a project symlink into another tree.
set -euo pipefail
app=$1 plan=$2
jq -e 'type=="object" and all(keys[]; test("\\Aroutes/(([a-zA-Z0-9_-]+|\\[[a-zA-Z_][a-zA-Z0-9_]*\\])/)*(get|put|head|options|post|patch|query|delete)\\.rt\\z"))' "$plan" >/dev/null
while IFS= read -r file; do
    here=$app
    IFS=/ read -ra parts <<<"${file%/*}"
    for part in "${parts[@]}"; do
        here=$here/$part
        [[ ! -L $here ]] || { echo "Symlink in $file" >&2; exit 1; }
        [[ -d $here ]] || mkdir "$here"
    done
    target=$app/$file
    if [[ -e $target || -L $target ]]; then continue; fi
    temp=$(mktemp "$here/.rwf-sync-XXXXXXXX")
    trap 'unlink "$temp"' EXIT
    jq -erj --arg path "$file" '.[$path]' "$plan" >"$temp"
    chmod 644 "$temp"
    ln "$temp" "$target"
    unlink "$temp"
    trap - EXIT
    echo "Created $file"
done < <(jq -r 'keys[]' "$plan")
