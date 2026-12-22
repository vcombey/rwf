// Loopback fixture for the browser protocol in ADR 0004. Mirror the three
// response shapes checked against the compiled application in contracts.sh.
import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';

const assets = new Map(['journal.mjs', 'marked.mjs', 'purify.mjs', 'navigation.mjs', 'htmx.min.js', 'morphdom.mjs', 'rwf-layout.mjs', 'rwf-loading.mjs', 'rwf-htmx.mjs']
  .map(name => ['/static/' + name, readFileSync('static/' + name)]));
const pending = new Map();
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const path = url.pathname;
  if (assets.has(path)) return res.writeHead(200, {'Content-Type': 'text/javascript'}).end(assets.get(path));
  if (path === '/session') return res.writeHead(200, {'Set-Cookie':'signed=yes', 'HX-Redirect':'/Ada/home'}).end();
  if (path === '/release') {
    for (const send of pending.values()) send();
    pending.clear();
    return res.end();
  }
  if (path === '/pending') return res.end(String(pending.size));
  const match = /^\/(Ada|%41da|Bob)\/(home|posts|slow|missing)$/.exec(path);
  if (!match) return res.writeHead(404).end();
  const [, name, tab] = match;
  const title = decodeURIComponent(name) + ' ' + tab;
  const h = req.headers;
  const journal = url.searchParams.has('journal');
  const from = new URL(h['hx-current-url'] || '/', 'http://localhost').pathname.split('/')[1];
  const hx = h['hx-request'] === 'true' && !h['hx-history-restore-request'];
  const navigation = hx && h['hx-boosted'] && !h['hx-target'];
  const depth = navigation ? (decodeURIComponent(from) === decodeURIComponent(name) ? 2 : 1) : 0;
  const head = `<head><title>${title}</title></head>`;
  let body = `<h1>${title}</h1>`;
  if (!hx || navigation) {
    body = `<h1 data-rwf-page="">${title}</h1>`;
    if (depth < 2) body = `<section data-rwf-layout="/[name]|/${name}"><h2>${decodeURIComponent(name)}</h2>
      <input id="draft"><div data-rwf-outlet="2" data-rwf-key="/[name]|/${name}">${body}</div></section>`;
    if (depth) {
      res.setHeader('HX-Retarget', `[data-rwf-outlet="${depth}"]`);
      body = head + body;
    } else {
      body = `<!doctype html><html lang="en" data-rwf-root="routes" hx-boost="true">
        <head><title>${title}</title>
        <meta name="htmx-config" content='{"historyRestoreAsHxRequest":false,"allowScriptTags":false,"defaultSettleDelay":0}'>
        <script defer src="/static/htmx.min.js"></script><script type="module" src="/static/rwf-htmx.mjs"></script>
        <script type="module" src="/static/${journal ? 'journal' : 'navigation'}.mjs"></script></head>
        <body id="app"><nav ${journal ? 'hx-sync="body:replace"' : ''}>${h.cookie ? 'signed' : 'guest'}<input id="root"></nav>
        <a href="/Ada/slow" data-rwf-loading="slow">Slow</a>
        <template data-rwf-view="slow" lang="en"><p role="status">Loading</p></template>
        <main data-rwf-outlet="1" data-rwf-key="|">${body}</main><aside id="preview"></aside></body></html>`;
    }
  }
  const send = () => res.writeHead(tab === 'missing' ? 404 : 200, {'Content-Type':'text/html','Cache-Control':'no-store'}).end(body);
  if (tab === 'slow') pending.set(res, send);
  else send();
});
server.listen(0, '127.0.0.1', () => console.log('http://127.0.0.1:' + server.address().port));
