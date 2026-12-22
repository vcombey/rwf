#!/usr/bin/env bash
# Exercise real HTMX in an isolated Chromium profile with controlled HTTP ordering.
set -euo pipefail
tests=$(cd "$(dirname "$0")" && pwd -P)
tmp=$(mktemp -d "${TMPDIR:-/tmp}/rwf-layouts-XXXXXXXX")
cleanup() {
    if [[ -n ${server:-} ]]; then kill "$server" || :; wait "$server" || :; fi
    if [[ -n ${chrome_pid:-} ]]; then chrome_stop; fi
    rm -r "$tmp"
}
trap cleanup EXIT
cd "$tmp"
"$tests/../rwf" new --out "$tmp/app"
grep -q 'hx-sync="body:replace"' app/routes/get.rt
grep -q '/static/navigation.mjs' app/routes/layout.rt
grep -q 'hx-sync="body:replace"' "$tests/../examples/journal/routes/layout.rt"
cp "$tests/../examples/journal/static/journal.mjs" app/static/
echo '{"paths":{"html":{"text/html":{}}}}' >openapi.json
RWF_ASSET_CACHE="$tmp/cache" bash "$tests/../tools/assets.sh" "$tmp/static" "$tmp/app"
node "$tests/layout-server.mjs" >url &
server=$!
for ((i=0;i<100;i++)); do
    if [[ -s url ]]; then break; fi
    kill -0 "$server"
    sleep .05
done
base=$(cat url)
source "$tests/browser.sh"
failures=0
expect() {
    evaluate "Boolean($1)"
    if ! jq -e '.result.result.value' "$tmp/response" >/dev/null; then
        echo "FAIL $1"
        evaluate '[location.pathname,document.title,document.querySelector("h2")?.textContent,document.querySelector("h1")?.textContent,document.querySelector("#draft")?.value]'
        jq -c '.result.result.value' "$tmp/response"
        failures=$((failures+1))
    fi
}
start() {
    cdp Page.navigate "{\"url\":\"$base/Ada/home${1:-}\"}"
    wait_for 'document.readyState==="complete" && window.htmx && document.title==="Ada home"'
    evaluate 'window.slowFinished=false;
      document.addEventListener("htmx:beforeSend",({detail})=>{
        if (detail.pathInfo.requestPath.endsWith("/slow")) detail.xhr.addEventListener("loadend",()=>window.slowFinished=true);
      });
      window.rootField=document.querySelector("#root"); rootField.value="root";
      window.draft=document.querySelector("#draft"); draft.value="local";
      window.click=(path, attrs={})=>{
        const link=document.createElement("a"); link.href=path;
        if (path.endsWith("/slow")) link.dataset.rwfLoading="slow";
        if (!attrs["hx-target"] && !document.querySelector("nav[hx-sync]")) link.setAttribute("hx-sync","body:replace");
        for (const [k,v] of Object.entries(attrs)) link.setAttribute(k,v);
        document.querySelector(attrs["hx-target"] ? "aside" : "nav").append(link); htmx.process(link); link.click();
      };
      window.matchesPage=(name,tab)=>location.pathname==="/"+name+"/"+tab &&
        document.title===decodeURIComponent(name)+" "+tab &&
        document.querySelector("h2")?.textContent===decodeURIComponent(name) &&
        document.querySelector("main h1")?.textContent===document.title &&
        document.querySelectorAll("main section").length===1; true'
}
wait_for_pending() {
    for ((i=0;i<100;i++)); do
        if [[ $(curl --noproxy '*' -fsS "$base/pending") == 1 ]]; then return; fi
        sleep .05
    done
    echo 'Slow request did not start' >&2
    exit 1
}
release() {
    evaluate 'fetch("/release").then(()=>true)'
    wait_for 'slowFinished'
}
start
evaluate 'click("/Bob/posts",{"hx-get":"/Bob/posts","hx-target":"#preview"})'
wait_for 'document.querySelector("#preview h1")'
expect 'matchesPage("Ada","home") && !document.querySelector("#preview section") && draft.isConnected'
evaluate 'document.querySelector("#preview").removeAttribute("id");
    click("/Ada/posts",{"hx-target":"aside","hx-push-url":"false"})'
