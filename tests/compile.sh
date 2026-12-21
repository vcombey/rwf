#!/usr/bin/env bash
# Offline tests only. No HTTP listener may be started from these binaries.
set -euo pipefail
name=$1 main=${2:-main.rt}
shift
if (( $# )); then shift; fi
tool=${RATTLE:-${RATTLE_ROOT:?Set RATTLE_ROOT or both RATTLE and LIBRARY}/build/rattle}
args=(build --unproved "$@" --crate-name "$name" --output "$PWD/$name" --library-crates core,os,access,heap,global,alloc,std)
for dep in core os,core access,core,os heap,core,access,os global,core alloc,core,global std,core,access,alloc,global,heap,os; do
    lib=${dep%%,*}
    if [[ -n ${LIBRARY:-} ]]; then
        file=$LIBRARY/$lib.rti
        if [[ ! -f $file ]]; then file=$LIBRARY/$lib/$lib.rti; fi
    else
        file=$RATTLE_ROOT/library/$lib/src/lib.rt${dep#"$lib"}
    fi
    args+=("$lib=$file")
done
if [[ -f coil_dep/src/lib.rs ]]; then
    args+=("coil=coil_dep/src/lib.rs,core,std" "rwf_rules=rwf_host/rules.rt,core")
fi
if [[ -f policy.rt ]]; then
    args+=(policy=policy.rt "$name=$main,core,std,coil,rwf_rules,policy")
elif [[ -f coil_dep/src/lib.rs ]]; then
    args+=("$name=$main,core,std,coil,rwf_rules")
else
    args+=("$name=$main,core,std")
fi
exec "$tool" "${args[@]}"
