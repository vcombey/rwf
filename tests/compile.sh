#!/usr/bin/env bash
# Offline tests only. No HTTP listener may be started from these binaries.
set -euo pipefail
name=$1 main=${2:-main.rt}
shift
if (( $# )); then shift; fi
tool=${RATTLE:-${RATTLE_ROOT:?Set RATTLE_ROOT or both RATTLE and LIBRARY}/build/rattle}
args=(build --unproved "$@" --crate-name "$name" --output "$PWD/$name" --library-crates core,os,access,heap,global,alloc,std)
first=${#args[@]}
for dep in core os,core access,core,os heap,core,access,os global,core alloc,core,global std,core,access,alloc,global,heap,os; do
    lib=${dep%%,*}
    if [[ -n ${LIBRARY:-} && ! -f oauth_crypto.c ]]; then
        file=$LIBRARY/$lib.rti
        if [[ ! -f $file ]]; then file=$LIBRARY/$lib/$lib.rti; fi
    else
        file=$RATTLE_ROOT/library/$lib/src/lib.rt${dep#"$lib"}
    fi
    args+=("$lib=$file")
done
if [[ -f coil_dep/src/lib.rs ]]; then args+=("coil=coil_dep/src/lib.rs,core,std"); fi
if [[ -f policy.rt ]]; then
    args+=(policy=policy.rt "$name=$main,core,std,coil,policy")
elif [[ -f coil_dep/src/lib.rs ]]; then
    args+=("$name=$main,core,std,coil")
else
    args+=("$name=$main,core,std")
fi
if [[ -f oauth_crypto.c ]]; then
    exec bash "$(dirname "$0")/foreign.sh" "$tool" "$name" "${args[@]:first}"
fi
exec "$tool" "${args[@]}"
