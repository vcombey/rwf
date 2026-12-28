#!/usr/bin/env bash
# Offline tests and static rendering only. No HTTP listener may be started from these binaries.
set -euo pipefail
name=$1 main=${2:-main.rt}
shift
if (( $# )); then shift; fi
tool=${RATTLE:-${RATTLE_ROOT:?Set RATTLE_ROOT or both RATTLE and LIBRARY}/build/rattle}
args=(build --unproved "$@" --crate-name "$name" --output "$PWD/$name" --library-crates core,os,access,heap,global,alloc,std)
first=${#args[@]}
for dep in core os,core access,core,os heap,core,access,os global,core alloc,core,global std,core,access,alloc,global,heap,os; do
    lib=${dep%%,*}
    if [[ -n ${LIBRARY:-} && ! -f oauth_crypto.c && ! -f mail_native.c ]]; then
        file=$LIBRARY/$lib.rti
        if [[ ! -f $file ]]; then file=$LIBRARY/$lib/$lib.rti; fi
    else
        file=$RATTLE_ROOT/library/$lib/src/lib.rt${dep#"$lib"}
    fi
    args+=("$lib=$file")
done
deps=core,std
if [[ -f coil_dep/src/lib.rs ]]; then
    args+=("coil=coil_dep/src/lib.rs,core,std" "rwf_rules=rwf_host/rules.rt,core")
    deps+=,coil,rwf_rules
fi
if [[ -f postgres.rt ]] && grep -q '^use rwf_postgres as postgres;' "$main"; then
    args+=("rwf_postgres=postgres.rt,core,std,coil,rwf_rules" "rwf_support=rwf_support.rt,core,std,coil,rwf_rules")
    deps+=,rwf_postgres,rwf_support
fi
if [[ -f policy.rt ]]; then
    args+=(policy=policy.rt)
    deps+=,policy
fi
args+=("$name=$main,$deps")
if [[ -f oauth_crypto.c || -f mail_native.c ]]; then
    exec bash "$(dirname "$0")/foreign.sh" "$tool" "$name" "${args[@]:first}"
fi
exec "$tool" "${args[@]}"
