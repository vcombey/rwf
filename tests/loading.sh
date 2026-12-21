#!/usr/bin/env bash
# Run only against a verified Journal server and its disposable fixture database.
# The SQL lock is held by this script and rolled back even on a failed assertion.
set -euo pipefail
: "${PGDATABASE:?use a disposable Journal database}"
tests=$(cd "$(dirname "$0")" && pwd -P)
tmp=$(mktemp -d "${TMPDIR:-/tmp}/rwf-loading-XXXXXXXX")
base=$1
release() {
    if [[ -n ${locker:-} ]]; then
        exec 6>&-
        wait "$locker"
        locker=
    fi
}
trap 'release; chrome_stop; rm -r "$tmp"' EXIT
source "$tests/browser.sh"
capture() {
    [[ -n ${RWF_SCREENSHOTS:-} ]] || return 0
    cdp Page.captureScreenshot '{"format":"png"}'
    jq -jr .result.data "$tmp/response" | openssl base64 -d -A > "$RWF_SCREENSHOTS/$locale-$width-$1.png"
}
mkfifo "$tmp/sql"
block() {
    : > "$tmp/lock"
    psql -XqAt -v ON_ERROR_STOP=1 <"$tmp/sql" >"$tmp/lock" &
    locker=$!
    exec 6>"$tmp/sql"
    printf "%s\n" "BEGIN; SET LOCAL lock_timeout='8s'; SET LOCAL idle_in_transaction_session_timeout='45s';" \
      "LOCK TABLE $1 IN ACCESS EXCLUSIVE MODE; SELECT 'ready';" >&6
    for ((i=0;i<200;i++)); do
        if grep -q ready "$tmp/lock"; then return; fi
        sleep .05
    done
    echo 'Could not acquire the test lock' >&2
    exit 1
}
article=/article/the-evening-balcony
loaded="document.title==='The evening balcony' && document.querySelector('h1')?.innerText===document.title &&
  document.querySelector('meta[name=description]') && !document.querySelector('.journal-loading') &&
  document.querySelector('meta[name=rwf-auto-refresh]') && document.querySelector('[data-markdown] p')"
for size in 'fr 390' 'en 1280'; do
    viewport ${size% *} ${size#* }
    message='Loading article…'
    if [[ $locale == fr ]]; then message='Chargement de l’article…'; fi
    pending="document.querySelector('.journal-loading p')?.innerText==='$message' &&
      document.querySelector('.journal-loading').getBoundingClientRect().height>0 &&
      document.documentElement.scrollWidth<=innerWidth"
    visit /
    wait_for "document.querySelectorAll('template[data-rwf-view]').length===2 &&
      document.querySelectorAll('a[href^=\"/article/\"][data-rwf-loading]').length>=10"
    evaluate "window.nav=document.querySelector('body>nav'); window.first=document.querySelector('a[href=\"$article\"]');
      window.started=0; window.shown=0;
      document.addEventListener('htmx:beforeSend',()=>{started=performance.now()},{once:true});
      new MutationObserver(()=>{if (!shown && document.querySelector('.journal-loading')) shown=performance.now()})
        .observe(document.body,{subtree:true,childList:true}); true"
    block article_comments
    evaluate 'first.click()'
    wait_for "$pending && nav.isConnected && !first.getClientRects().length && started>0 && shown-started>=149"
    capture navigation
    release
    wait_for "$loaded && location.pathname==='$article' && nav===document.querySelector('body>nav')"
    capture article
    evaluate 'history.back()'
    wait_for "location.pathname==='/' && document.querySelector('a[href=\"$article\"]') && !document.querySelector('.journal-loading')"

    # Pagination issues a targeted GET, even with a typed link to a page.
    block articles
    evaluate "document.querySelector('a[hx-target=\"#article-feed\"]').click()"
    sleep .3
    evaluate "!document.querySelector('.journal-loading') && !!document.querySelector('a[href=\"$article\"]')"
    jq -e '.result.result.value==true' "$tmp/response" >/dev/null
    release
    wait_for "location.search==='?page=1' && document.querySelectorAll('template[data-rwf-view]').length===2 &&
      document.querySelector('a[href=\"/article/the-shortest-map\"]')"

    # The second navigation must win while the first query is still blocked.
    block article_comments
    evaluate "document.querySelector('a[href=\"/article/the-shortest-map\"]').click()"
    wait_for "$pending"
    evaluate "document.querySelector('nav a[href=\"/login\"]').click()"
    wait_for "location.pathname==='/login' && document.querySelector('form')"
    release
    wait_for "!document.querySelector('.journal-loading')"
    check_events

    # Page.navigate returns on the response headers. Observe the skeleton
    # before allowing the SELECT to finish, including on a full reload.
    for command in Page.navigate Page.reload; do
        block article_comments
        if [[ $command == Page.navigate ]]; then cdp Page.navigate "{\"url\":\"$base$article\"}"
        else cdp Page.reload; fi
        wait_for "$pending && document.readyState==='loading'"
        capture "$command"
        release
        wait_for "$loaded && document.readyState==='complete' && window.htmx"
        wait_for "document.querySelector('meta[name=rwf-csrf]') && document.documentElement.lang==='$locale'"
        check_events
    done
    echo "PASS Journal direct, reload, HTMX, history and cancellation $size"
done

# A boosted visit can still return an actual 404. Keep the slow destination
# URL in history and replace the loading view with the error document.
visit /
block articles
evaluate "const missing=document.querySelector('a[href=\"$article\"]').cloneNode(true);
  missing.href='/article/no-such-article'; document.querySelector('main').append(missing);
  htmx.process(missing); missing.click()"
wait_for "$pending"
release
wait_for "location.pathname==='/article/no-such-article' && document.title.includes('Page not found') && !document.querySelector('.journal-loading')"
jq -es 'any(.[]; .method=="Network.responseReceived" and .params.type=="XHR" and
  (.params.response.url | endswith("/article/no-such-article")) and .params.response.status==404)' "$tmp/events" >/dev/null
check_events
echo 'PASS boosted not-found response with HTTP 404'

block articles
cdp Page.navigate "{\"url\":\"$base/article/no-such-article\"}"
wait_for "$pending"
release
wait_for "document.title.includes('Page not found') && document.querySelector('meta[name=robots]')?.content==='noindex'"
evaluate "document.querySelector('nav a[href=\"/\"]').click()"
wait_for "location.pathname==='/' && !document.querySelector('meta[name=robots]')"
check_events
echo 'PASS late not-found response and recovery'
