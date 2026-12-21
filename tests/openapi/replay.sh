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
amounts='[9007199254740991.999999999999,-5.500,1.0200e-5,0,-0]'
check POST /amounts 200 "$amounts" "$amounts"
for body in '[-5.50000000000000001]' '[9007199254740992]' '[9.1e15]' '["1.23"]' '[true]' 'null' '{}'; do
    check POST /amounts 400 "$body" ''
done
unset RWF_AUTH_bearerAuth RWF_AUTH_basicAuth
check GET /filters 401 '' ''
check GET /filters 401 '' '' 'Basic ZGVtbzpwYXNzd29yZA=='
printf 'POST /amounts HTTP/1.1\r\nHost: localhost\r\nContent-Length: 1048577\r\n\r\n' | "$binary" --request >response 2>events
grep -q '^HTTP/1.1 413' response
echo 'PASS compositions, free objects, decimal bodies, bracket URLs, HTTP credentials and size limits'
