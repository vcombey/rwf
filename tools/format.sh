#!/usr/bin/env bash
# Pass just the source text to an isolated blank tab. Only the host writes files.
set -euo pipefail
tools=$(cd "$(dirname "$0")" && pwd -P)
source "$tools/chromium.sh"
tmp=$(mktemp -d "${TMPDIR:-/tmp}/rwf-fmt-XXXXXXXX")
trap 'chrome_stop; rm -r "$tmp"' EXIT
trap 'exit 2' ERR
app=$1
shift
check=0
paths=()
for arg in "$@"; do
    case $arg in
        --check) check=1 ;;
        -h|--help) echo 'rwf fmt [--check] [--app DIR] [FILE | DIRECTORY ...]'; exit ;;
        -*) echo "Unknown option: $arg" >&2; exit 2 ;;
        *) paths+=("$arg") ;;
    esac
done
if (( ! ${#paths[@]} )); then paths=("$app"); fi
for path in "${paths[@]}"; do
    if [[ -d $path && ! -L $path ]]; then
        (cd "$path" && find . -type d \( -name '.*' ! -name . -o -name build -o -name generated -o -name gen -o -name Gen -o -name vendor -o -name dist -o -name node_modules \) -prune -o -type f ! -name '.*' -name '*.rt' -print0 |
            while IFS= read -r -d '' file; do printf '%s\0' "$PWD/${file#./}"; done)
    elif [[ $path == *.rt && -f $path && ! -L $path ]]; then
        printf '%s\0' "$(cd "$(dirname "$path")" && pwd -P)/${path##*/}"
    else
        echo "Expected a .rt file or directory: $path" >&2
        exit 2
    fi
done >"$tmp/paths"
files=()
i=0
while IFS= read -r -d '' file; do
    files[i]=$file
    cp "$file" "$tmp/source$i"
    jq -Rsc . <"$file"
    i=$((i+1))
done <"$tmp/paths" >"$tmp/input.jsonl"
if (( i == 0 )); then exit 0; fi
# A prepared workspace supplies the same token boundaries as generation.
# Standalone formatting stays available on hosts without the Linux toolchain.
: >"$tmp/offsets"
if [[ -n ${RATTLE_ROOT:-} ]]; then
    bash "$tools/build.sh" macros "$app" "$app" "$tmp" <"$tmp/input.jsonl" >"$tmp/offsets"
    jq -se --argjson n "$i" 'length == $n and all(.[]; type == "array")' "$tmp/offsets" >/dev/null
fi
bundle=$(bash "$tools/bundle.sh")
chrome_start '--host-resolver-rules=MAP * ~NOTFOUND'
cdp Network.enable
cdp Network.setBlockedURLs '{"urls":["*"]}'
jq -sc --slurpfile offsets "$tmp/offsets" --rawfile js "$bundle" '{expression:($js+"\n;formatFiles(" + tojson + "," + ($offsets|tojson) + ")"),returnByValue:true,awaitPromise:true}' "$tmp/input.jsonl" >"$tmp/call"
cdp Runtime.evaluate - <"$tmp/call"
jq -e '.result.result.value' "$tmp/response" >"$tmp/result"
if jq -e '.error' "$tmp/result" >/dev/null; then
    i=$(jq .index "$tmp/result")
    echo "${files[i]}: $(jq -r .error "$tmp/result")" >&2
    exit 2
fi
jq -r '.changes[].index' "$tmp/result" >"$tmp/changed"
while read -r i; do
    path=${files[i]}
    if [[ ! -f $path || -L $path ]] || ! cmp -s "$path" "$tmp/source$i"; then
        echo "File changed during formatting: $path" >&2
        exit 2
    fi
    jq -rj --argjson i "$i" '.changes[] | select(.index==$i) | .result' "$tmp/result" >"$tmp/output$i"
done <"$tmp/changed"
while read -r i; do
    path=${files[i]}
    if (( ! check )); then cat "$tmp/output$i" >"$path"; fi
    echo "${path#"$PWD/"}"
done <"$tmp/changed"
if (( check )) && [[ -s $tmp/changed ]]; then exit 1; fi
