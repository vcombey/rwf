#!/usr/bin/env bash
# Verify the generated tree at the same URL prefix used for publication.
set -euo pipefail
root=${1:-dist}
base=${PAGES_BASE_PATH-/rwf}
repo=$(cd "$(dirname "$0")/.." && pwd -P)
cd "$root"
fail() { echo "Broken link $link in $page" >&2; exit 1; }
jq -e -s 'map(map(.slug)) | .[0]==.[1] and (.[0]|unique|length)==(.[0]|length)' assets/{en,fr}.json >/dev/null
for locale in en fr; do
    prefix=
    if [[ $locale == fr ]]; then prefix=fr/; fi
    for route in "" guide/ recherche/ code/; do
        [[ -s ${prefix}${route}index.html ]]
    done
    jq -r '.[].slug' "assets/$locale.json" | while read -r slug; do
        [[ -s ${prefix}chapitres/$slug/index.html ]]
    done
done
# Landing interactions pair the highlighted tokens across code, forms and SQL.
for page in index.html fr/index.html; do
    grep -q 'data-link="article.author.following"' "$page"
    grep -q 'data-link-source="address"' "$page"
    grep -q 'id="local-first"' "$page"
    grep -Fq "$base/${page%index.html}chapitres/offline/" "$page"
    grep -q 'article.favoritesCount' "$page"
    grep -Fq "$base/${page%index.html}code/#offline.rt:4" "$page"
    for action in CreateArticle UpdateArticle Comment Favorite Unfavorite; do
        grep -Fq "OfflineRoute::$action," "$page"
    done
    [[ $(grep -o '<pre ' "$page" | wc -l) -eq 21 ]]
    [[ $(grep -o '<li data-search-text=' "$page" | wc -l) -eq $(jq length assets/en.json) ]]
    grep -Eo 'data-link="[^"]+"' "$page" | cut -d '"' -f2 | sort -u |
    while read -r key; do
        grep -Fq "data-link-source=\"$key\"" "$page" || {
            echo "No source for $key in $page" >&2
            exit 1
        }
    done
done
for page in code/index.html fr/code/index.html; do
    grep -Fq "class=\"source-home\" href=\"$base/${page%code/index.html}\"><img src=\"$base/assets/mark.png\"" "$page"
    grep -q 'class="source-tree"' "$page"
    grep -q 'assets/explorer.mjs' "$page"
done
diff -u <(git -C "$repo/examples/journal" ls-files) <(jq -r 'keys[]' assets/source.json)
diff -u <(jq -r '"journal/" + keys[]' assets/source.json) <(tar -tzf assets/journal.tar.gz)
find . -name index.html | while read -r page; do
    grep -q '^<!DOCTYPE html>' "$page"
    grep -q '<html data-rwf-page=""' "$page"
    route=${page#./}
    route=${route%index.html}
    if [[ $route == fr/* ]]; then
        other="$base/${route#fr/}" lang=en
    else
        other="$base/fr/$route" lang=fr
    fi
    grep -Fq "class=\"site-language\" href=\"$other\" hreflang=\"$lang\"" "$page"
    if grep -Eq '@(lang|root|other|locale|body|library|title|chapters|count)|\{\{[^{}]*\|[^{}]*\}\}' "$page"; then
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
            if [[ $target == */code/index.html && -n $id ]]; then
                jq -e --arg file "${id%:*}" 'has($file)' assets/source.json >/dev/null || fail
            else
                grep -Fq "id=\"$id\"" "$target" || fail
            fi
        fi
    done
done
echo "Checked $(find . -name index.html | wc -l | tr -d ' ') pages and their internal links."
