#!/usr/bin/env bash
# Standalone Rattle experiment. No dependencies other than the toolchain.
set -euo pipefail
tests=$(cd "$(dirname "$0")" && pwd -P)
tmp=$(mktemp -d)
trap 'rm -r "$tmp"' EXIT
cd "$tmp"
cp "$tests/htmx_inference.rt" main.rt
coproc CHECK { bash "$tests/compile.sh" experiment main.rt --incremental 2>&1; }
pid=$CHECK_PID
check() {
    local line
    : >log
    while IFS= read -r line <&"${CHECK[0]}"; do
        case "$line" in
            ok|failed) result=$line; return ;;
            *) echo "$line" >>log ;;
        esac
    done
    cat log >&2
    exit 1
}
check
if [[ $result != ok ]]; then cat log >&2; exit 1; fi
./experiment
reject() {
    cp "$tests/htmx_inference.rt" main.rt
    printf '\nfn invalid() { %s }\n' "$1" >>main.rt
    echo >&"${CHECK[1]}"
    check
    if [[ $result != failed ]] || ! grep -Fq "$2" log; then
        cat log >&2
        echo "Expected rejection of $1 ($2)" >&2
        exit 1
    fi
    echo "PASS rejected $1 ($2)"
}
reject 'delete(&url!(/login));' 'Supports<Delete>'
reject 'let u = url!(/login); delete(&u);' 'Supports<Delete>'
reject 'delete(&url!(/items?page={2}));' 'Supports<Delete>'
reject 'href(&url!(/items?force={true}));' 'Supports<Get>'
reject 'field(url!(/items));' 'Supports<Post>'
reject 'let u = if true { url!(/login) } else { url!(/feed) }; href(&u);' 'ReadOnly'
reject 'let u = one_method(); link(&u); form(&u);' '&Url<Post>'
reject 'let u = one_method(); assert_eq!(u.as_str(), "/login");' 'needs a type annotation'
cp "$tests/htmx_inference.rt" main.rt
echo >&"${CHECK[1]}"
check
[[ $result == ok ]]
writer=${CHECK[1]}
exec {writer}>&-
wait "$pid"
