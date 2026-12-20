#!/usr/bin/env bash
# Offline tests against a disposable Journal database. Never run --serve.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd -P)
tests=$root/tests
journal=$root/examples/journal
tmp=$(mktemp -d "${TMPDIR:-/tmp}/rwf-native-XXXXXXXX")
trap 'rm -r "$tmp"' EXIT
bash "$root/tools/stage.sh" generator "$tmp/generator"
(cd "$tmp/generator" && bash "$tests/compile.sh" generator)
generator=$tmp/generator/generator
bash "$root/tools/stage.sh" app "$tmp/app" "$root/examples/journal" "$journal"
cd "$tmp/app"
reject() {
    local file=${3:-openapi.input.json}
    cp "$file" original
    jq -c "$1" original >updated
    mv updated "$file"
    if "$generator" >log 2>&1 || ! grep -Fq "$2" log; then
        cat log >&2
        echo "Expected rejection for $1" >&2
        exit 1
    fi
    mv original "$file"
}
reject '.paths["/"].get["x-rwf-access"]="signed"' 'use security and operationId'
reject '.paths["/"].get["x-rwf-response-type"]="Page"' 'use security and operationId'
reject '.components.securitySchemes.Session.name="wrong_cookie"' 'invalid session cookie'
reject '.components.schemas.Missing={"$ref":"#/components/schemas/Absent"}' 'unresolved JSON pointer'
reject '.components.schemas.Loop={"$ref":"#/components/schemas/Loop"}' 'cyclic OpenAPI reference'
reject '.components.schemas.Pattern={type:"string",pattern:"(?=unsupported)"}' 'unsupported pattern'
reject '.["routes/article/_slug/get.rt"] |= sub("a[.]title AS";"a.missing_column AS")' 'routes/article/_slug/get.rt:' source.json
reject '.["routes/articles/post.rt"] |= sub("RETURNING slug";"RETURNING title AS slug")' 'wrong origin' source.json
echo 'PASS native OpenAPI and TypedSQL rejections'
"$generator"
bash "$root/tools/assets.sh" "$PWD/static" "$journal"
grep -q 'pub type SessionUser = UserId;' generated.rt
grep -q 'p0:ArticleCommentId,p1:UserId,p2:ArticleSlug' generated.rt
grep -q 'p0:ArticleTitle,p1:UserId,p2:ArticleDescription,p3:ArticleBody' generated.rt
bash "$tests/compile.sh" journal
bash "$tests/native_host.sh" ./journal

entry() {
    grep -q 'host::main();' main.rt
    sed "s/host::main();/$1/" main.rt >entry.rt
    mv entry.rt main.rt
}
printf '\n' >>live.rt
cat "$tests/native_live.rt" >>live.rt
entry 'live::test();'
bash "$tests/compile.sh" live_test
./live_test

"$root/rwf" new --out "$tmp/hello"
mkdir -p "$tmp/hello/model/text"
printf '%s\n' '#![dialect(Rust)]' 'pub fn identity(name: String) -> String { name }' >"$tmp/hello/model/text/greeting.rt"
sed 's/Greeting { name }/Greeting { name: crate::model::text::greeting::identity(name) }/' "$tmp/hello/routes/hello/_name/get.rt" >"$tmp/get"
mv "$tmp/get" "$tmp/hello/routes/hello/_name/get.rt"
bash "$root/tools/stage.sh" app "$tmp/starter" "$tmp/hello" "$tmp/hello"
cd "$tmp/starter"
PGPORT=1 "$generator"
jq -e '.["model/text/greeting.rt"]=="model/text/greeting.rt"' sources.json >/dev/null
reject '.["model.rt"]="#![dialect(Rust)]"' "module model declared by" source.json
reject '.["host.rt"]="#![dialect(Rust)]"' "reserved by the framework" source.json
PGPORT=1 "$generator"
bash "$tests/compile.sh" starter
printf 'GET /hello/Ada HTTP/1.1\r\nAccept: application/json\r\n\r\n' | ./starter --request >response
grep -q '^HTTP/1.1 200' response
sed $'1,/^\r$/d' response | jq -e '. == {name:"Ada"}' >/dev/null
echo 'PASS independent application'
jq '.components.schemas.Directory = {
    type:"object", required:["people"], additionalProperties:false,
    properties:{
        people:{type:"array",items:{"$ref":"#/components/schemas/Greeting"}},
        title:{type:"string"}
    }
}' openapi.input.json >updated
mv updated openapi.input.json
jq --rawfile tests "$tests/native_cardinality.rt" '.["cardinality.rt"] = $tests' source.json >updated
mv updated source.json
"$generator"
entry 'cardinality::test(); test();'
cat "$tests/native_json.rt" >>main.rt
bash "$tests/compile.sh" json_test
./json_test
