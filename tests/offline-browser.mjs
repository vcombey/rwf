// Run against a verified Journal server with a disposable database.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

import {createServer,connect} from 'node:net';
import {once} from 'node:events';

const server = new URL(process.argv[2]);
assert.equal(server.hostname,'127.0.0.1');
// Chromium's offline emulation leaves SharedWorker fetch online. Disconnect
// a loopback proxy to exercise a real partition in every execution context.
let offline = false;
let traceCreate = false;
const createResponses = [];
const sockets = new Set();
const proxy = createServer(socket => {
  if (offline) return socket.destroy();
  const upstream = connect(Number(server.port),server.hostname);
  sockets.add(socket);
  socket.on('error',() => socket.destroy());
  upstream.on('error',() => socket.destroy());
  socket.on('close',() => { sockets.delete(socket); upstream.destroy(); });
  socket.on('data', chunk => {
    if (!traceCreate || !chunk.toString('latin1').startsWith('POST /articles HTTP/')) return;
    // Lose the response only after the actual HTTP action has committed.
    const drop = !createResponses.length;
    if (drop) upstream.unpipe(socket);
    let response = '';
    function record(data) {
      response += data.toString('latin1');
      if (!response.includes('\r\n\r\n')) return;
      upstream.off('data',record);
      createResponses.push(response.match(/\r\nhx-location: *([^\r\n]+)/i)?.[1]);
      if (drop) socket.destroy();
    }
    upstream.on('data',record);
    if (drop) upstream.resume();
  });
  socket.pipe(upstream).pipe(socket);
});
proxy.listen(0,'127.0.0.1');
await once(proxy,'listening');
const baseURL = 'http://127.0.0.1:'+proxy.address().port;
assert.match(baseURL,/^http:\/\/127\.0\.0\.1:\d+$/);
const browser = await chromium.launch();
const context = await browser.newContext({baseURL});
// Capture the same JSONL an agent sees, including across reloads. Worker
// events have the same event_id in every tab listening to that worker.
const tracing=process.env.RWF_TRACE==='1';
const entries=new Map();
const report=tracing?console.error:console.log;
context.on('console',message=>{
  if (!message.text().startsWith('{"event_name":"rwf.')) return;
  const entry=JSON.parse(message.text());
  if (entries.has(entry.event_id)) return;
  entries.set(entry.event_id,entry);
  if (tracing) process.stdout.write(message.text()+'\n');
});
if (process.env.RWF_NO_SHARED_WORKER) await context.addInitScript(() => { delete window.SharedWorker; });
const api = context.request;
const name = 'test_' + randomUUID().slice(0,8);
const title = 'Draft ' + name;
const form = {title,description:'Offline description',body:'Offline text',tags:'one,two'};
const path = '/_rwf/offline/viewer';

async function open(url) {
  const page = await context.newPage();
  page.setDefaultTimeout(45000);
  if (!tracing && process.env.DEBUG_OFFLINE) {
    page.on('response', r => { if (!r.url().includes('static')) console.log(r.status(),new URL(r.url()).pathname,r.fromServiceWorker()); });
    page.on('requestfailed', r => {if (!r.url().includes('static')) console.log('failed',new URL(r.url()).pathname);});
    page.on('console',m => { if (m.type()==='error') console.log(m.text().slice(0,120)); });
  }
  page.on('pageerror',error => console.error(error.message));
  page.on('console',message => {
    if (message.text().startsWith('offline:')) console.error(message.text());
  });
  await page.addInitScript(() => {
    document.addEventListener('rwf:offline-ready',() => {window.ready = true;});
    document.addEventListener('rwf:offline-unavailable',e => console.log('offline:',e.detail));
    document.addEventListener('rwf:outbox-conflict',() => {window.conflict = true;});
  });
  await page.goto(url);
  await page.waitForFunction(() => window.ready);
  return page;
}

