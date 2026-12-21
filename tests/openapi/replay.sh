#!/usr/bin/env bash
# Synthetic credentials used only inside this offline request replay.
set -euo pipefail
binary=$1
export RWF_AUTH_basicAuth='demo:password' RWF_AUTH_bearerAuth='local-test'
check() {
    local method=$1 path=$2 status=$3 body=$4 expected=$5 auth
    auth=${6-Bearer local-test}
    printf '%s %s HTTP/1.1\r\nHost: localhost\r\nAuthorization: %s\r\nContent-Type: application/json\r\nContent-Length: %s\r\n\r\n%s' \
        "$method" "$path" "$auth" "${#body}" "$body" | "$binary" --request >response 2>events
    if ! grep -q "^HTTP/1.1 $status " response || ! grep -Fq "$expected" response; then
        head -c 500 response >&2
        cat events >&2
        exit 1
    fi
    if grep -Eq 'local-test|demo:password|ZGVtbzpwYXNzd29yZA' response events; then exit 1; fi
}
check GET /filters 401 '' 'WWW-Authenticate: Basic realm="rwf", charset="UTF-8", Bearer' ''
check GET /filters 401 '' '' 'Bearer other'
check GET /filters 401 '' '' 'Basic not-base64'
check GET /filters 200 '' '"/filters"' 'Basic ZGVtbzpwYXNzd29yZA=='
check GET '/filters?created[gte]=10&expand[]=a%2Bb&expand[]=c' 200 '' '"/filters?created%5Bgte%5D=10&expand%5B%5D=a%2Bb&expand%5B%5D=c"'
check GET '/filters?created%5Blt%5D=20' 200 '' '"/filters?created%5Blt%5D=20"'
check GET '/filters?created=5' 200 '' '"/filters?created=5"'
check GET '/filters?cwes=79' 200 '' '"/filters?cwes=79"'
check GET '/filters?cwes[]=79&cwes[]=284' 200 '' '"/filters?cwes%5B%5D=79&cwes%5B%5D=284"'
check GET '/filters?filter[type]=applicability_scope&filter[applicability_scope][prices][0][id]=id_1' 200 '' 'filter%5Bapplicability_scope%5D%5Bprices%5D%5B0%5D%5Bid%5D=id_1'
check GET '/filters?filter[type]=applicability_scope&filter[applicability_scope][prices][999999][id]=id_1' 400 '' ''
for bad in 'created[gt]=bad' 'created[gt]=1&created[gt]=2' 'created=2&created[gt]=1' 'created[foo]=1' 'created[foo][gt]=2' 'expand=a' 'expand[]=a&expand=b'; do
    check GET "/filters?$bad" 400 '' ''
done
check POST /values 200 '{"value":7,"+1":2,"-1":0,"type":"up","x-y":"z","free":{"a":[true,null,{}]},"union":1}' \
    '{"+1":2,"-1":0,"free":{"a":[true,null,{}]},"type":"up","union":1,"value":7,"x-y":"z"}'
check POST /values 200 '{"value":"ok","free":{},"limit":1.5}' '"limit":1.5'
check POST /values 400 '{"value":7,"free":{},"limit":1}' 'invalid_value'
check POST /values 400 '{"value":false,"free":{}}' 'invalid_value'
check POST /values 400 '{"value":7,"free":42}' 'invalid_value'
check POST /values 200 '{"value":7,"free":{},"milestone":"v2","details":{"label":"a"}}' '"milestone":"v2"'
check POST /values 400 '{"value":7,"free":{},"milestone":null}' 'invalid_value'
check POST /values 400 '{"value":7,"free":{},"details":{"count":3}}' 'required_field'
check POST /values 400 '{"value":7,"free":{},"details":{"label":"a","count":3}}' 'invalid_value'
invoice='{"id":"in_1","latest_revision":{"id":"in_2","latest_revision":"in_3"}}'
check POST /values 200 '{"value":7,"free":{},"invoice":'"$invoice"'}' "$invoice"
check POST /values 400 '{"value":7,"free":{},"invoice":{"id":"in_1","latest_revision":{"id":false}}}' ''
tree='{"children":[{"id":2}],"edge":{"target":{"id":3}},"id":1,"next":{"id":4}}'
check POST /values 200 '{"value":7,"free":{},"node":'"$tree"'}' "$tree"
for bad in '{"id":1,"next":{}}' '{"id":1,"children":[{"id":0}]}' '{"id":1,"edge":{"target":{"id":"3"}}}' '{"id":1,"next":{"id":1,"extra":false}}'; do
    check POST /values 400 '{"value":7,"free":{},"node":'"$bad"'}' ''
done
check POST /values 200 '{"value":7,"free":{},"labels":{"count":1,"custom":"yes"}}' '"labels":{"count":1,"custom":"yes"}'
check POST /values 400 '{"value":7,"free":{},"labels":{"count":1,"custom":false}}' ''
check POST /values 200 '{"value":7,"free":{},"version":"1.0.2","contents":"YQ==","endpoint":"/v1/tax/calculations/a/line_items"}' '"contents":"YQ=="'
for bad in '"version":"1x0x2"' '"contents":"YQ=!"' '"endpoint":"/v1/tax/calculations//line_items"' '"impossible":{"blocked":null}' '"impossible":{"blocked":{}}'; do
    check POST /values 400 '{"value":7,"free":{},'"$bad"'}' ''
done
amounts='[9007199254740991.999999999999,-5.500,1.0200e-5,0,-0]'
check POST /amounts 200 "$amounts" "$amounts"
for body in '[-5.50000000000000001]' '[9007199254740992]' '[9.1e15]' '["1.23"]' '[true]' 'null' '{}'; do
    check POST /amounts 400 "$body" ''
done
check POST /values 200 '{"value":7,"free":{},"node":{"id":1,"next":null},"nest":[[[]]]}' '"next":null'
check POST /values 400 '{"value":7,"free":{},"nest":[[1]]}' ''
check POST /values 200 '{"value":7,"free":{},"intersection":{"label":"ok","n":2}}' '"label":"ok"'
for bad in '{"n":1.5}' '{"label":"no"}' '{"label":"maybe"}'; do
    check POST /values 400 '{"value":7,"free":{},"intersection":'"$bad"'}' ''
done
check GET '/pdf?type=raw' 200 '' '"/pdf?type=raw /pdf"'
upload() {
    printf 'POST /pdf HTTP/1.1\r\nHost: localhost\r\nAuthorization: Bearer local-test\r\nContent-Type: application/octet-stream\r\nContent-Length: %s\r\n\r\n%b' "$1" "$2" |
        "$binary" --request >response 2>events
}
upload 4 '\000\377\200A'
grep -aq '^HTTP/1.1 200 ' response
grep -aiq '^Content-Type: application/pdf' response
printf '\000\377\200A' >expected
tail -c 4 response | cmp - expected
upload 0 ''
grep -q '^HTTP/1.1 400 ' response
grep -iq '^Content-Type: application/scim+json' response
grep -Fq '"empty"' response
unset RWF_AUTH_bearerAuth RWF_AUTH_basicAuth
check GET /filters 401 '' ''
check GET /filters 401 '' '' 'Basic ZGVtbzpwYXNzd29yZA=='
printf 'POST /amounts HTTP/1.1\r\nHost: localhost\r\nContent-Length: 1048577\r\n\r\n' | "$binary" --request >response 2>events
grep -q '^HTTP/1.1 413' response
echo 'PASS recursive invoices, binary media, compositions, free objects, decimal bodies, bracket URLs, HTTP credentials and size limits'
