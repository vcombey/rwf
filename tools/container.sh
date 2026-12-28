#!/usr/bin/env bash
# Keep the host-side project read-only. Only the HTTP proxy is published.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd -P)
app=$1 port=$2
[[ $port != auto ]] || port=8000
engine=
for candidate in docker podman; do
    if command -v "$candidate" >/dev/null && "$candidate" info >/dev/null 2>&1; then
        engine=$candidate
        break
    fi
done
if [[ -z $engine ]]; then
    echo 'rwf start needs Docker or Podman running with Linux amd64 and AVX2, or a prepared Linux x86-64 Rattle workspace. See https://vcombey.github.io/rwf/guide/' >&2
    exit 1
fi
recipe=$root/tools/start.Dockerfile
tag=$(openssl dgst -sha256 -r <"$recipe" | cut -c1-16)
image=localhost/rwf-start:$tag
if ! "$engine" image inspect "$image" >/dev/null 2>&1; then
    echo "RWF · Preparing the Linux toolchain with $engine. The first download is several GB."
    "$engine" build --platform linux/amd64 -t "$image" - <"$recipe"
fi
args=(--rm --init --platform linux/amd64 --user ubuntu --entrypoint /bin/bash)
if [[ $engine == podman ]]; then args+=(--userns=keep-id:uid=1000,gid=1000); fi
proxy=8080
if (( 10#$port == proxy )); then proxy=8081; fi
exec "$engine" run "${args[@]}" -p "127.0.0.1:$port:$proxy" \
    -v "rwf-cache-$tag:/home/ubuntu/.cache/rwf" \
    -v "$root:/opt/rwf:ro" -v "$app:/project:ro" "$image" -ec '
        export RWF_SESSION_KEY_FILE=/tmp/rwf_session_key
        socat TCP4-LISTEN:"$2",reuseaddr,fork TCP4:127.0.0.1:"$1" &
        exec bash /opt/rwf/tools/start.sh /project "$1"
    ' rwf "$port" "$proxy"
