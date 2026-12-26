#!/usr/bin/env bash
# Called by compile.sh for offline --request tests only. rattle build has no
# foreign link step, so use the compiler's interface/object/imports/link steps.
set -euo pipefail
tool=$1 name=$2
shift 2
tmp=$(mktemp -d "${TMPDIR:-/tmp}/rwf-foreign-XXXXXXXX")
trap 'rm -r "$tmp"' EXIT
common=(--library-crates core,os,access,heap,global,alloc,std)
objects=()
for spec in "$@"; do
    crate=${spec%%=*}
    IFS=, read -ra parts <<<"${spec#*=}"
    source=${parts[0]}
    args=("${common[@]}" --crate-name "$crate")
    for dep in "${parts[@]:1}"; do
        args+=(--interface "$tmp/$dep.rti" --codegen-interface "$tmp/$dep.rtc")
    done
    if [[ $crate != "$name" ]]; then
        "$tool" interface "${args[@]}" --output "$tmp/$crate.rti" --codegen-output "$tmp/$crate.rtc" "$source"
    fi
    "$tool" object --baseline "${args[@]}" --output "$tmp/$crate.rto" "$source"
    objects+=("$tmp/$crate.rto")
done
"$tool" imports "${common[@]}" --crate-name "$name" --output "$tmp/imports.o" "${objects[@]}"
c_srcs=()
c_libs=(-lcurl -pthread)
if [[ -f oauth_crypto.c ]]; then
    c_srcs+=(oauth_crypto.c)
    c_libs+=(-lcrypto)
fi
if [[ -f mail_native.c ]]; then
    c_srcs+=(mail_native.c)
fi
cc -std=c11 -Wall -Wextra -Werror "$tmp/imports.o" "${c_srcs[@]}" "${c_libs[@]}" -o "$tmp/image"
"$tool" link --unproved "${common[@]}" --crate-name "$name" --output "$PWD/$name" \
    --foreign-stack 524288 --image "$tmp/image" "${objects[@]}"
chmod +x "$PWD/$name"
