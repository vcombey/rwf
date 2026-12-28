#!/usr/bin/env bash
# Run offline in the staged directory, natively or in the pinned Rattle image.
set -euo pipefail
work=$PWD
(cd gen && bash ../compile.sh generator)
(cd app && ../gen/generator && bash ../compile.sh website)

render() {
    local route=$1 dir=$2
    [[ $route =~ ^/([a-z0-9_-]+/)*$ ]] || { echo "Invalid static path: $route" >&2; exit 1; }
    printf 'GET %s HTTP/1.1\r\nHost: localhost\r\nAccept: text/html\r\n\r\n' "$route" |
        "$work/app/website" --request >response 2>events || { cat events >&2; exit 1; }
    if ! grep -q '^HTTP/1.1 200 ' response || ! grep -q $'^Content-Type: text/html\r$' response ||
        grep -qi '^Set-Cookie:' response; then
        echo "Cannot export $route" >&2
        cat events >&2
        exit 1
    fi
    mkdir -p "$dir"
    sed '1,/^\r$/d' response >"$dir/index.html"
}
for locale in en fr; do
    cd "$work/$locale"
    prefix=$work/pages
    if [[ $locale == fr ]]; then prefix+=/fr; fi
    while read -r route; do
        render "$route" "$prefix$route"
    done < "$work/routes"
done
