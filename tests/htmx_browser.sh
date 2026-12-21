#!/usr/bin/env bash
# Real HTMX and RWF client hooks, with deterministic HTTP responses on loopback.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd -P)
tmp=$(mktemp -d "$root/.htmx-browser-XXXXXXXX")
source "$root/tools/chromium.sh"
cleanup() {
    chrome_stop
    if [[ -n ${server:-} ]]; then kill "$server" 2>/dev/null || :; wait "$server" || :; fi
    rm -r "$tmp"
}
trap cleanup EXIT
lock=$root/tools/archives.json
cache=$tmp
extract_dir=$tmp
source "$root/tools/archives.sh"
unpack htmx.org package/dist/htmx.min.js
unpack morphdom package/dist/morphdom-esm.js
cp "$tmp/package/dist/htmx.min.js" "$tmp/"
cp "$tmp/package/dist/morphdom-esm.js" "$tmp/morphdom.mjs"
cp "$root/browser/"{rwf-htmx,rwf-layout,rwf-loading}.mjs "$tmp/"
cd "$tmp"
node --input-type=module >port <<'JS' &
import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
const server = createServer((req,res) => {
  const send = (status,type,body) => {
    res.writeHead(status, {'Content-Type':type, 'Cache-Control':'no-store'});
    res.end(body);
  };
  if (req.url === '/') return send(200,'text/html',`
    <script defer src="/htmx.min.js"></script><script type="module" src="/rwf-htmx.mjs"></script>
    <div id="target">initial</div>
    <button id="good" hx-get="/html" hx-select="#part" hx-target="#target"></button>
    <button id="missing" hx-get="/html" hx-select="#absent" hx-target="#target"></button>
    <button id="gone" hx-get="/html" hx-target="#absent"></button>
    <button id="api" hx-get="/json" hx-target="#target"></button>
    <button id="empty" hx-delete="/empty" hx-target="#target" hx-swap="none"></button>`);
  if (['/htmx.min.js','/rwf-htmx.mjs','/rwf-layout.mjs','/rwf-loading.mjs','/morphdom.mjs'].includes(req.url))
    return send(200,'text/javascript',readFileSync('.'+req.url));
  if (req.headers['hx-request'] !== 'true') return send(400,'text/plain','missing HX-Request');
  if (req.url === '/html') return send(200,'text/html','<p>other</p><b id="part">yes</b>');
  if (req.url === '/json') return send(200,'application/json','{"value":"<i>data</i>"}');
  if (req.url === '/empty' && req.method === 'DELETE') return send(204,'text/plain','');
  send(404,'text/plain','');
});
server.listen(0,'127.0.0.1',() => console.log(server.address().port));
JS
server=$!
for i in {1..100}; do [[ -s port ]] && break; sleep .05; done
[[ -s port ]]
chrome_start
cdp Page.navigate "$(jq -cn --arg url "http://127.0.0.1:$(cat port)/" '{url:$url}')"
for i in {1..100}; do
    evaluate 'document.readyState === "complete" && !!window.htmx && !!document.querySelector("#good")'
    if jq -e '.result.result.value' "$tmp/response" >/dev/null; then break; fi
    sleep .05
done
evaluate "$(cat <<'JS'
(async () => {
  const target = document.querySelector('#target');
  const results = [];
  let sent = 0;
  document.addEventListener('htmx:beforeRequest', () => sent++);
  for (const id of ['good','missing','gone','api','empty']) {
    target.textContent = 'initial';
    const button = document.getElementById(id);
    const before = sent;
    const event = id === 'gone' ? 'htmx:targetError' : 'htmx:afterRequest';
    const status = await new Promise((resolve,reject) => {
      const timer = setTimeout(() => reject(Error('timeout '+id)), 3000);
      button.addEventListener(event, e => {
        clearTimeout(timer);
        resolve(e.detail.xhr?.status ?? 0);
      }, {once:true});
      button.click();
    });
    // Inspect the parsed DOM independently of HTMX's transient CSS classes.
    results.push([id,sent-before,status,target.textContent,
      Array.from(target.children, child => [child.localName, child.id])]);
  }
  return results;
})()
JS
)"
jq '.result.result.value' "$tmp/response"
jq -e '.result.result.value == [
  ["good",1,200,"yes",[["b","part"]]],
  ["missing",1,200,"",[]],
  ["gone",0,0,"initial",[]],
  ["api",1,200,"{\"value\":\"data\"}",[["i",""]]],
  ["empty",1,204,"initial",[]]
]' "$tmp/response" >/dev/null
