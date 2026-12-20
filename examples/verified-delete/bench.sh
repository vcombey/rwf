#!/usr/bin/env bash
# One incremental compiler per variant. Timings exclude writes and execution.
set -euo pipefail
(( BASH_VERSINFO[0] >= 5 )) || { echo 'Benchmark requires Bash 5' >&2; exit 1; }
export LC_ALL=C
here=$(cd "$(dirname "$0")" && pwd -P)
if (( ! $# )); then set -- "$here/src"; fi
tmp=$(mktemp -d "${TMPDIR:-/tmp}/rwf-bench-XXXXXXXX")
declare -a names processes writers readers
finish() {
    for fd in "${writers[@]}"; do exec {fd}>&-; done
    for pid in "${processes[@]}"; do wait "$pid" || :; done
    rm -r "$tmp"
}
trap finish EXIT
result() {
    local line first= log='' now
    while IFS= read -rt 120 -u "${readers[i]}" line; do
        now=${EPOCHREALTIME/./}
        if [[ $line == error:* && -z $first ]]; then first=$now; fi
        if [[ $line == ok || $line == failed ]]; then
            if [[ $line != "$1" || ($line == failed && ($log != *CommentId* || $log != *routes.rt:* || ! $first)) ]]; then
                echo "$log" >&2
                exit 1
            fi
            local elapsed=$((${first:-$now} - start))
            printf -v ms '%d.%03d' "$((elapsed / 1000))" "$((elapsed % 1000))"
            return
        fi
        log+="$line"$'\n'
    done
    echo "Compiler stopped: $log" >&2
    exit 1
}
i=0
for src in "$@"; do
    dir=$tmp/$i
    mkdir "$dir"
    cp "$src"/*.rt "$dir/"
    names[i]=$(basename "$src")
    for tag in h1 h2; do
        sed "s/h1/$tag/g" "$src/routes.rt" >"$dir/$tag"
        sed 's/delete_comment(comment, user, slug)/delete_comment(slug, user, comment)/' "$dir/$tag" >"$dir/$tag.bad"
        if cmp -s "$dir/$tag" "$dir/$tag.bad"; then echo 'Unrecognized fixture' >&2; exit 1; fi
    done
    mkfifo "$dir/in" "$dir/out"
    start=${EPOCHREALTIME/./}
    (cd "$dir" && exec bash "$here/../../tests/compile.sh" journal main.rt --incremental) <"$dir/in" >"$dir/out" 2>&1 &
    processes[i]=$!
    exec {input}>"$dir/in"
    exec {output}<"$dir/out"
    writers[i]=$input readers[i]=$output
    result ok
    echo "$src cold (ms) $ms" >&2
    i=$((i+1))
done
echo 'source,iteration,view_ms,error_ms,repair_ms'
for ((round=0; round<34; round++)); do
    for ((k=0; k<$#; k++)); do
        if (( round % 2 )); then i=$(($#-1-k)); tag=h1; else i=$k; tag=h2; fi
        dir=$tmp/$i
        row=${names[i]},$((round-3))
        for state in ok failed ok; do
            edit=$tag
            if [[ $state == failed ]]; then edit+=.bad; fi
            cp "$dir/$edit" "$dir/routes.rt"
            start=${EPOCHREALTIME/./}
            echo >&"${writers[i]}"
            result "$state"
            row+=,$ms
            if [[ $state == ok ]]; then
                html=$(cd "$dir" && printf 'html\ntest\n1\nTitle\nBody\n0\nstop\n' | ./journal)
                [[ $html == *"<$tag>"*Title*"</$tag>"* ]] || { echo 'Stale executable' >&2; exit 1; }
            fi
        done
        if ((round >= 4)); then echo "$row"; fi
    done
done