try {
  // No later query or write should be needed to persist the initial snapshot.
  const guest = await open('/');
  if (tracing) {
    const badge=guest.getByRole('button',{name:'RWF DevTools',exact:true});
    await badge.click();
    const panel=guest.getByRole('region',{name:'RWF inspector'});
    await panel.getByRole('button',{name:'Events',exact:true}).click();
    await panel.getByRole('button',{name:'Sync',exact:true}).click();
    await panel.getByText('sync.apply',{exact:true}).first().click();
    await panel.getByRole('button',{name:'Follow sync'}).click();
    const reset=panel.getByRole('button',{name:'Show all events'});
    await reset.waitFor();
    const cycle=await panel.locator('details pre').evaluateAll(nodes=>nodes.map(node=>JSON.parse(node.textContent)));
    assert.ok(cycle.length>1 && cycle.every(e=>e.sync_id && e.sync_id===cycle[0].sync_id));
    await reset.click();
    const {state,events}=await guest.evaluate(()=>window.rwfDevtools.snapshot());
    assert.equal(state.replica,'Ready');
    assert.equal(state.worker,process.env.RWF_NO_SHARED_WORKER?'dedicated':'shared');
    assert.ok(events.some(e=>e.event_name==='rwf.sync.apply' && e.endpoint==='snapshot' && e.upserts>0));
    const [download]=await Promise.all([guest.waitForEvent('download'),panel.getByText('Export JSONL').click()]);
    const exported=await (await download.createReadStream()).toArray();
    assert.ok(Buffer.concat(exported).toString().trim().split('\n').map(line=>JSON.parse(line))
      .some(e=>e.event_name==='rwf.replica.ready'));
    await panel.getByText('Clear',{exact:true}).click();
    assert.equal(await guest.evaluate(()=>window.rwfDevtools.snapshot().events.length),0);
    await panel.getByRole('button',{name:'Close inspector'}).click();
    report('PASS inspector controls, state, filtering and JSONL export');
  }
  const firstArticle = await guest.locator('a[href^="/article/"]').first().getAttribute('href');
  await guest.close();
  offline = true;
  for (const socket of sockets) socket.destroy();
  await context.setOffline(true);
  const reopened = await context.newPage();
  assert.ok((await reopened.goto('/')).fromServiceWorker());
  const articleLink = reopened.locator('a[href="'+firstArticle+'"]').first();
  await articleLink.waitFor({timeout:15000});
  report('PASS guest snapshot survives closing the last tab immediately after initial sync');
  await articleLink.click();
  await reopened.waitForURL('**'+firstArticle);
  await reopened.locator('a[href="/login"]').first().click();
  const unavailable = reopened.getByText('Not available offline.',{exact:true});
  await unavailable.waitFor();
  assert.equal(new URL(reopened.url()).pathname,firstArticle);
  await reopened.goBack();
  await articleLink.waitFor();
  await reopened.goto('/login');
  await unavailable.waitFor();
  // A network change can race the navigation and cancel the Home request.
  await reopened.evaluate(()=>addEventListener('beforeunload',()=>{
    window.dispatchEvent(new Event('online'));
  },{once:true}));
  await reopened.getByRole('link',{name:'Home'}).click();
  await articleLink.waitFor();
  await reopened.goto('/login');
  await unavailable.waitFor();
  offline = false;
  await context.setOffline(false);
  await reopened.locator('form[action="/login"]').waitFor();
  await reopened.close();
  report('PASS offline history, home and automatic retry on reconnect');

  const pageHtml = await (await api.get('/register')).text();
  const csrf = pageHtml.match(/name="rwf-csrf" content="([^"]+)"/)[1];
  const registration = await api.post('/register',{maxRedirects:0,
    form:{username:name,email:name+'@example.test',password:randomUUID(),_csrf:csrf}});
  assert.equal(registration.status(),303);
  const viewer = await (await api.get(path)).json();
  assert.ok(viewer.user);
  const headers = {'X-RWF-Viewer':viewer.user,'X-CSRF-Token':viewer.csrf,'HX-Request':'true',
    'Idempotency-Key':randomUUID()};
  const create = (fields,extra={}) => api.post('/articles',{form:fields,headers:{...headers,...extra}});
  const seed = {...form,title:'Seed '+name};
  const responses = await Promise.all([create(seed),create(seed)]);
  const location = responses[0].headers()['hx-location'];
  assert.match(location,/^\/article\//);
  assert.equal(responses[1].headers()['hx-location'],location);
  assert.equal((await create(form)).status(),409);
  assert.equal((await create(seed,{'X-CSRF-Token':'wrong'})).status(),403);
  assert.equal((await create(seed,{'X-RWF-Viewer':'other'})).status(),403);
  report('PASS concurrent retries, body binding, CSRF and identity');
  const syncHeaders = {'X-RWF-Sync':viewer.schema,'X-RWF-Viewer':viewer.user,'X-CSRF-Token':viewer.csrf};
  const follow = '/profile/camille/follow';
  assert.equal((await api.post(follow,{form:{},headers:syncHeaders})).status(),204);
  const snapshot = await (await api.post('/_rwf/sync/snapshot',{headers:syncHeaders,data:{}})).json();
  if (process.env.RWF_WINDOW_FIXTURES) {
    const articles = data => data.changes.filter(row => row.tbl==='articles');
    const pinned = 'test-window-60';
    assert.equal(articles(snapshot).length,50);
    assert.ok(!articles(snapshot).some(row => row.v[1]===pinned));
    const withPins = async slug => (await api.post('/_rwf/sync/snapshot',{
      headers:syncHeaders,data:{pins:{slug}}
    })).json();
    const expanded = await withPins([pinned]);
    assert.equal(articles(expanded).length,51);
    assert.ok(articles(expanded).some(row => row.v[1]===pinned));
    assert.equal(articles(await withPins([...Array(20).fill('missing'),pinned])).length,50);
    report('PASS 50 recent articles, on-demand expansion and server pin limit');
  }
  const follows = snapshot.changes.filter(row => row.tbl==='follows');
  assert.equal(follows.length,1);
  assert.equal(follows[0].v[0],viewer.user);
  assert.ok(snapshot.changes.filter(row => row.tbl==='users').every(row => row.v.length===4));
  const known = {};
  for (const {tbl,k,revision} of snapshot.changes) (known[tbl] ??= {})[k]=revision;
  assert.equal((await api.delete(follow,{headers:syncHeaders})).status(),204);
  const delta = await (await api.post('/_rwf/sync/delta',{headers:syncHeaders,
    data:{known,cursor:snapshot.cursor,epoch:snapshot.epoch}})).json();
  assert.ok(delta.changes.some(row => row.tbl==='follows' && row.k===follows[0].k && row.v===null));
  assert.ok(!delta.changes.some(row => row.tbl==='articles'));
  report('PASS projected snapshot and private subscription removal');
  const interrupted = await open('/editor');
  for (const [field,value] of Object.entries({...form,title:'Lost '+name}))
    await interrupted.locator('[name="'+field+'"]').fill(value);
  traceCreate = true;
  await interrupted.locator('form[action="/articles"]').evaluate(f => f.requestSubmit());
  await interrupted.waitForURL('**/article/lost-*');
  const committed = new URL(interrupted.url()).pathname;
  for (let i=0;i<80 && createResponses.length<2;i++) await new Promise(resolve => setTimeout(resolve,150));
  traceCreate = false;
  assert.deepEqual(createResponses,[committed,committed]);
  await interrupted.close();
  report('PASS dropped post-commit response and identical replay');
  const page = await open('/editor');
  const other = await open('/');
  offline = true;
  for (const socket of sockets) socket.destroy();
  await context.setOffline(true);
  for (const [field,value] of Object.entries(form)) await page.locator('[name="'+field+'"]').fill(value);
  await page.locator('form[action^="/editor/"],form[action="/articles"]').evaluate(f => f.requestSubmit());
  await page.waitForURL('**/article/draft-*');
  const article = new URL(page.url()).pathname;
  await other.getByText(title,{exact:true}).first().waitFor();
  // Follow the same article without a network connection. Its GET must
  // run only after the saved predicate accepts the edit, without navigation.
  await other.locator('a[href="'+article+'"]').first().click();
  await other.waitForURL('**'+article);
  await other.locator('#comment-form').waitFor();
  await page.locator('a[href^="/editor/"]').first().click();
  await page.waitForURL("**/editor/**");
  await page.locator('form[action^="/editor/"] [name="body"]').fill('Second offline version');
  await page.locator('form[action^="/editor/"],form[action="/articles"]').evaluate(f => f.requestSubmit());
  await page.waitForURL('**'+article);
  await page.getByText('Second offline version').first().waitFor();
  await other.getByText('Second offline version').first().waitFor();
  await page.locator('form[action$="/favorite"]').evaluate(f => f.requestSubmit());
  await page.locator('[aria-label="Remove favorite"]').click();
  await page.locator('form[action$="/favorite"]').waitFor();
  await page.locator('#comment-form [name="body"]').fill('Offline comment');
  await page.locator('#comment-form').evaluate(f => f.requestSubmit());
  await page.getByText('Offline comment',{exact:true}).first().waitFor();
  await other.getByText('Offline comment',{exact:true}).first().waitFor();
  assert.equal(new URL(other.url()).pathname,article);
  report('PASS offline favorite toggles and comments');
  await other.close();
  await page.reload();
  await page.waitForLoadState('domcontentloaded');
  await page.getByText('Second offline version').first().waitFor();
  report('PASS offline create, cross-tab refresh, edit and reload');
  await page.close();
  const cold = await context.newPage();
  cold.setDefaultTimeout(15000);
  await cold.goto(article);
  await cold.getByText('Second offline version').first().waitFor();
  await cold.locator('a[href^="/editor/"]').first().click();
  await cold.waitForURL('**/editor/**');
  report('PASS offline cold start and navigation');
  offline = false;
  await context.setOffline(false);
  let saved = false;
  for (let attempt=0;attempt<50 && !saved;attempt++) {
    await new Promise(resolve => setTimeout(resolve,300));
    const r = await api.get(article,{headers:{Accept:'application/json'}});
    saved = r.ok() && (await r.text()).includes('Second offline version') &&
      (await (await api.get(article)).text()).includes('Offline comment');
  }
  assert.ok(saved,'missing edit on server');
  const html = await (await api.get(article)).text();
  assert.ok(html.includes('Offline comment'));
  assert.ok(!html.includes('Remove favorite'));
  report('PASS FIFO replay with the same slug');
  const edit = article.replace('/article/','/editor/');
  const conflict = await open(edit);
  const concurrent = await api.post(edit,{form:{...form,body:'Server version'},headers:syncHeaders,maxRedirects:0});
  assert.equal(concurrent.status(),303);
  offline = true;
  for (const socket of sockets) socket.destroy();
  await context.setOffline(true);
  await conflict.locator('form [name="body"]').fill('Conflicting draft');
  await conflict.locator('form').evaluate(f => f.requestSubmit());
  await conflict.waitForURL('**'+article);
  offline = false;
  await context.setOffline(false);
  await conflict.waitForFunction(() => window.conflict);
  if (tracing) {
    await conflict.getByRole('button',{name:'RWF DevTools',exact:true}).click();
    const panel=conflict.getByRole('region',{name:'RWF inspector'});
    await panel.getByRole('button',{name:'Events',exact:true}).click();
    await panel.getByRole('button',{name:'Issues'}).click();
    await panel.getByText('outbox.conflict · 409',{exact:true}).click();
    await panel.getByRole('button',{name:'Follow action'}).click();
    await panel.getByRole('button',{name:'Show all events'}).waitFor();
    const action=await panel.locator('details pre').evaluateAll(nodes=>nodes.map(node=>JSON.parse(node.textContent)));
    assert.ok(action.every(e=>e.trace_id && e.trace_id===action[0].trace_id));
    assert.ok(action.some(e=>e.event_name==='rwf.outbox.queued'));
    assert.ok(action.some(e=>e.event_name==='rwf.outbox.conflict'));
    const diagnosis=await conflict.evaluate(async id=>{
      const api=window.rwfDevtools;
      const write=(await api.pendingWrites()).find(w=>w.trace_id===id);
      const summary=api.explainLastAction(id);
      return {outcome:summary.outcome,quarantined:write?.outcome,
        replay:summary.steps.some(s=>s.event_name==='rwf.outbox.response' && s.status===409)};
    },action[0].trace_id);
    assert.deepEqual(diagnosis,{outcome:'conflict',quarantined:'conflict',replay:true});
    await assert.rejects(conflict.evaluate(()=>window.rwfDevtools.resetReplica()),/Reset blocked/);
  }
  const authoritative = await api.get(article,{headers:{Accept:'application/json'}});
  assert.ok((await authoritative.text()).includes('Server version'));
  report('PASS stale edit quarantined');
  const account = await open('/settings');
  await account.locator('form[action="/logout"]').evaluate(f => f.requestSubmit());
  await account.waitForURL(baseURL+'/');
  await account.waitForFunction(() => !JSON.parse(localStorage.getItem('rwf-offline-viewer'))?.user);
  assert.equal((await (await api.get(path)).json()).user,'');
  report('PASS logout clears the active identity');
  if (tracing) {
    const events=[...entries.values()];
    const queued=events.filter(e=>e.event_name==='rwf.outbox.queued');
    assert.ok(queued.length>=7);
    for (const e of queued) {
      assert.ok(e.trace_id && e.outbox_id);
      const related=events.filter(x=>x.trace_id===e.trace_id);
      assert.ok(related.some(x=>x.event_name==='rwf.route.fallback'));
      assert.ok(related.some(x=>x.event_name==='rwf.route.response' && x.source==='local'));
      assert.ok(related.some(x=>x.event_name==='rwf.outbox.response' && x.request_id && x.outbox_id===e.outbox_id));
    }
    const conflict=events.find(e=>e.event_name==='rwf.outbox.conflict');
    assert.equal(conflict.status,409);
    assert.equal(conflict.failed,1);
    assert.ok(events.some(e=>e.event_name==='rwf.route.cold'));
    assert.ok(events.some(e=>e.event_name==='rwf.sync.apply' && e.reason==='after_replay' && e.sync_id));
    assert.ok(events.some(e=>e.event_name==='rwf.sync.response' && e.endpoint==='delta' && e.request_id));
    assert.ok(events.some(e=>e.event_name==='rwf.sync.retry' && e.retry_ms));
    assert.ok(events.some(e=>e.event_name==='rwf.route.response' && e.route==='/article/{slug}'));
    const json=JSON.stringify(events);
    for (const value of [name,csrf,viewer.user,headers['Idempotency-Key'],form.body,'Offline comment','Conflicting draft',article]) {
      assert.ok(!json.includes(value),'private value leaked into trace');
    }
    report('PASS correlated offline traces across tabs, retries, conflicts and reloads without private data');
  }
} finally {
  await browser.close();
  proxy.close();
}
