#!/usr/bin/env bash
# Run in a prepared Rattle checkout. No database or server is needed.
set -euo pipefail
src=$(cd "$(dirname "$0")/../examples/journal" && pwd -P)
cd "${RATTLE_ROOT:?Set RATTLE_ROOT to the Rattle Bazel workspace}"
pkg=$(mktemp -d "$PWD/rwf_laws_XXXXXXXX")
trap 'rm -r "$pkg"' EXIT
cp -R "$src"/{specs,proofs} "$pkg/"
cp "$pkg/specs/policy.rt" "$pkg/policy.rt"
cat >"$pkg/BUILD.bazel" <<'BUILD'
load("@rattle//bazel:rules.bzl", "rattle_library")
rattle_library(name = "policy", root = "policy.rt", srcs = ["policy.rt"], uses_core = False)
BUILD
verify() { bazel build "//${pkg##*/}:policy" "$@"; }
verify "$@"
for law in draft update status; do
    sed "/^$law /s/ 4[0-9][0-9] / 403 /" "$src/specs/Lib.antt" >"$pkg/specs/Lib.antt"
    if verify "$@" >"$pkg/log" 2>&1 || ! grep -q "$law-ensures-as-written" "$pkg/log"; then
        cat "$pkg/log" >&2
        exit 1
    fi
    echo "PASS rejected incorrect specification for $law"
done
