# Journal-specific browser checks. Each run owns an isolated Chromium profile.
source "$tests/../tools/chromium.sh"
[[ $base =~ ^http://127[.]0[.]0[.]1:[0-9]+$ ]] || { echo 'Expected local Journal URL' >&2; exit 1; }
chrome_start
cdp Page.enable
cdp Runtime.enable
cdp Network.enable
viewport() {
    locale=$1 width=$2
    cdp Network.clearBrowserCookies
    cdp Network.clearBrowserCache
    cdp Emulation.setDeviceMetricsOverride "{\"width\":$width,\"height\":844,\"deviceScaleFactor\":1,\"mobile\":false}"
    cdp Emulation.setLocaleOverride "{\"locale\":\"$locale\"}"
    cdp Network.setExtraHTTPHeaders "{\"headers\":{\"Accept-Language\":\"$locale\"}}"
}
wait_for() {
    local until=$((SECONDS+20))
    while (( SECONDS < until )); do
        evaluate "Boolean($1)"
        if jq -e '.result.result.value==true' "$tmp/response" >/dev/null; then return; fi
        sleep 0.1
    done
    echo "Browser timed out waiting for $1" >&2
    return 1
}
visit() {
    local url=$base$1
    : >"$tmp/events"
    cdp Page.navigate "$(jq -nc --arg url "$url" '{$url}')"
    wait_for "location.href === '$url' && document.readyState==='complete' && window.htmx && customElements.get('ui-button')"
    jq -es --arg url "$url" --argjson code "${2:-200}" '
        any(.[]; .method=="Network.responseReceived" and .params.type=="Document" and .params.response.url==$url and .params.response.status==$code)
    ' "$tmp/events" >/dev/null || { echo "Unexpected status $url" >&2; exit 1; }
    wait_for "document.documentElement.lang==='$locale'"
}
check_events() {
    jq -es '[.[] | select(.method=="Runtime.exceptionThrown" or .method=="Network.webSocketFrameError" or
          (.method=="Network.responseReceived" and (.params.response.url | contains("/static/")) and .params.response.status>=400))]
          | if length>0 then error(.[0].method) else true end' "$tmp/events" >/dev/null
}
