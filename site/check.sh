#!/usr/bin/env bash
# Verify the generated tree at the same URL prefix used for publication.
set -euo pipefail
root=${1:-dist}
base=${PAGES_BASE_PATH-/rwf}
cd "$root"
fail() { echo "Broken link $link in $page" >&2; exit 1; }
jq -e -s 'map(map(.slug)) | .[0]==.[1] and (.[0]|unique|length)==(.[0]|length)' assets/{en,fr}.json >/dev/null
find . -name index.html | while read -r page; do
    if grep -Eq '@(lang|root|other|locale|body|title)|\{\{[^{}]*\|[^{}]*\}\}' "$page"; then
        echo "Unexpanded marker in $page" >&2
        exit 1
    fi
    grep -Eo '(href|src|data-file)="[^"]+"' "$page" |
    cut -d '"' -f 2 | while read -r link; do
        case $link in
            https://*) continue ;;
            '#'* ) target=$page ;;
            "$base"/*) target=.${link#"$base"}; target=${target%%#*}
                if [[ $target == */ ]]; then target+=index.html; fi ;;
            *) jq -e --arg file "$link" 'has($file)' assets/source.json >/dev/null || fail; continue ;;
        esac
        [[ -f $target ]] || fail
        if [[ $link == *'#'* ]]; then
            id=${link#*#}
            if [[ $target == */code/index.html && $id == */* ]]; then
                jq -e --arg file "$id" 'has($file)' assets/source.json >/dev/null || fail
            else
                grep -Fq "id=\"$id\"" "$target" || fail
            fi
        fi
    done
done
echo "Checked $(find . -name index.html | wc -l | tr -d ' ') pages and their internal links."
