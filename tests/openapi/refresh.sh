#!/usr/bin/env bash
# Reproduce the compact fixtures without relying on moving API versions.
set -euo pipefail
cd "$(dirname "$0")"
tmp=$(mktemp -d)
trap 'rm -r "$tmp"' EXIT
project() {
    local name=$1 sum=$2 url=$3
    local input=$tmp/$name.json
    if [[ -n ${CORPUS_DIR:-} ]]; then input=$CORPUS_DIR/$name.json
    else curl -fsSL --retry 2 "$url" -o "$input"; fi
    [[ $(openssl dgst -sha256 -r <"$input" | cut -d' ' -f1) == "$sum" ]]
    jq -eS --arg provider "$name" -f extract.jq "$input" >"$tmp/$name.out"
    if [[ $mode == --write ]]; then cp "$tmp/$name.out" "$name.json"
    else cmp "$name.json" "$tmp/$name.out"; fi
}
mode=${1:---check}
project github 815458acec192fa555b3d2ae66c7e413c165ce28819a551da831fffcd937b62f \
    https://raw.githubusercontent.com/github/rest-api-description/d560905bbf50d79e40d6a006ce2e5834cfd86a31/descriptions-next/api.github.com/api.github.com.json
project stripe 7cff4cc46d0654101a36a3302f7544640f5f73e4f3cad6f264f0e23c19fa1776 \
    https://raw.githubusercontent.com/stripe/openapi/a8f2a259ab96578fa3475562e91614d420283530/openapi/spec3.json
inputs=${CORPUS_DIR:-$tmp}
jq -esS -f requests.jq "$inputs/github.json" "$inputs/stripe.json" >"$tmp/requests.out"
if [[ $mode == --write ]]; then cp "$tmp/requests.out" requests.json
else cmp requests.json "$tmp/requests.out"; fi
