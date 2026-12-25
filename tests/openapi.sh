#!/usr/bin/env bash
# Offline compatibility checks. No listener and no connection to either API.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd -P)
fixtures=$root/tests/openapi
prepare() {
    bash "$root/tools/stage.sh" generator "$tmp/gen"
    if [[ -n ${CORPUS_DIR:-} ]]; then
        CORPUS_DIR=$(cd "$CORPUS_DIR" && pwd -P) bash "$fixtures/refresh.sh"
        mkdir -p "$tmp/full"
        cp "$CORPUS_DIR/github.json" "$CORPUS_DIR/stripe.json" "$tmp/full/"
    fi
    for provider in github stripe; do
        bash "$root/tools/stage.sh" app "$tmp/$provider" "$fixtures/service" "$root/starter"
        cp "$fixtures/$provider.json" "$tmp/$provider/openapi.input.json"
    done
    echo '{}' >"$tmp/stripe/source.json"
    jq '.paths["/users"].get.operationId = "emojis-get"' "$fixtures/github.json" >"$tmp/collision"
    jq '.paths["/users"].get.parameters += [.paths["/users"].get.parameters[0]]' "$fixtures/github.json" >"$tmp/duplicate"
    jq '.paths["/licenses/_license"].get = {operationId:"literalLicense",responses:{"204":{description:"Done"}}}' "$fixtures/github.json" >"$tmp/literal"
    jq '.paths["/users"].parameters = [{name:"since",in:"query",schema:{type:"boolean"}}]' "$fixtures/github.json" >"$tmp/override"
    jq '.components.schemas["simple-user"].properties.type_ = {type:"integer"}' "$fixtures/github.json" >"$tmp/field"
    jq '.components.schemas["rate-limit"].properties.limit = {anyOf:[]}' "$fixtures/github.json" >"$tmp/union"
    jq '.components.schemas["copilot-code-review-request-denied"].allOf[1].properties.message={type:"integer"}' "$fixtures/github.json" >"$tmp/conflict"
    jq '.components.schemas.Loop={anyOf:[{"$ref":"#/components/schemas/Loop"},{type:"integer"}]}' "$fixtures/github.json" >"$tmp/loop"
    jq '.components.schemas.Regex={type:"string",pattern:"(?=unsupported)"}' "$fixtures/github.json" >"$tmp/pattern"
    jq '.components.schemas.NegLook={type:"string",pattern:"(?!abc)"}' "$fixtures/github.json" >"$tmp/neglook"
    jq '.components.schemas.Backref={type:"string",pattern:"(a)\\1"}' "$fixtures/github.json" >"$tmp/backref"
    jq '.components.schemas.ZeroStep={type:"integer",multipleOf:0}' "$fixtures/github.json" >"$tmp/zerostep"
    jq '.components.schemas.NegStep={type:"number",multipleOf:-0.5}' "$fixtures/github.json" >"$tmp/negstep"
    jq '.components.schemas.Cond={type:"object",if:{type:"object"},then:{type:"object"}}' "$fixtures/github.json" >"$tmp/cond"
    jq '.components.schemas.PatProp={type:"object",patternProperties:{"^x-":{type:"string"}}}' "$fixtures/github.json" >"$tmp/patprop"
    jq '.components.schemas["basic-error"].additionalProperties=false' "$fixtures/github.json" >"$tmp/closed"
    jq '.components.schemas.country_spec.properties.supported_bank_account_currencies.properties = {additional:{type:"string"}}' "$fixtures/stripe.json" >"$tmp/mixed"
    jq '.components.securitySchemes.basicAuth.scheme="digest" |
        .paths["/zen"].get = {operationId:"metaGetZen", responses:{"200":{description:"ok"}}}' "$fixtures/stripe.json" >"$tmp/secured"
    bash "$root/tools/stage.sh" app "$tmp/more" "$fixtures/requests" "$root/starter"
    jq -f "$fixtures/refinements.jq" "$fixtures/requests.json" >"$tmp/more/openapi.input.json"
}
if [[ ${1:-} == --prepare ]]; then tmp=$2; prepare; exit; fi
if [[ ${1:-} == --run ]]; then tmp=$2
else
    tmp=$(mktemp -d "${TMPDIR:-/tmp}/rwf-openapi-XXXXXXXX")
    trap 'rm -r "$tmp"' EXIT
    prepare
