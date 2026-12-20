# Shared checksum-verified cache for static distributions and formatting libraries.
unpack() {
    local name=$1 entry url hash
    entry=$(jq -ec --arg name "$name" '.[$name]' "$lock")
    url=$(jq -er '.resolved' <<<"$entry")
    hash=$(jq -er '.integrity | capture("^sha512-(?<digest>[a-zA-Z0-9+/=]+)$").digest' <<<"$entry")
    [[ $url == "https://registry.npmjs.org/$name/"* ]] || exit 1
    shift
    extract "$url" "$hash" "$@"
}
extract() {
    local url=$1 hash=$2 file
    shift 2
    file=$cache/${url##*/}
    if [[ ! -f $file ]]; then
        curl -fsS --retry 2 --proto '=https' "$url" -o "$tmp/archive"
        verify "$tmp/archive" "$hash"
        mv "$tmp/archive" "$file"
    fi
    verify "$file" "$hash"
    tar -xf "$file" -C "$extract_dir" "$@"
}
verify() {
    if [[ $(openssl dgst -sha512 -binary "$1" | openssl base64 -A) != "$2" ]]; then
        echo "Invalid browser archive checksum: $1" >&2
        exit 1
    fi
}
