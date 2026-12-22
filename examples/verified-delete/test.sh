#!/usr/bin/env bash
# Feed the real PostgreSQL replies to the prototype, then compare every SQL frame.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd -P)
root=$here/../..
tmp=$(mktemp -d "${TMPDIR:-/tmp}/rwf-probe-XXXXXXXX")
trap 'rm -r "$tmp"' EXIT
# Reuse the generator's synchronous adapter, Coil and checked cardinality rules.
bash "$root/tools/stage.sh" generator "$tmp/driver"
cp "$here/database.rt" "$tmp/driver/"
(cd "$tmp/driver" && bash "$root/tests/compile.sh" oracle database.rt)
cp "$here"/src/*.rt "$tmp/"
cd "$tmp"
if (( ! $# )); then
    bash "$root/tests/compile.sh" prototype
    set -- ./prototype
fi
alice=00000000-0000-0000-0000-000000000001
bob=00000000-0000-0000-0000-000000000002
special='café & #/"<tag>%'
jq -Rrs 'match("sql![(](db|page), [a-z_]+[(][^)]*[)],\\s*\"([^\"]+)\"";"g") | .captures[1].string | gsub("\\s+";" ")' routes.rt >queries
{
    read -r article; read -r comments; read -r delete_comment
} < queries
[[ $(wc -l < queries) -eq 3 ]]
printf '%s\n' "$alice" "$bob" "$special" >> queries
# Run the same cases twice, first to gather bindings, then to replay rows.
sql() {
    local name=$1
    shift
    if [[ $pass == bind ]]; then
        printf '%s\t%s\n' "$name" "$*" >>queries
    else
        printf 'SQL\t%s\t%s\n' "${!name}" "$*" >>expected
        IFS= read -r row <&3
        printf '%s\n' "$row" | tr '\t' '\n' >>input
    fi
}
route() {
    if [[ $pass == replay ]]; then printf '%s\n' "$@" >>input; fi
}
expect() {
    if [[ $pass == replay ]]; then printf '%s\n' "$*" >>expected; fi
}
remove_comment() {
    route delete "$1" "$2" 1
    sql delete_comment 1 "$2" "$1"
    expect "$3"
}
IFS=$'\t'
for pass in bind replay; do
    route json test
    sql article test
    expect 200 'Café <a>' 'A & B'
    route html test
    sql article test
    sql comments test
    expect 200 '<article><h1><a href="/article/test" hx-boost="true">Café &lt;a&gt;</a></h1><p>A &amp; B</p><ul><li>&lt;hello&gt;</li></ul></article>'
    route html "$special"
    sql article "$special"
    sql comments "$special"
    expect 200 '<article><h1><a href="/article/caf%C3%A9%20%26%20%23%2F%22%3Ctag%3E%25" hx-boost="true">T</a></h1><p>Body</p><ul></ul></article>'
    for slug in '' . ..; do route html "$slug"; expect 400; done
    route delete .. "$bob" 1
    expect 400
    for mode in html json; do route "$mode" missing; sql article missing; expect 404; done
    route xml test
    expect 406
    remove_comment test "$alice" 404
    remove_comment other "$bob" 404
    remove_comment test "$bob" 204
    remove_comment test "$bob" 404
    if [[ $pass == bind ]]; then
        echo stop >>queries
        ./driver/oracle <queries >rows
        exec 3<rows
    fi
done
if read -r extra <&3; then exit 1; fi
echo stop >>input
"$@" <input >actual
diff -u expected actual
echo 'PASS PostgreSQL column origins, parameter types and 14 prototype requests'