fi
compile() { bash "$root/tests/compile.sh" "$1"; }
(cd "$tmp/gen"; compile generator)
gen=$tmp/gen/generator
reject() {
    cp "$tmp/$1" openapi.input.json
    if { "$gen" "${@:3}"; } >log 2>&1 || ! grep -Fq "$2" log; then
        cat log >&2
        echo "Expected rejection of $1" >&2
        exit 1
    fi
}
# Exercise entire documents without filtering metadata, security or paths.
# Use the actual scaffold output, then count generated routes and readers.
full() (
    local api=$1 routes=$2 schemas=$3
    mkdir "$tmp/full/$api"
    cd "$tmp/full/$api"
    cp "../$api.json" openapi.input.json
    cp "$root/host/modules.txt" .
    echo '{}' >source.json
    echo '{}' >refresh.input.json
    echo '{"default":"en","locales":{"en":{}}}' >messages.input.json
    "$gen" --sync
    mv missing.json source.json
    "$gen" >log
    grep -Fq "RWF: $routes routes," log
    [[ $(grep -c '^reader!(pub fn read_json_' generated.rt) == "$schemas" ]]
    [[ -s main.rt && -s openapi.json ]]
    # Public schema names can collide with names derived from inline types.
    LC_ALL=C sed -nE 's/^(model! \{ pub struct |(choice|recursive|domain)!\(|pub (type|struct|enum) )([a-zA-Z0-9_]+).*/\4/p' generated.rt |
        LC_ALL=C sort | uniq -d >duplicates
    if [[ -s duplicates ]]; then cat duplicates >&2; exit 1; fi
    echo "PASS $api full source generation, $routes routes and $schemas schema readers"
)
if [[ -d $tmp/full ]]; then
    full github 1281 995
    full stripe 612 1538
fi
cd "$tmp/github"
reject collision 'operationId collision'
reject duplicate 'duplicate parameter'
reject field 'field collision'
reject union 'empty anyOf'
reject conflict 'conflicting allOf field message'
reject loop 'cyclic OpenAPI reference without a child value'
reject pattern 'unsupported pattern'
reject neglook 'unsupported pattern'
reject backref 'unsupported pattern'
reject zerostep 'invalid multipleOf'
reject negstep 'invalid multipleOf'
reject cond 'unsupported schema keyword if'
reject patprop 'unsupported schema keyword patternProperties'
reject closed 'unsupported allOf branch constraint additionalProperties'
echo '{}' >empty
cp source.json handlers
cp empty source.json
cp "$tmp/literal" openapi.input.json
"$gen" --sync
grep -Fq '"routes/licenses/_license/get.rt"' missing.json
grep -Fq '"routes/licenses/[license]/get.rt"' missing.json
grep -Fq '"routes/repos/[owner]/[repo]/releases/assets/[asset_id]/get.rt"' missing.json
echo 'PASS literal underscores and nested path parameters'
cp "$tmp/override" openapi.input.json
"$gen" --sync
grep -Fq '_since: Option<i32>, _per_page: Option<i32>' missing.json
grep -Fq 'input: ActionsCreateRepoVariableInput' missing.json
grep -Fq 'input: Option<Nullable<PullsRequestCopilotCodeReviewInput>>' missing.json
cp handlers source.json
cp "$fixtures/github.json" openapi.input.json
"$gen"
grep -q '"operationId":"rate-limit/get"' openapi.json
grep -q 'RateLimitOverviewResources' generated.rt
if grep -q 'RateLimitOverviewResources' openapi.json; then exit 1; fi
compile github
request() {
    local method=$1 path=$2 status=$3 expected=$4 body=${5:-} media=${6:-application/json}
    printf '%s %s HTTP/1.1\r\nHost: localhost\r\nContent-Type: %s\r\nContent-Length: %s\r\n\r\n%s' \
       "$method" "$path" "$media" "${#body}" "$body" | ./github --request >response 2>events
    if ! grep -q "^HTTP/1.1 $status " response || ! grep -Fq "$expected" response; then
        head -c 500 response >&2
        cat events >&2
        exit 1
    fi
}
request GET /emojis 200 '"wave":"https://example.org/wave.png"'
request GET /gitignore/templates 200 '["Rattle"]'
request GET /gitignore/templates/A%2FB 200 '"name":"A/B"'
request GET '/licenses?featured=true&per_page=10&page=2' 200 '"url":null'
request GET '/licenses?featured=true&per_page=invalid&page=2' 400 ''
request GET /licenses/unknown 404 '"message":"unknown license"'
request GET /repos/example/demo/releases/assets/17 200 '"uploader":null'
request GET /repos/example/demo/releases/assets/abc 400 ''
request GET /rate_limit 200 '"core":{"limit":100'
grep -q '^X-RateLimit-Remaining: 99' response
grep -q '"operation":"rate-limit/get"' events
request GET /users 200 '"id":9007199254740993'
grep -q '"type":"User"' response
request GET /zen 200 'Keep it typed'
path=/repos/example/demo/actions/variables
request POST "$path" 201 '{}' '{"name":"COLOR","value":"blue"}'
request POST "$path" 400 '' ''
request POST "$path" 400 '' 'null'
request POST "$path" 400 'required_field' '{"value":"blue"}'
request POST "$path" 400 'invalid_value' '{"name":"COLOR","value":false}'
path=/repos/example/demo/pulls/42/copilot-code-review
printf 'POST %s HTTP/1.1\r\nHost: localhost\r\n\r\n' "$path" | ./github --request >response 2>events
grep -q '^HTTP/1.1 201 ' response
grep -Fq '"node_id":"omitted"' response
request POST "$path" 415 '' '{}' text/plain
request POST "$path" 201 '"node_id":"null"' 'null'
request POST "$path" 201 '"node_id":"empty"' '{}'
request POST "$path" 422 '"failure_reason":"INVALID_REVIEW_EFFORT"' '{"review_effort":"other"}'
grep -Fq '"message":"unknown effort"' response
request POST "$path" 422 'invalid_value' '{"review_effort":true}'
# The local fixture labels each input state. A missing required body must
# still fail in the MCP adapter before it can reach the action.
review='{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"pulls/request-copilot-code-review","arguments":{"owner":"example","repo":"demo","pull_number":42'
request POST /mcp 200 '"node_id":"omitted"' "$review"'}}}'
request POST /mcp 200 '"node_id":"null"' "$review"',"body":null}}}'
request POST /mcp 200 '"node_id":"empty"' "$review"',"body":{}}}}'
request POST /mcp 200 '"code":-32602' '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"actions/create-repo-variable","arguments":{"owner":"example","repo":"demo"}}}'
echo 'PASS GitHub 3.1, 11 operations, 22 HTTP and 4 MCP requests, public identifiers and typed headers'

