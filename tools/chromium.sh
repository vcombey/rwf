# Source from a Bash script with a private temporary directory in $tmp.
# A dedicated browser profile and two pipes. No debugger port or user profile.
chrome_start() {
    local bin=${CHROMIUM:-} candidate
    if [[ -z $bin ]]; then
        for candidate in chromium chromium-browser google-chrome chrome-headless-shell '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'; do
            if command -v "$candidate" >/dev/null; then bin=$candidate; break; fi
        done
    fi
    [[ -n $bin ]] || { echo 'Set CHROMIUM to a Chrome or Chromium executable' >&2; exit 1; }
    mkfifo "$tmp/input" "$tmp/output"
    "$bin" --headless --disable-background-networking --disable-sync --disable-extensions \
        --no-first-run --no-default-browser-check --disable-component-update \
        --user-data-dir="$tmp/profile" --remote-debugging-pipe "$@" \
        3<"$tmp/input" 4>"$tmp/output" >"$tmp/browser.log" 2>&1 &
    chrome_pid=$!
    exec 7>"$tmp/input" 8<"$tmp/output"
    seqno=0 session=
    cdp Target.createTarget '{"url":"about:blank"}'
    cdp Target.attachToTarget "$(jq -c '.result+{flatten:true}' "$tmp/response")"
    session=$(jq -er .result.sessionId "$tmp/response")
}
chrome_stop() {
    if [[ -n ${chrome_pid:-} ]]; then
        printf '{"id":999999,"method":"Browser.close"}\0' >&7 || :
        exec 7>&- 8<&-
        wait "$chrome_pid" || :
        chrome_pid=
    fi
}
cdp() {
    local message
    seqno=$((seqno+1))
    {
        printf '{"id":%d,"method":"%s",' "$seqno" "$1"
        if [[ -n $session ]]; then printf '"sessionId":"%s",' "$session"; fi
        printf '"params":'
        if [[ ${2:-} == - ]]; then cat; elif (( $# > 1 )); then printf '%s' "$2"; else printf '{}'; fi
        printf '}\0'
    } >&7
    while IFS= read -r -t 35 -d '' message <&8; do
        case $message in
            "{\"id\":$seqno,"*)
                printf '%s' "$message" >"$tmp/response"
                if ! jq -e 'has("result") and (.result.exceptionDetails == null)' "$tmp/response" >/dev/null; then
                    jq -r '.error.message // .result.exceptionDetails.exception.description // .result.exceptionDetails.text' "$tmp/response" >&2
                    return 1
                fi
                return ;;
            *'"method":"Network.webSocket'*|*'"method":"Network.responseReceived"'*|*'"redirectResponse":'*|*'"method":"Runtime.exceptionThrown"'*)
                printf '%s\n' "$message" >>"$tmp/events" ;;
        esac
    done
    tail -8 "$tmp/browser.log" >&2
    echo "Chromium did not answer $1" >&2
    return 1
}
evaluate() {
    jq -cn --arg expression "$1" '{$expression,awaitPromise:true,returnByValue:true}' >"$tmp/evaluate"
    cdp Runtime.evaluate - <"$tmp/evaluate"
}