wait_for 'document.querySelector("aside h1")?.textContent==="Ada posts"'
expect 'matchesPage("Ada","home") && draft.value==="local" && draft.isConnected'
evaluate 'click("/%41da/posts?tab=1#heading")'
wait_for 'location.pathname==="/%41da/posts"'
expect 'matchesPage("%41da","posts") && location.search==="?tab=1" && location.hash==="#heading" && draft.isConnected && draft.value==="local"'
evaluate 'history.back()'
wait_for 'location.pathname==="/Ada/home" && document.title==="Ada home"'
expect 'matchesPage("Ada","home") && draft.isConnected && draft.value==="local"'
evaluate 'document.body.setAttribute("hx-history","false"); click("/%41da/posts")'
wait_for 'location.pathname==="/%41da/posts" && document.title==="Ada posts"'
evaluate 'click("/Ada/home")'
wait_for 'location.pathname==="/Ada/home" && document.title==="Ada home"'
evaluate 'history.back()'
wait_for 'location.pathname==="/%41da/posts" && document.title==="Ada posts"'
expect 'matchesPage("%41da","posts") && draft.isConnected && draft.value==="local" && rootField.isConnected'
check_events

start
evaluate 'click("/Bob/home",{"hx-target":"#preview","hx-push-url":"true"})'
wait_for 'location.pathname==="/Bob/home" && document.querySelector("#preview h1")'
expect 'document.querySelector("h2").textContent==="Ada" && draft.isConnected && !document.querySelector("#preview section")'
evaluate 'click("/Bob/posts#heading")'
wait_for 'location.pathname==="/Bob/posts" && document.readyState==="complete" && document.title==="Bob posts"'
bob='location.hash==="#heading" && document.querySelector("h2").textContent==="Bob" &&
    document.querySelector("main h1").textContent===document.title && document.querySelector("#draft").value===""'
expect "$bob"
evaluate 'window.beforeReload=true'
cdp Page.reload
wait_for '!window.beforeReload && document.readyState==="complete" && document.title==="Bob posts"'
expect "$bob"
check_events

# The links in Journal inherit hx-sync from their navigation menu. An
# independent preview can finish while a navigation is still in flight.
start '?journal'
evaluate 'click("/Ada/slow")'
wait_for_pending
wait_for 'document.querySelector("main [role=status]") && !document.querySelector("main h1").getClientRects().length'
evaluate 'click("/Bob/home",{"hx-target":"#preview","hx-push-url":"false"})'
wait_for 'document.querySelector("#preview h1")'
expect '!slowFinished && matchesPage("Ada","home") && draft.isConnected'
evaluate 'click("/Bob/posts")'
wait_for 'location.pathname==="/Bob/posts"'
release
expect '!document.querySelector("[role=status]") && matchesPage("Bob","posts") && rootField.isConnected && !draft.isConnected && document.querySelector("#draft").value===""'
check_events

# A typed HTML error response can target the same outlet as a successful page.
start
evaluate 'click("/Ada/missing")'
wait_for 'matchesPage("Ada","missing") && draft.isConnected && rootField.isConnected'
check_events

# Back and forward use the browser history, outside the hx-sync group.
for app in "" "?journal"; do
    start "$app"
    evaluate 'click("/Bob/posts")'
    wait_for 'location.pathname==="/Bob/posts"'
    evaluate 'click("/Bob/slow")'
    wait_for_pending
    wait_for 'document.querySelector("main [role=status]")'
    evaluate 'history.back()'
    wait_for 'location.pathname==="/Ada/home" && document.title==="Ada home"'
    release
    expect 'matchesPage("Ada","home") && rootField.isConnected && rootField.value==="root"'
    check_events
    evaluate 'history.forward()'
    wait_for 'location.pathname==="/Bob/posts" && document.title==="Bob posts"'
    expect 'matchesPage("Bob","posts") && rootField.isConnected'
    check_events
done

start
evaluate 'htmx.ajax("POST","/session",{source:document.body}); true'
wait_for 'document.readyState==="complete" && document.querySelector("nav")?.textContent==="signed"'
expect 'location.pathname==="/Ada/home" && document.title==="Ada home" &&
    document.querySelector("main h1").textContent===document.title && document.querySelector("#root").value==="" && !window.rootField'
check_events
((failures == 0))
echo 'PASS shared layout navigation'
