#!/usr/bin/env bash
# Replay raw HTTP against a local binary on a disposable database.
set -euo pipefail
(( $# )) || { echo 'Expected a Journal binary or wrapper command' >&2; exit 1; }
command=("$@" --request)
tmp=$(mktemp -d "${TMPDIR:-/tmp}/journal-http-XXXXXXXX")
trap 'rm -r "$tmp"' EXIT
count=0 cookie= csrf=
json='Accept: application/json'
hx='HX-Request: true'
fail() { echo "Request $count ($method $path) failed: $*" >&2; exit 1; }
header() { sed -n "s/^$1: //p" "$tmp/headers"; }
contains() { grep -Fq "$1" "$tmp/body" || fail "missing $1"; }
input_value() {
    grep -o '<input [^>]*>' "$tmp/body" | grep -F " name=\"$1\"" | grep -Fq " value=\"$2\"" ||
        fail "unexpected value for $1"
}
check() { jq -e "$@" "$tmp/body" >/dev/null || fail 'unexpected JSON'; }
value() { jq -er "$1" "$tmp/body"; }
request() {
    method=$1 path=$2
    local status=$3 data=$4 type=$5 token=$csrf h length new
    shift 5
    count=$((count+1))
    for h in "$@"; do
        case $h in 'X-CSRF-Token: '*) token=${h#*: } ;; esac
    done
    length=$(printf %s "$data" | wc -c)
    {
        printf '%s %s HTTP/1.1\r\nHost: localhost\r\nCookie: %s\r\nX-CSRF-Token: %s\r\n' "$method" "$path" "$cookie" "$token"
        if [[ -n $type ]]; then printf 'Content-Type: %s\r\n' "$type"; fi
        for h in "$@"; do
            case $h in 'X-CSRF-Token: '*) ;; *) printf '%s\r\n' "$h" ;; esac
        done
        printf 'Content-Length: %d\r\n\r\n%s' "$length" "$data"
    } | "${command[@]}" >"$tmp/out"
    # Keep the body byte-exact, including any final newline.
    LC_ALL=C sed -n $'/^\r$/q;s/\r$//;p' "$tmp/out" >"$tmp/headers"
    local start
    start=$(awk '{n+=length($0)+2} END {print n+3}' "$tmp/headers")
    tail -c "+$start" "$tmp/out" >"$tmp/body"
    [[ $(awk 'NR==1 {print $2}' "$tmp/headers") == "$status" || $status == race ]] || fail "expected $status, got $(head -1 "$tmp/headers")"
    [[ -n $(header X-Request-Id) ]] || fail 'missing request ID'
    if [[ $method == HEAD || $status == 204 ]]; then
        [[ ! -s $tmp/body ]] || fail 'unexpected response body'
    else
        [[ $(header Content-Length) -eq $(wc -c <"$tmp/body") ]] || fail 'wrong response length'
    fi
    new=$(header Set-Cookie)
    if [[ -n $new ]]; then cookie=${new%%;*}; csrf=; fi
    new=$(sed -n 's/.*name="rwf-csrf" content="\([^"]*\)".*/\1/p' "$tmp/body")
    if [[ -n $new ]]; then csrf=$new; fi
}
get() { request GET "$1" "${2:-200}" '' '' "${@:3}"; }
post() { request POST "$1" "$2" "${3:-}" application/x-www-form-urlencoded "${@:4}"; }
api() { request "$1" "$2" "$3" "$4" application/json "$json" "${@:5}"; }
delete() { request DELETE "$1" "$2" '' '' "${@:3}"; }
get /healthz
[[ $(cat "$tmp/body") == ok ]]
request HEAD /healthz 200 '' ''
[[ $(header Content-Length) == 2 ]]
get /docs
contains 'id="swagger-ui" data-openapi='
get /openapi.json
check '([.paths[][] | .operationId? // empty] | length == 32) and
    (.components.schemas | length == 36 and has("ArticleDetails") and
       (.ErrorBody.required | sort == ["message", "statusCode"]) and
       ([has("Profile"),has("Comment"),has("AccountSettings"),has("ArticleSummary"),has("ArticleView")] | any | not)) and (tostring|contains("gen/db.openapi.yaml")|not)'
