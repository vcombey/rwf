#!/usr/bin/env bash
# Build a browser-only formatter from locked distributions using the native esbuild binary.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd -P)
lock=$root/tools/archives.json
cache=${RWF_ASSET_CACHE:-${XDG_CACHE_HOME:-$HOME/.cache}/rwf/browser}
mkdir -p "$cache"
cache=$(cd "$cache" && pwd -P)
fingerprint=$(cat "$lock" "$root/tools/"{formatter.js,bundle.sh,archives.sh} | openssl dgst -sha256 -binary | od -An -tx1 | tr -d ' \n')
bundle=$cache/format-$fingerprint.js
if [[ -f $bundle ]]; then echo "$bundle"; exit; fi
tmp=$(mktemp -d "$cache/.bundle-XXXXXXXX")
trap 'rm -r "$tmp"' EXIT
source "$root/tools/archives.sh"
cd "$tmp"
extract_dir=$tmp
case $(uname -sm) in
    'Darwin arm64') arch=darwin-arm64 hash=5lckdqeuBPlKUwvoCXIgI2D9/ABmPq3Rdp7IfL70393YgaASt7tbju3Ac+ePVi3KDH6N2RqePfHnXkaDtY9fkw== ;;
    'Darwin x86_64') arch=darwin-x64 hash=rYnXrKcXuT7Z+WL5K980jVFdvVKhCHhUwid+dDYQpH+qu+TefcomiMAJpIiC2EM3Rjtq0sO3StMV/+3w3MyyqQ== ;;
    'Linux x86_64') arch=linux-x64 hash=hzznmADPt+OmsYzw1EE33ccA+HPdIqiCRq7cQeL1Jlq2gb1+OyWBkMCrYGBJ+sxVzve2ZJEVeePbLM2iEIZSxA== ;;
    'Linux aarch64') arch=linux-arm64 hash=RZPHBoxXuNnPQO9rvjh5jdkRmVizktkT7TCDkDmQ0W2SwHInKCAV95GRuvdSvA7w4VMwfCjUiPwDi0ZO6Nfe9A== ;;
    *) echo 'Unsupported platform' >&2; exit 1 ;;
esac
extract "https://registry.npmjs.org/@esbuild/$arch/-/$arch-0.27.7.tgz" "$hash" package/bin/esbuild
for name in prettier prettier-plugin-sql-cst sql-parser-cst libpg-query; do
    extract_dir=$tmp/$name
    mkdir "$extract_dir"
    unpack "$name"
done
# Supply the wasm bytes directly, with no filesystem or network loader.
pg=libpg-query/package/wasm
# Discard the unused server branch of Emscripten's loader at bundle time.
sed 's/if(ENVIRONMENT_IS_NODE)/if(false)/g' "$pg/libpg-query.js" >loader
mv loader "$pg/libpg-query.js"
sed -e '/^export \* from "@pgsql\/types";/d' -e 's/let compiledWasm;/let compiledWasm = new WebAssembly.Module(wasmBinary);/' "$pg/index.js" >"$pg/browser.js"
echo 'import wasmBinary from "./libpg-query.wasm";' >>"$pg/browser.js"
package/bin/esbuild "$root/tools/formatter.js" --bundle --platform=browser --loader:.wasm=binary \
    --alias:prettier=./prettier/package/standalone.mjs --alias:prettier-html=./prettier/package/plugins/html.mjs \
    --alias:sql-parser-cst=./sql-parser-cst/package/lib/main.js --alias:libpg-query=./"$pg"/browser.js \
    --alias:prettier-plugin-sql-cst=./prettier-plugin-sql-cst/package/dist/index.js \
    --log-level=warning --outfile=format.js
mv format.js "$bundle"
echo "$bundle"
