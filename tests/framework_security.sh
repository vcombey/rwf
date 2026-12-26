#!/usr/bin/env bash
# Exercise generated routes and the RWF host without Journal, SQL or a listener.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd -P)
tmp=$(mktemp -d "${TMPDIR:-/tmp}/rwf-security-XXXXXXXX")
trap 'rm -r "$tmp"' EXIT
unset DATABASE_URL RWF_OAUTH_ORIGIN RWF_AUTH_Service
export PGHOST=127.0.0.1 PGPORT=1 RWF_ORIGIN=https://app.example.test
RWF_SESSION_KEY=$(openssl rand -hex 32)
export RWF_SESSION_KEY
bash "$root/tools/stage.sh" generator "$tmp/gen"
(cd "$tmp/gen" && bash "$root/tests/compile.sh" generator)
bash "$root/tools/stage.sh" app "$tmp/app" "$root/starter" "$root/starter"
cd "$tmp/app"
jq '
    .components.securitySchemes.Service = {type:"http",scheme:"bearer"} |
    .components.schemas.Entry = {
        type:"object",additionalProperties:false,required:["label","password"],
        properties:{label:{type:"string",minLength:2},password:{type:"string",format:"password",writeOnly:true}}
    } |
    .paths["/save"].post = {
        operationId:"save",
        requestBody:{required:true,content:{"application/x-www-form-urlencoded":{
            schema:{"$ref":"#/components/schemas/Entry"}
        }}},
        responses:{"204":{description:"Saved"},"403":{description:"Forbidden"},"422":{description:"Invalid"}}
    } |
    .paths["/service"].get = {
        operationId:"service",security:[{Service:[]}],responses:{"204":{description:"Authorized"}}
    }
' openapi.input.json >contract
mv contract openapi.input.json
cat >home <<'RT'
#![dialect(Rust)]
use crate::rwf::*;
use crate::generated::*;

pub async fn action(_ctx: Context) -> Action<HomeResponse> {
    let label = "A & <B> \"C\" 'D'";
    Ok(HomeResponse::Status200(html! {
        <p title={label}>{label}</p>
        <form action={url!(/save)} method="post">
            <input name="label" />
            <input type="password" name="password" />
        </form>
    }))
}
RT
cat >save <<'RT'
#![dialect(Rust)]
use crate::rwf::*;
use crate::generated::*;

pub async fn action(_ctx: Context, _input: Entry) -> Action<SaveResponse> {
    Ok(SaveResponse::Status204)
}
RT
cat >service <<'RT'
#![dialect(Rust)]
use crate::rwf::*;
use crate::generated::*;

pub async fn action(_config: Config) -> Action<ServiceResponse> {
    Ok(ServiceResponse::Status204)
}
RT
jq --rawfile home home --rawfile save save --rawfile service service '
    .["routes/get.rt"]=$home | .["routes/save/post.rt"]=$save | .["routes/service/get.rt"]=$service
' source.json >sources
mv sources source.json
"$tmp/gen/generator"
bash "$root/tests/compile.sh" app

request() {
    local method=$1 path=$2 status=$3 body=${4:-} header=${5:-}
    {
        printf '%s %s HTTP/1.1\r\nHost: app.example.test\r\n' "$method" "$path"
        if [[ -n $header ]]; then printf '%s\r\n' "$header"; fi
        if [[ $method == POST ]]; then
            printf 'Content-Type: application/x-www-form-urlencoded\r\nAccept: application/json\r\n'
        fi
        printf 'Content-Length: %d\r\n\r\n%s' "${#body}" "$body"
    } | ./app --request >response 2>events
    grep -q "^HTTP/1.1 $status " response || {
        echo "$method $path expected $status, received $(head -1 response | cut -d' ' -f2)" >&2
        exit 1
    }
    if grep -Eq 'fixture-private-value|fixture-service' response events; then
        echo "$method $path exposed a test credential" >&2
        exit 1
    fi
}
request GET / 200
escaped='A &amp; &lt;B&gt; &quot;C&quot; &#39;D&#39;'
grep -Fq "title=\"$escaped\">$escaped</p>" response
echo 'PASS RWF HTML text and attribute escaping'
cookie=$(sed -n 's/^Set-Cookie: \(rwf_session=[^;]*\);.*/\1/p' response)
csrf=$(sed -n 's/.*name="_csrf" value="\([^"]*\)".*/\1/p' response)
[[ -n $cookie && -n $csrf ]]
grep -q '^Set-Cookie: rwf_session=.*; HttpOnly; SameSite=Lax; Max-Age=2592000; Secure' response
fields='label=ok&password=fixture-private-value'
request POST /save 403 "$fields" "Cookie: $cookie"
request POST /save 204 "$fields&_csrf=$csrf" "Cookie: $cookie"
echo 'PASS RWF HTTPS session and CSRF-protected form submission'
request POST /save 422 "label=x&password=fixture-private-value&_csrf=$csrf" "Cookie: $cookie"
sed '1,/^\r$/d' response | jq -e '.errors[0].field == "label"' >/dev/null
grep -Fq '"operation":"save"' events
echo 'PASS RWF write-only field omitted from validation response and events'
request GET /service 401
grep -q '^WWW-Authenticate: Bearer' response
export RWF_AUTH_Service=fixture-service
request GET /service 401
request GET /service 204 '' "Authorization: Bearer $RWF_AUTH_Service"
echo 'PASS RWF OpenAPI Bearer requirement and challenge'
