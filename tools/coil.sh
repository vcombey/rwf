#!/usr/bin/env bash
# Only the pinned Rattle sources, proofs and license are needed. Never run dependency scripts.
set -euo pipefail
rev=b17639719b347418ea6d995b7e6d2e515918bb8e
sum=5c496d41b42bab75ab15ba6aae993fda6743aa261bcabff8672e6caeb139640e
cache=${RWF_ASSET_CACHE:-${XDG_CACHE_HOME:-$HOME/.cache}/rwf/browser}
mkdir -p "$cache" "$1/coil_dep"
file="$cache/coil-$rev.tar.gz"
check() { [[ $(openssl dgst -sha256 -r <"$1" | cut -d' ' -f1) == "$sum" ]]; }
if [[ ! -f $file ]]; then
    tmp=$(mktemp "$cache/.coil-XXXXXXXX")
    trap 'if [[ -f $tmp ]]; then unlink "$tmp"; fi' EXIT
    curl -fsSL --retry 2 "https://codeload.github.com/chalfel/coil/tar.gz/$rev" -o "$tmp"
    check "$tmp" || { echo "Coil checksum mismatch" >&2; exit 1; }
    mv "$tmp" "$file"
fi
check "$file" || { echo "Coil checksum mismatch: $file" >&2; exit 1; }
tar -xzf "$file" -C "$1/coil_dep" --strip-components=1 "coil-$rev/src" "coil-$rev/proofs" "coil-$rev/LICENSE"
