#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
work=$(mktemp -d)
trap 'rm -r "$work"' EXIT
export RWF_ASSET_CACHE="$work/cache"
bash tools/stage.sh generator "$work/gen"
cp -R examples/journal/{specs,proofs} "$work/"
docker run --rm --pull=never --platform linux/amd64 --cpus=1 --memory=2800m --memory-swap=2800m --pids-limit=384 --entrypoint /bin/bash -w /opt/rattle/rattle -v "$work:/input:ro" "${RATTLE_IMAGE:-rattle-candidate:0.1}" -ec '
sha256sum -c ../binaries.sha256
cp -R /input/gen benchgen
mkdir benchpolicy
cp -R /input/{specs,proofs} benchpolicy/
cp benchpolicy/specs/policy.rt benchpolicy/
echo "load(\"@rattle//bazel:rules.bzl\", \"rattle_library\")
rattle_library(name = \"policy\", root = \"policy.rt\", srcs = [\"policy.rt\"], uses_core = False)" >benchpolicy/BUILD.bazel
for target in benchpolicy:policy benchgen:app; do
    echo "$target"
    time timeout 900 bazel --host_jvm_args=-Xmx512m --host_jvm_args=-XX:ActiveProcessorCount=1 build --jobs=1 --nokeep_going --show_progress_rate_limit=15 --profile=/tmp/trace.gz "//$target" || { cat /sys/fs/cgroup/memory.events; exit 1; }
    python3 -c "import gzip,json; print([(e.get(\"name\"),e.get(\"dur\")) for e in json.load(gzip.open(\"/tmp/trace.gz\"))[\"traceEvents\"] if e.get(\"name\",\"\").startswith(\"Rattle\")])"
done'
