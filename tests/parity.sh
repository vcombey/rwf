#!/usr/bin/env bash
# Compare offline captures or record one local server with the public Journal fixtures.
set -euo pipefail
tests=$(cd "$(dirname "$0")" && pwd -P)
dir=$1
if (( $# == 1 )); then
    diff_report=$(mktemp "${TMPDIR:-/tmp}/rwf-diff-XXXXXXXX")
    trap 'rm "$diff_report"' EXIT
    jq -n -r --slurpfile a "$dir/reference/pages.json" --slurpfile b "$dir/candidate/pages.json" '
      if ($a[0]|keys) != ($b[0]|keys) or ($a[0]|length)!=64 then error("Expected the same 64 pages")
      else $a[0] | keys[] as $id | select(.[$id]!=$b[0][$id]) | $id end' >"$diff_report"
    jq -r 'keys[]' "$dir/reference/pages.json" | while IFS= read -r key; do
        if ! cmp -s "$dir/reference/$key.png" "$dir/candidate/$key.png"; then echo "$key.png" >>"$diff_report"; fi
    done
    if [[ -s $diff_report ]]; then cat "$diff_report"; exit 1; fi
    echo 'PASS 64 pairs compared, 0 different'
    exit
fi
[[ $2 == candidate || $2 == reference ]]
dir=$dir/$2
base=$3
mkdir -p "$dir"
tmp=$(mktemp -d "${TMPDIR:-/tmp}/rwf-parity-XXXXXXXX")
trap 'chrome_stop; rm -r "$tmp"' EXIT
source "$tests/browser.sh"
cdp Emulation.setEmulatedMedia '{"features":[{"name":"prefers-color-scheme","value":"light"}]}'
login() {
    # Public demo credentials from examples/journal/README.md.
    visit /login
    evaluate "(async () => {
      const form = new URLSearchParams({email:'camille@example.test',password:'journal-demo',
        _csrf: document.querySelector('input[name=_csrf]').value})
      await fetch('/login',{method:'POST',body:form,headers:{Accept:'text/html'}})
    })()"
    jq -es 'any(.[]; .method=="Network.requestWillBeSent" and .params.redirectResponse.status==303)' "$tmp/events" >/dev/null
}
capture() {
    local key=$locale-$width-$1
    visit "$2" "${3:-200}"
    wait_for "(!document.querySelector('[data-markdown]') || document.querySelector('[data-markdown]:not(.whitespace-pre-wrap)')) &&
        (!document.querySelector('[id^=comment-slot-]') || document.querySelector('#comment-form')) &&
        Array.from(document.querySelectorAll('ui-textarea,ui-input,ui-password-input,ui-field')).every(el=>customElements.get(el.localName))
        && !document.querySelector('.htmx-swapping,.htmx-settling')"
    evaluate "(async () => {
        await document.fonts.ready
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
        return {
            title: document.title, language: document.documentElement.lang,
            text: document.body.innerText.trim().replace(/\\s+/g,' '),
            links: Array.from(document.querySelectorAll('a'), e=>e.getAttribute('href')),
            controls: Array.from(document.querySelectorAll('button,input:not([type=hidden]),textarea'),
                e => [e.id,e.type,e.name,e.required,e.getAttribute('aria-label')]),
            overflow: document.documentElement.scrollWidth > window.innerWidth
        }
    })()"
    jq -ce --arg key "$key" '.result.result.value | if .overflow then error($key) else {($key): .} end' "$tmp/response" >>"$tmp/pages"
    cdp Page.captureScreenshot '{"format":"png","captureBeyondViewport":true}'
    jq -erj .result.data "$tmp/response" | openssl base64 -d -A >"$dir/$key.png"
    [[ -s $dir/$key.png ]]
    check_events
    if [[ $1 == home ]]; then
        evaluate "Array.from(document.querySelectorAll('a')).find(a=>a.innerText.trim()==='Next').focus()"
        cdp Input.dispatchKeyEvent '{"type":"keyDown","key":"Enter","code":"Enter","windowsVirtualKeyCode":13,"text":"\r"}'
        cdp Input.dispatchKeyEvent '{"type":"keyUp","key":"Enter","code":"Enter","windowsVirtualKeyCode":13}'
        wait_for "location.search==='?page=1' && document.querySelectorAll('#article-feed').length===1 &&
            document.querySelectorAll('aside').length===1 && Array.from(document.links).some(a=>a.innerText.trim()==='Previous')"
        check_events
    fi
}
for size in 'fr 390' 'en 1280' 'en 390' 'fr 1280'; do
    viewport ${size% *} ${size#* }
    capture home /
    capture page2 '/?page=1'
    capture login /login
    capture register /register
    capture profile /profile/camille
    capture favorites /profile/camille/favorites
    capture article /article/the-shortest-map
    capture empty '/?tag=not-in-fixtures'
    capture missing /missing 404
    login
    capture following '/?feed=following'
    capture settings /settings
    capture editor /editor
    capture edit /editor/the-shortest-map
    capture own /article/the-shortest-map
    capture other /profile/ines
    capture comments /article/the-shortest-map/comments
    echo "Captured $size"
done
jq -s add "$tmp/pages" >"$dir/pages.json"
