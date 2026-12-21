#!/usr/bin/env bash
# Verify Journal, then change only the OpenAPI bound in the staged copy.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd -P)
if [[ ${1:-} == --prepare ]]; then
    bash "$root/tools/stage.sh" generator "$2/gen"
    app=$root/examples/journal
    bash "$root/tools/stage.sh" app "$2/app" "$app" "$app"
    jq '.components.schemas.PageNumber.maximum = 214748365' \
        "$2/app/openapi.input.json" >"$2/wide.json"
    exit
fi
inputs=$1
shift
cd "${RATTLE_ROOT:?Set RATTLE_ROOT to a prepared Rattle workspace}"
tmp=$(mktemp -d "$PWD/rwf_pagination_XXXXXXXX")
trap 'rm -r "$tmp"' EXIT
cp -R "$inputs/gen" "$inputs/app" "$tmp/"
pkg=${tmp##*/}
bazel build "//$pkg/gen:app" "$@"
generator=$PWD/bazel-bin/$pkg/gen/app
generate() { (cd "$tmp/app" && "$generator"); }
generate
bazel build "//$pkg/app:app" "$@"
cp "$inputs/wide.json" "$tmp/app/openapi.input.json"
generate
# 214748365 * 10 is the first offset above i32::MAX. The other page
# calculations still fit, so an unrelated compiler error cannot pass.
if bazel build "//$pkg/app:app" "$@" >"$tmp/log" 2>&1 || ! grep -q 'page_offset' "$tmp/log"; then
    tail -100 "$tmp/log" >&2
    exit 1
fi
echo 'PASS widening PageNumber.maximum invalidates the offset proof'
