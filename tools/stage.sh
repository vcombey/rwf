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
            find . -name '.*' ! -name . -prune -o -type f -name '*.rt' -print0 |
            while IFS= read -r -d '' file; do
                case ${file#./} in routes/*) ;; */*) continue ;; esac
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
BUILD
if [[ $1 == app ]]; then echo '              const_eval = True,' >>"$out/BUILD.bazel"; fi
echo '              specs = [], proofs = [], srcs = glob(["*.rt"]), deps = ["@rattle//library/std"])' >>"$out/BUILD.bazel"
