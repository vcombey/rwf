#!/usr/bin/env bash
set -euo pipefail
tests=$(cd "$(dirname "$0")" && pwd -P)
dir=$(mktemp -d "${TMPDIR:-/tmp}/rwf-negative-XXXXXXXX")
trap 'rm -r "$dir"' EXIT
(cd "$1" && find . -name "*.rt" -type f -print0 | tar -cf - --null -T -) | tar -xf - -C "$dir"
if [[ -f $1/oauth_crypto.c ]]; then cp "$1/oauth_crypto.c" "$dir/"; fi
cp -R "$1/coil_dep" "$dir/"
cd "$dir"
cp main.rt original
sed '/^fn main() { host::main(); }$/d' original >main.rt
cat "$tests/urls.rt" >>main.rt
bash "$tests/compile.sh" offline
./offline >actual
diff -u - actual <<'EXPECTED'
/article/a%2Fb%20%3F%23%C3%A9%25/comments/42
/?tag=a%26b%3D%C3%A9%20%2F%3F%23%25&page=2
/
/?feed=following
EXPECTED
echo 'PASS Journal decisions, scalar domains, URL segments and optional query parameters'
if [[ ${2:-} == --smoke ]]; then exit 0; fi
mv original main.rt
bash "$tests/compile.sh" offline
while IFS=$'\t' read -r route before after diagnostic; do
    file=route_$route.rt
    if [[ $route == mcp ]]; then file=mcp.rt; fi
    if [[ $route == refresh ]]; then file=refresh.rt; fi
    cp "$file" original
    jq -Rrsj --arg from "$before" --arg to "$after" '
      index($from) as $i | if $i == null then error("missing " + $from)
      else .[:$i] + $to + .[$i + ($from|length):] end' original > "$file"
    if bash "$tests/compile.sh" offline </dev/null >log 2>&1 || ! grep -Fq "$diagnostic" log; then
        cat log >&2
        echo "Unexpected result for $route $after" >&2
        exit 1
    fi
    mv original "$file"
    echo "PASS rejected $route $after"
done < "$tests/negative.tsv"
