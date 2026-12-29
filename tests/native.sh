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
reject '.["routes/article/[slug]/get.rt"] |= sub("a[.]title AS";"a.missing_column AS")' 'routes/article/[slug]/get.rt:18:13: sql!' source.json
reject '.["routes/articles/post.rt"] |= sub("RETURNING slug";"RETURNING title AS slug")' 'wrong origin' source.json
reject '.locales.fr.too_short |= sub("minimum";"other")' 'too_short: inconsistent arguments' messages.input.json
reject '.locales.en.settings=".unknown"' 'settings: unsupported message' messages.input.json
reject '.components.schemas.ArticleId={type:"object",properties:{}}' 'components/schemas/ArticleId collides with articles.id'
reject '.paths["/"].get.operationId="Feed"' 'generated response collision between'
reject '.["routes/loading.rt"] |= sub("pub fn loading";"pub async fn loading")' 'routes/loading.rt: expected pub fn loading' source.json
reject '.["routes/article/loading.rt"] |= sub("locale: &str";"locale: String")' 'routes/article/loading.rt: expected pub fn loading' source.json
reject '.["routes/register/post.rt"] += "\npub fn issue() {}\n"' 'move issue to the typed form Messages implementation' source.json
echo 'PASS native OpenAPI, loading views and TypedSQL rejections'
cp source.json original
jq 'del(.["routes/healthz/get.rt"])' original >source.json
"$generator" --sync
jq -e '.["routes/healthz/get.rt"] | startswith("#![dialect(Rattle)]")' missing.json >/dev/null
mv original source.json
"$generator"
bash "$root/tools/assets.sh" "$PWD/static" "$journal"
grep -q 'pub type SessionUser = UserId;' generated.rt
grep -q 'pub mod db' generated.rt
grep -q 'pub struct Articles' generated.rt
grep -q 'p0:ArticleCommentId,p1:UserId,p2:ArticleSlug' generated.rt
grep -q 'p0:ArticleId,p1:ArticleTitle,p2:UserId,p3:ArticleDescription,p4:ArticleBody' generated.rt
bash "$tests/compile.sh" journal
bash "$tests/native_host.sh" ./journal

entry() {
    grep -q 'host::main();' main.rt
    sed "s/host::main();/$1/" main.rt >entry.rt
    mv entry.rt main.rt
}
printf '\n' >>live.rt
# Only the disposable live binary gets counters and the real offline plan.
node "$root/tools/offline/catalog.mjs" "$journal" "$PWD"
sed -i '/^pub async fn dispatch_bytes(/a\    crate::live::count(0);' host.rt
sed -i '/^pub async fn action</a\    crate::live::count(1);' route_article.rt
sed -i '/^pub async fn query(/a\    crate::live::count(2);' channel.rt
sed -i '/let body = F::respond(a.article, |post|/i\    crate::live::count(3);' route_article.rt
sed -i '/let result = db.query(/i\        count(4);' live.rt
sed -i '/let rows = db.query(view.sql/i\            crate::live::count_view(view.name);' eager_sync.rt
cat "$tests/native_live.rt" >>live.rt
cat "$tests/native_forms.rt" >>forms.rt
entry 'http::run(live::test()); forms::test();'
bash "$tests/compile.sh" live_test
./live_test

"$root/rwf" new --out "$tmp/hello"
mkdir -p "$tmp/hello/model/text"
printf '%s\n' '#![dialect(Rust)]' 'pub fn identity(name: String) -> String { name }' >"$tmp/hello/model/text/greeting.rt"
sed 's/Greeting { name }/Greeting { name: crate::model::text::greeting::identity(name) }/' "$tmp/hello/routes/hello/[name]/get.rt" >"$tmp/get"
mv "$tmp/get" "$tmp/hello/routes/hello/[name]/get.rt"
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
printf 'GET / HTTP/1.1\r\n\r\n' | ./starter --request >response
grep -q 'data-rwf-root="routes"' response
grep -q 'data-rwf-page=""' response
if grep -q 'data-rwf-loading=' response; then exit 1; fi
bash "$root/tools/assets.sh" "$PWD/static" "$tmp/hello"
[[ -s static/htmx.min.js && -s static/morphdom.mjs && ! -e static/ui-sdk && ! -e static/swagger-ui && ! -e static/marked.mjs ]]
mkdir -p "$tmp/service/static" "$tmp/api"
echo 'body {}' >"$tmp/service/static/style.css"
echo '{"paths":{}}' >"$tmp/api/openapi.json"
bash "$root/tools/assets.sh" "$tmp/api/static" "$tmp/service"
[[ -f $tmp/api/static/style.css && ! -f $tmp/api/static/htmx.min.js ]]
echo 'PASS independent application and browser dependencies'
cat >messages.input.json <<'EOF'
{"default":"en","locales":{
  "en":{"items":".input {$who :string}\n.input {$count :integer}\n.match $count\none {{{$who} has one}}\n* {{{$who} has {$count}}}"},
  "fr":{"items":".input {$who :string}\n.input {$count :integer}\n.match $count\none {{{$who} a {$count} élément}}\n* {{{$who} a {$count} éléments}}"}
}}
EOF
jq '.paths["/echo/{name}"]=.paths["/hello/{name}"] | .paths["/echo/{name}"].get.operationId="echoGreeting"' openapi.input.json >updated
mv updated openapi.input.json
"$generator" --sync
bash "$root/tools/sync.sh" "$tmp/hello" missing.json
stub="$tmp/hello/routes/echo/[name]/get.rt"
grep -Fq 'action<F:Format<Greeting>>' "$stub"
echo '// preserved edit' >>"$stub"
cp "$stub" original-stub
bash "$root/tools/sync.sh" "$tmp/hello" missing.json
cmp "$stub" original-stub
jq --rawfile stub "$stub" '.["routes/echo/[name]/get.rt"]=$stub' source.json >updated
mv updated source.json
"$generator" --sync
jq -e '. == {}' missing.json >/dev/null
echo 'PASS typed route synchronization and idempotence'
source "$tests/contracts.sh"
jq '.components.schemas.Edit = {
    type:"object", required:["id","bio"], additionalProperties:false,
    properties:{id:{type:"integer",format:"int64"}, bio:{type:["null","string"]}, title:{type:["string","null"]}}
} | .components.schemas.Directory = {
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
entry 'http::run(cardinality::test()); test();'
cat "$tests/native_json.rt" >>main.rt
bash "$tests/compile.sh" json_test
./json_test

bash "$root/tools/stage.sh" app "$tmp/views" "$root/starter" "$root/starter"
bash "$tests/views.sh" --prepare "$tmp/views"
bash "$tests/views.sh" --run "$tmp/views" "$generator"