cd "$tmp/stripe"
reject mixed 'field collision'
reject secured 'unsupported security scheme basicAuth' --sync
cp "$fixtures/stripe.json" openapi.input.json
"$gen"
sed '/^fn main() { host::main(); }$/d' main.rt >entry
cat "$fixtures/stripe.rt" >>entry
mv entry main.rt
compile stripe
./stripe

cd "$tmp/more"
"$gen"
compile more
bash "$fixtures/replay.sh" ./more
grep -Fq 'ghost minLength:' generated.rt
grep -Fq 'ghost maxLength:' generated.rt
grep -Fq 'ghost minimum: { (pos 0 -ℤ pos 10) ≤ℤ value }' generated.rt
grep -Fq 'ghost maximum: { value ≤ℤ pos 4 }' generated.rt
grep -Fq 'ghost minimum: { 1 ≤ value }' generated.rt
grep -Fq 'ghost minimum: { pos 2147483649 ≤ℤ value }' generated.rt
grep -Fq 'ghost multipleOf: { value % 5 ≡ 0 }' generated.rt
grep -Fq 'ghost multipleOf: { value %ℤ pos 5 ≡ pos 0 }' generated.rt
grep -Fq 'ghost multipleOf: { value %ℤ pos 3 ≡ pos 0 }' generated.rt
grep -Fq 'ghost not_0: { value ≢ pos 0 }' generated.rt
grep -Fq 'ghost not_0: { value ≢ [ 46 ] }' generated.rt
grep -Fq 'ghost format_uuid: { IsUuid value }' generated.rt
grep -Fq 'ghost format_email: { IsEmailShape value }' generated.rt
grep -Fq 'ghost format_date: { IsDateShape value }' generated.rt
grep -Fq 'ghost pattern_bytes:' generated.rt
grep -Fq 'ghost pattern_prefix:' generated.rt
grep -Fq 'ghost pattern_suffix:' generated.rt
grep -Fq 'ghost minItems: { 1 ≤ length value }' generated.rt
grep -Fq 'ghost maximum: { scaled ≤ℤ pos 99999999 }' generated.rt
grep -Fq 'pub enum Status { Draft, Published, Archived }' generated.rt
grep -Fq 'pub enum EmptyEnum {}' generated.rt
grep -Fq 'domain_impl!(Version,String,direct_ctor);' generated.rt
grep -Fq 'domain_impl!(BigNfa,String,' generated.rt
if grep -Fq 'domain_impl!(BigNfa,String,direct_ctor)' generated.rt; then echo "BigNfa should fall back to runtime NFA" >&2; exit 1; fi
grep -Fq 'array_domain_impl!(RefInitialsList,Initials,direct_ctor);' generated.rt
if grep -Fq 'array_domain_impl!(MinLenNames,String,direct_ctor)' generated.rt; then echo "MinLenNames must keep runtime item validation" >&2; exit 1; fi
grep -Fq 'ghost not_0: { value ≢ pos 1 }' generated.rt
if grep -Eq 'pub fn (NotAnEmail|BAD123)\b|pub enum (MailEnum|PatternEnum|LengthPatternEnum) \{[^}]*(NotAnEmail|BAD123)' generated.rt; then echo "Unsound enum constructor leaked into generated.rt" >&2; exit 1; fi
sed '/^fn main() { host::main(); }$/d' main.rt >entry
cat "$fixtures/refinements.rt" >>entry
mv entry main.rt
compile refinements
./refinements
