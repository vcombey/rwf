#!/usr/bin/env bash
set -euo pipefail
install_rwf() {
    local target=${1:-"$HOME/.local/bin/rwf"} base=https://vcombey.github.io/rwf/cli platform expected actual dir
    case $(uname -s) in Linux) platform=linux ;; Darwin) platform=darwin ;; *) echo 'Expected Linux or macOS' >&2; exit 1 ;; esac
    case $(uname -m) in x86_64) platform+=-amd64 ;; arm64|aarch64) platform+=-arm64 ;; *) echo 'Expected x86-64 or ARM64' >&2; exit 1 ;; esac
    dir=$(dirname "$target")
    mkdir -p "$dir"
    if [[ -d $target || -L $target || ( -e $target && $# == 0 ) ]]; then
        echo "Refusing to overwrite $target. For an installed binary use rwf update." >&2
        exit 1
    fi
    tmp=$(mktemp "$dir/.rwf-XXXXXXXX")
    trap 'rm -f "$tmp"' EXIT
    expected=$(curl -fsS "$base/rwf-$platform.sha256")
    curl -fsS "$base/rwf-$platform" -o "$tmp"
    actual=$(openssl dgst -sha256 -r <"$tmp" | cut -d' ' -f1)
    [[ $expected =~ ^[0-9a-f]{64}$ && $actual == "$expected" ]] || { echo 'RWF checksum mismatch' >&2; exit 1; }
    chmod 755 "$tmp"
    "$tmp" --version
    mv -f "$tmp" "$target"
    echo "Installed $target"
    case ":$PATH:" in *":$dir:"*) ;; *) printf 'Add this to your shell profile and run it now\nexport PATH="%s:$PATH"\n' "$dir" ;; esac
}
install_rwf "$@"
