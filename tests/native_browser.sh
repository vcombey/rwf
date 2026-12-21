#!/usr/bin/env bash
# Run only against a verified server on a disposable database.
set -euo pipefail
tests=$(cd "$(dirname "$0")" && pwd -P)
tmp=$(mktemp -d "${TMPDIR:-/tmp}/rwf-browser-XXXXXXXX")
base=$1
trap 'chrome_stop; rm -r "$tmp"' EXIT
source "$tests/browser.sh"
name=test_$(openssl rand -hex 5)
client() {
    local status
    status=$(curl --noproxy '*' --max-time 25 -sS -c "$tmp/cookies" -b "$tmp/cookies" \
        -o "$tmp/body" -w '%{http_code}' "$base$2" "${@:3}")
    [[ $status == "$1" ]] || { echo "Unexpected HTTP status $status for $2" >&2; exit 1; }
}
token() {
    client 200 "$1"
    csrf=$(sed -n 's/.*name="rwf-csrf" content="\([^"]*\)".*/\1/p' "$tmp/body")
    [[ -n $csrf ]]
}
token /register
client 303 /register --data-urlencode "_csrf=$csrf" -d "username=$name&email=$name@example.test&password=$(openssl rand -hex 16)"
token /editor
post() {
    client "$1" "$2" -H "X-CSRF-Token: $csrf" -H "Accept: $3" --data-urlencode "title=$4" \
        -d 'description=description&body=a+**draft**&tags=alpha,beta'
}
post 201 /articles application/json "First $name"
first=$(jq -er .slug "$tmp/body")
post 201 /articles application/json "Second $name"
second=$(jq -er .slug "$tmp/body")
heading() { wait_for "Array.from(document.querySelectorAll('h1,h2,h3')).some(el=>el.innerText==='$1')"; }
for size in 'en 1280' 'fr 390'; do
    viewport ${size% *} ${size#* }
    visit /login
    evaluate 'window.sharedNav=document.querySelector("body > nav"); sharedNav.dataset.local="kept"; sharedNav.querySelector("a[href=\"/register\"]").click()'
    wait_for 'location.pathname==="/register" && document.querySelector("main form") && document.title===document.querySelector("main h1").textContent'
    evaluate 'window.registration=document.querySelector("main h1"); window.oldForm=document.querySelector("main form"); sharedNav.querySelector("a[href=\"/register\"]").click()'
    wait_for 'oldForm!==document.querySelector("main form") && registration.isConnected && registration.textContent===document.title'
    evaluate 'sharedNav.querySelector("a[href=\"/login\"]").click()'
    wait_for 'location.pathname==="/login" && !registration.isConnected && sharedNav.isConnected'
    evaluate 'history.back()'
    wait_for 'location.pathname==="/register" && document.querySelector("main form")?.getAttribute("action")==="/register" && sharedNav.isConnected && sharedNav.dataset.local==="kept"'
    check_events
    echo "PASS shared navigation, nested layout title and history $size"
    visit "/article/$first"
    for ((i=0; i<100; i++)); do
        if jq -es 'any(.[]; .method=="Network.webSocketFrameSent" and (.params.response.payloadData|startswith("+")))' "$tmp/events" >/dev/null; then break; fi
        sleep 0.1
        evaluate 'document.readyState'
    done
    ((i<100)) || { echo 'Missing subscription' >&2; exit 1; }
    post 303 "/editor/$second" text/html "Unrelated $width"
    post 303 "/editor/$first" text/html "Live $width"
    heading "Live $width"
    jq -es --arg title "Live $width" '[.[] | select(.method=="Network.webSocketFrameReceived")] |
        length==1 and (.[0].params.response.payloadData | contains($title))' "$tmp/events" >/dev/null
    cdp Network.emulateNetworkConditions '{"offline":true,"latency":0,"downloadThroughput":0,"uploadThroughput":0}'
    sleep 0.5
    post 303 "/editor/$first" text/html "Offline $width"
    cdp Network.emulateNetworkConditions '{"offline":false,"latency":0,"downloadThroughput":-1,"uploadThroughput":-1}'
    heading "Offline $width"
    evaluate "document.querySelector('a[href=\"/profile/$name\"]').click()"
    wait_for "location.pathname === '/profile/$name'"
    evaluate 'history.back()'
    wait_for "location.pathname === '/article/$first'"
    heading "Offline $width"
    check_events
    echo "PASS Chromium article refresh, reconnect and history $size"
done
for slug in "$first" "$second"; do
    client 204 "/article/$slug" -X DELETE -H "X-CSRF-Token: $csrf" -H 'Accept: application/json'
done