get /static/rwf-auto-refresh.mjs
contains WebSocket
get /static/app.css
[[ -s $tmp/body ]]
get /static/../main.rt 404
get /article/.. 400
get /article/x 406 'Accept: application/xml'
request PUT /login 405 '' ''
[[ $(header Allow) == 'GET, HEAD, POST' ]]
for uri in '/?page=2&page=3' '/?page=%FF' '/?page=1%00' '/?feed=wrong' '/?page=-1' '/?page=100000'; do get "$uri" 400; done
get '/?page=0'
get '/?page=99999'
for key in HX-Boosted HX-History-Restore-Request; do get / 200 "$hx" "$key: true"; contains '<html'; done
boosted() { get "$1" 200 "$hx" 'HX-Boosted: true' "HX-Current-URL: $2" "${@:3}"; }
boosted /register 'https://localhost/login?next=1'
[[ $(header HX-Retarget) == '[data-rwf-outlet="1"]' ]]
contains 'data-rwf-outlet="2"'
contains 'data-rwf-layout="/register|/register"'
if grep -q '<html' "$tmp/body"; then fail 'shared root rendered'; fi
boosted /register 'http://localhost/register#form'
[[ $(header HX-Retarget) == '[data-rwf-outlet="2"]' ]]
contains 'data-rwf-page=""'
if grep -q 'data-rwf-layout=' "$tmp/body"; then fail 'shared registration layout rendered'; fi
for url in 'https://elsewhere.test/register' 'http://localhost/unknown' 'broken'; do
    boosted /register "$url"
    contains '<html'
    [[ -z $(header HX-Retarget) ]]
