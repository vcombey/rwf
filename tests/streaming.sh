#!/usr/bin/env bash
set -euo pipefail
tests=$(cd "$(dirname "$0")" && pwd -P)
if [[ $1 == --verify ]]; then
    inputs=$2
    cd "${RATTLE_ROOT:?Set RATTLE_ROOT to a prepared Rattle workspace}"
    tmp=$(mktemp -d "$PWD/rwf_streaming_XXXXXXXX")
    trap 'rm -r "$tmp"' EXIT
    cp -R "$inputs/gen" "$inputs/streaming" "$tmp/"
    pkg=${tmp##*/}
    bazel build "//$pkg/gen:app" --jobs=3
    generator=$PWD/bazel-bin/$pkg/gen/app
    (cd "$tmp/streaming" && "$generator")
    bazel build "//$pkg/streaming:app" --jobs=3
    python3 "$tests/streaming.py" "$PWD/bazel-bin/$pkg/streaming/app"
    exit
fi
cd "$2"
if [[ $1 == --prepare ]]; then
    jq '.paths["/events"].get={operationId:"events",responses:{"200":{
        description:"Events","x-rwf-stream":true,
        headers:{"Cache-Control":{required:true,schema:{type:"string"}}},
        content:{"text/event-stream":{}}
    }}} | .paths["/relay"].get={operationId:"relay",responses:{"200":{
        description:"Relay","x-rwf-stream":true,content:{"application/octet-stream":{}}
    }}}' openapi.input.json >contract
    mv contract openapi.input.json
    jq --rawfile route "$tests/streaming.rt" --rawfile relay "$tests/relay.rt" '.["routes/events/get.rt"]=$route | .["routes/relay/get.rt"]=$relay' source.json >sources
    mv sources source.json
    exit
fi
[[ $1 == --run ]]
generator=$3
reject() {
    if { "$generator"; } >diagnostic 2>&1 || ! grep -Fq "$1" diagnostic; then cat diagnostic; exit 1; fi
}
cp openapi.input.json contract
sed 's/text\/event-stream/text\/bad media/' contract >openapi.input.json
reject "concrete media type"
sed '/"events"/,$s/"200": *{$/"204": {/' contract >openapi.input.json
reject "concrete success status"
mv contract openapi.input.json
cp source.json sources
sed 's/let body =/auto_refresh (); let body =/' sources >source.json
reject "Auto Refresh needs a complete response"
mv sources source.json
"$3"
bash "$tests/compile.sh" streams
printf 'GET /events HTTP/1.1\r\nHost: localhost\r\n\r\n' | ./streams --request | grep '^HTTP/1.1 406'
cp "$tests/http_client.rt" check_client.rt
bash "$tests/compile.sh" check_client check_client.rt
./check_client
