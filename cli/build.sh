#!/usr/bin/env bash
# Build the native CLI for this host or every Pages download target.
set -euo pipefail
cd "$(dirname "$0")/.."
dest=${1:?output directory required}
mkdir -p "$dest"
tmp=$(mktemp -d)
trap 'rm -r "$tmp"' EXIT
cp cli/{main.go,install.sh} "$tmp/"
cp cli/install.sh "$dest/"
{
    git ls-files -z -- LICENSE rwf browser compiler host http-client native src starter examples/journal tools/offline
    printf '%s\0' tools/{*.sh,archives.json,formatter.js,start.Dockerfile}
} | COPYFILE_DISABLE=1 tar -czf "$tmp/framework.tar.gz" --null -T -
version=$(git describe --always --dirty)
targets=("$(go env GOOS)-$(go env GOARCH)")
if [[ ${2:-} == --all ]]; then targets=(linux-amd64 linux-arm64 darwin-amd64 darwin-arm64); fi
for platform in "${targets[@]}"; do
    file="$dest/rwf-$platform"
    CGO_ENABLED=0 GOOS=${platform%-*} GOARCH=${platform#*-} \
        go build -trimpath -ldflags="-s -w -X main.version=$version" -o "$file" "$tmp/main.go"
    openssl dgst -sha256 -r <"$file" | cut -d' ' -f1 >"$file.sha256"
done