done
boosted /register 'http://localhost/' 'HX-Target: preview'
[[ -z $(header HX-Retarget) ]]
contains '<form'
if grep -Eq '<html|data-rwf-(page|layout|outlet)=' "$tmp/body"; then fail 'fragment rendered layouts'; fi
boosted /register 'http://localhost/register' 'HX-History-Restore-Request: true'
contains '<html'
get /unknown 404 "$json"
check '.message=="Not found"'
get /unknown 404
contains 'Back to the Journal'
get /unknown 404 'Accept: text/plain'
[[ $(cat "$tmp/body") == 'Not found' ]]
get /unknown 404 'Accept: application/xml'
[[ ! -s $tmp/body ]]
get /editor 303
[[ $(header Location) == /login ]]
get / 200 'Accept-Language: fr'
contains 'Navigation principale'
name=native_$(openssl rand -hex 5)
password=$(openssl rand -hex 12)
user="username=$name&email=$name@example.com&password=$password"
get /register
contains data-rwf-fields
contains 'data-rwf-root="routes"'
contains 'data-rwf-layout="/register|/register"'
contains 'data-rwf-page=""'
contains 'name="_csrf"'
[[ -n $csrf ]]
# Two independent sessions claim the same fresh name with distinct addresses.
race() {
    tmp="$tmp/$1"
    mkdir "$tmp"
    cookie= csrf=
    get /register
    post /register race "username=rx$name&email=rx$1$name@example.com&password=$password"
    case $(awk 'NR==1 {print $2}' "$tmp/headers") in
        303) echo created ;;
        422) contains 'data-rwf-error-for="username"'; echo rejected ;;
        *) fail 'unexpected concurrent registration result' ;;
    esac
}
race a >"$tmp/a-result" & first=$!
race b >"$tmp/b-result" & second=$!
wait "$first"
wait "$second"
[[ $(sort "$tmp/a-result" "$tmp/b-result") == $'created\nrejected' ]]
count=$((count+4))
visitor=$cookie
post /register 403 "$user" 'X-CSRF-Token: wrong'
post /register 200 "username=$name" 'RWF-Validate: username'
grep -qi available "$tmp/body"
grep -q '^<form' "$tmp/body"
post /register 422 'username=.&email=bad&password=short'
contains data-rwf-invalid
if grep -q short "$tmp/body"; then fail 'password echoed'; fi
post /register 303 "$user"
[[ $visitor != "$cookie" ]]
get /register
api POST /register 200 "{\"username\":\"$name\"}" 'RWF-Validate: username' 'Accept-Language: fr'
check '.errors[0] | .code=="username_taken" and (.message|contains("déjà"))'
api POST /register 200 '{"email":"bad"}' 'RWF-Validate: email'
check '.errors == [{field:"email",code:"email_invalid",message:"Enter a valid email address"}]'
api POST /register 200 '{"password":"abc"}' 'RWF-Validate: password'
check '.errors[0].code=="too_short" and (.errors[0].message|contains("8")) and (tostring|contains("abc")|not)'
post /register 400 "$user" 'RWF-Validate: username'
get /editor
[[ -n $csrf ]]
contains 'action="/articles"'
input_value title ''
request POST /articles 415 '' text/plain
fields='description=A+%26+B&body=body+%3Cscript%3E&tags=one%2Ctwo'
post /articles 422 "title=&$fields"
contains '&lt;script&gt;'
contains data-rwf-error-for
post /articles 422 "title=&$fields" "$hx"
grep -q '^<form' "$tmp/body"
if grep -q '<html' "$tmp/body"; then fail layout; fi
post /articles 400 "title=&$fields" 'RWF-Validate: title,title'
post /articles 201 "title=Native+caf%C3%A9+$name&$fields" "$json"
slug=$(value .slug)
article=/article/$slug
get "$article"
contains rwf-auto-refresh
contains '&lt;script&gt;'
contains 'content="A &amp; B"'
get "$article" 200 "$json"
[[ $(value .author.username) == "$name" ]]
get "$article" 200 'Accept-Language: en;q=0.3, fr-CA;q=0.8'
contains 'lang="fr"'
get "$article" 406 'Accept: text/html;q=0, application/json;q=0, */*;q=1'
boosted "$article" 'http://localhost/'
contains 'rwf-auto-refresh'
[[ $(header HX-Retarget) == '[data-rwf-outlet="1"]' ]]
get "$article" 200 "$hx"
if grep -q '<html' "$tmp/body"; then fail layout; fi
api QUERY /articles 200 "{\"authors\":[\"$name\"]}"
[[ $(value '.articles[0].slug') == "$slug" ]]
api QUERY /articles 400 '{"untilUnix":4294967296}'
while IFS= read -r raw; do api QUERY /articles 400 "$raw"; done <<'JSON'
[]
null
{"tags":["abc",]}
{"tags":null}
{"tags":"abc"}
{"authors":[".."]}
{"authors":[null]}
{"other":1}
{"fromUnix":false}
{"fromUnix":-1}
{"fromUnix":0.0}
{"fromUnix":1e0}
{"fromUnix":01}
{"tags":[],"ta\u0067s":[]}
{"tags":["\ud800"]}
{"tags":["\u0000"]}
{} trailing
{"tags":[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]}
JSON
request QUERY /articles 415 '' application/x-www-form-urlencoded
api QUERY /articles 200 '{"tags":["a\tb","a,b","%09","\"","\\","NULL","{}\n"]}'
get "/editor/$slug"
contains "action=\"/editor/$slug\""
input_value title "Native café $name"
input_value description 'A &amp; B'
input_value tags 'one,two'
contains 'body &lt;script&gt;'
post "/editor/$slug" 422 'title=&description=Edited&body=New+body&tags=' "$hx"
contains 'data-rwf-error-for="title"'
input_value title ''
input_value description Edited
contains 'New body'
input_value tags ''
get "/editor/$slug"
input_value title "Native café $name"
post "/editor/$slug" 303 "title=Updated&$fields"
post "$article/favorite" 400 '' 'RWF-Validate: *'
post "$article/favorite" 204
post "$article/favorite" 204
get "$article" 200 "$json"
check '.favoritesCount==1'
get "/profile/$name/favorites"
contains Updated
delete "$article/favorite" 204
get "/profile/$name"
get "/profile/$name/feed?page=1"
get '/feed?feed=following'
get "$article/comments"
post "$article/comments" 422 'body='
contains 'Write a comment of 1 to 20,000 characters'
post "$article/comments" 422 'body=+++'
contains 'Write a comment of 1 to 20,000 characters'
post "$article/comments" 422 'body=a&body=b'
contains 'Only one value is allowed'
post "$article/comments" 422 ''
contains 'This field is required'
post "$article/comments" 422 "body=$(printf '%020001d' 0)"
contains 'Use at most 20000 characters'
post "$article/comments" 204 'body=++Native+comment+%3Ca%3E++'
get "$article"
contains 'Native comment &lt;a&gt;'
id=$(sed -n 's,.*\/comments/\([0-9][0-9]*\).*,\1,p' "$tmp/body" | head -1)
comment="$article/comments/${id:?missing comment}"
alice=$cookie token=$csrf
cookie= csrf=
get /register
post /register 303 "username=${name}b&email=${name}b@example.com&password=$password"
get /settings
post /settings 422 "username=$name&email=other$name@example.com"
contains 'data-rwf-error-for="username"'
post /settings 422 "username=other$name&email=$name@example.com"
contains 'data-rwf-error-for="email"'
post "/profile/$name/follow" 204
get '/?feed=following'
contains Updated
delete "/profile/$name/follow" 204
delete "$comment" 404
delete "$article" 404 "$json"
get "/editor/$slug" 404
cookie=$alice csrf=$token
delete "${article}-missing/comments/$id" 404
delete "$comment" 204
delete "$comment" 404
get /settings
post /settings 303 "username=$name&email=$name@example.com&bio=hello"
api POST /mcp 400 '{"jsonrpc":"2.0","id":1,"id":2,"method":"tools/list"}'
check '.error.code==-32700'
rpc() {
    local payload
    payload=$(jq -nc --arg method "$1" --argjson params "$2" '{jsonrpc:"2.0",id:1,$method,$params}')
    api POST /mcp "$3" "$payload" "${@:4}"
}
rpc tools/list '{}' 200
check '[.result.tools[].name]==["article","searchArticles","createArticle"]'
rpc tools/list '{}' 403 'Origin: http://localhost'
rpc tools/call '{"name":"deleteComment"}' 200
check '.error.code==-32602'
rpc tools/call "$(jq -nc --arg slug "$slug" '{name:"article",arguments:{$slug}}')" 200
[[ $(value .result.structuredContent.slug) == "$slug" ]]
publish=$(jq -nc --arg name "$name" '{name:"createArticle",arguments:{body:{title:("MCP "+$name),tags:$name,description:"A & B",body:"body <script>"}}}')
rpc tools/call "$publish" 200 'X-CSRF-Token: wrong'
check '.result.isError'
rpc tools/call "$publish" 200
published=$(value .result.structuredContent.slug)
rpc tools/call "$(jq -nc --arg name "$name" '{name:"searchArticles",arguments:{body:{tags:[$name]}}}')" 200
[[ $(value '.result.structuredContent.articles[0].slug') == "$published" ]]
delete "/article/$published" 204 "$json"
delete "$article" 204 "$json"
get "$article" 404
post "$article/favorite" 404
post "$article/comments" 404 'body=missing'
post /logout 303
get /login
post /login 403 '_csrf=a&_csrf=b' "$json"
post /login 403 '_csrf=bad' "$json"
post /login 400 'email=wrong%FF' "$json"
post /login 400 'email=%' "$json"
post /login 422 'email=a&email=b&password=secret' "$json"
check '.errors[0].code=="duplicate_field" and (tostring|contains("secret")|not)'
api POST /login 200 "{\"email\":\"$name@example.com\",\"password\":\"incorrect-login-test\"}" 'RWF-Validate: *'
check '.=={valid:true,errors:[]}'
post /login 422 "email=missing-$name@example.com&password=incorrect-login-test"
contains 'Incorrect email or password'
post /login 422 "email=$name@example.com&password=incorrect-login-test"
contains 'Incorrect email or password'
if grep -q incorrect-login-test "$tmp/body"; then fail 'password echoed'; fi
post /login 303 "email=$name@example.com&password=$password"
get /settings
contains hello
post /logout 200 '' "$hx"
[[ $(header HX-Redirect) == / && -z $(header HX-Location) ]]
get /login
post /login 200 "email=$name@example.com&password=$password" "$hx"
[[ $(header HX-Redirect) == / && -z $(header HX-Location) ]]
echo "PASS $count native HTTP requests through the Journal executable"
