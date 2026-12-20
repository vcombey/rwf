#!/usr/bin/env bash
# Prepare a private Bazel package. The verified generator interprets the contract.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd -P)
out=$2
mkdir -p "$out"
case $1 in
    generator)
        cp "$root"/compiler/*.rt "$root"/src/{encoding,json}.rt "$out/"
        ;;
    app)
        app=$3
        contract=$4
        cp "$root"/{src,host}/*.rt "$root/host/modules.txt" "$out/"
        # Paths and source text are data, never interpolated into jq programs.
        (
            cd "$app"
            find . -type d ! -name . \( -name '.*' -o -name build -o -name generated -o -name Gen -o -name vendor -o -name node_modules -o -name dist -o -name static -o -name tests -o -name proofs -o -name specs \) -prune -o -type f -name '*.rt' -print0 |
            while IFS= read -r -d '' file; do
                case ${file#./} in routes/*) ;; */*) mkdir -p "$out/${file%/*}" ;; esac
                jq -Rsc --arg file "${file#./}" '{($file): .}' <"$file"
            done
        ) | jq -sc 'add // {}' > "$out/source.json"
        if command -v yaml2json >/dev/null; then
            yaml2json <"$contract/openapi.yaml" >"$out/openapi.input.json"
        elif command -v yq >/dev/null; then
            yq eval -o=json '.' "$contract/openapi.yaml" >"$out/openapi.input.json"
        else
            echo 'Install yaml2json (Haskell yaml) or yq (Mike Farah v4).' >&2
            exit 1
        fi
        if [[ -f $contract/messages.mf2.json ]]; then
            cp "$contract/messages.mf2.json" "$out/messages.input.json"
        else
            echo '{"default":"en","locales":{"en":{}}}' >"$out/messages.input.json"
        fi
        ;;
    *) exit 2 ;;
esac
cp "$root/native/postgres.rt" "$out/"
cat > "$out/BUILD.bazel" <<'BUILD'
load("@rattle//bazel:rules.bzl", "rattle_binary")
rattle_binary(name = "app", root = "main.rt", proved = True,
              const_eval = True,
              specs = [], proofs = [], srcs = glob(["**/*.rt"]), deps = ["@rattle//library/std"])
BUILD
