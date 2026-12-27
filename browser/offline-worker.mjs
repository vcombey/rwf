import {PGlite} from './pg/index.js';
import {setup, apply, render} from './offline-sql.mjs';

const base = new URL('./',import.meta.url);
const ports = new Set();
let plan, wasm, viewer, state, db, pending = false, reset = false, stopped = false, locked = false;
let queue = Promise.resolve(), retry = 1000, timer;
// PGlite 0.6.4 skips filesystem sync inside a transaction, including COMMIT.
// The last tab can close as soon as we report a snapshot or mutation as ready.
async function commit(change) {
  await db.transaction(change);
  await db.syncToFs();
}
const emit = (event,detail) => {
  for (const port of ports) port.postMessage({event,detail});
};
function serial(task) {
  const result = queue.then(task);
  queue = result.catch(() => {});
  return result;
}
async function request(path, init) {
  const response = await fetch(new URL(path,base), {cache:'no-store',signal:AbortSignal.timeout(15000),...init});
  if (!response.ok) throw Error('Sync HTTP ' + response.status);
  return response.json();
}
function pin(path) {
  const pins = structuredClone(state?.pins || {});
  const segments = path.split('/');
  for (const route of plan.routes) {
    if (route.method !== 'GET') continue;
    const pattern = route.path.split('/');
    if (pattern.length !== segments.length || !pattern.every((s,i) => s.startsWith('{') || s===segments[i])) continue;
    pattern.forEach((s,i) => {
      const arg = s.slice(1,-1);
      if (!plan.pins.includes(arg)) return;
      const value = decodeURIComponent(segments[i]);
      pins[arg] = [...(pins[arg] || []).filter(v => v !== value),value].slice(-plan.pinLimit);
    });
  }
  return pins;
}
function headers() {
  return {'X-RWF-Viewer':viewer.user,'X-CSRF-Token':viewer.csrf};
}
async function purge(identity) {
  if (!db) db = new PGlite('idb://rwf-replica-' + (identity.user || 'anon'));
  stopped = true;
  clearTimeout(timer);
  if (db) {
    await db.exec('DROP SCHEMA IF EXISTS replica CASCADE; DROP TABLE IF EXISTS public._rwf_meta, public._rwf_outbox');
    await db.close();
  }
  emit('purged');
  setTimeout(() => self.close(),0);
}
async function replay() {
  const {rows} = await db.query('SELECT seq,request FROM public._rwf_outbox WHERE failure IS NULL ORDER BY seq');
  pending = !!rows.length;
  for (const {seq,request:entry} of rows) {
    const response = await fetch(entry.path + entry.search,{
      method:entry.method, body:entry.body, redirect:'error', signal:AbortSignal.timeout(15000),
      headers:{...headers(),'Content-Type':'application/x-www-form-urlencoded','HX-Request':'true',
        'Idempotency-Key':entry.key,'X-RWF-Version':entry.version || ''},
    });
    if ([401,403].includes(response.status)) {
      locked = true;
      emit('outbox-auth-required');
      return;
    }
    if (response.status>=500 || response.status===429) throw Error('Replay unavailable');
    await commit(async tx => {
      if (response.ok) await tx.query('DELETE FROM public._rwf_outbox WHERE seq=$1',[seq]);
      else await tx.query('UPDATE public._rwf_outbox SET failure=$1 WHERE seq=$2',[response.status,seq]);
      // A local ID or timestamp can differ even if the server revision is unchanged.
      await tx.query("UPDATE public._rwf_meta SET state=state || '{\"reset\":true}'::jsonb");
    });
    reset = true;
    if (!response.ok) emit([409,412].includes(response.status)?'outbox-conflict':'outbox-error',
      {status:response.status,entry});
  }
  pending = false;
}
async function sync(path) {
  if (stopped) return;
  clearTimeout(timer);
  try {
    const fresh = await request('viewer');
    if (fresh.user !== viewer.user) {
      locked = true;
      emit('outbox-auth-required');
      return;
    }
    locked = false;
    viewer = fresh;
    if (viewer.schema !== plan.schema) throw Error('Reload required');
    await replay();
    if (pending) return;
    const pins = pin(path || '');
    let previous = reset || state?.schema !== plan.schema ? undefined : state;
    for (;;) {
      const snapshot = await request('/_rwf/sync/' + (previous?'delta':'snapshot'),{
        method:'POST', headers:{...headers(),'X-RWF-Sync':plan.schema,'Content-Type':'application/json'},
        body: JSON.stringify({pins,epoch:previous?.epoch,cursor:previous?.cursor,known:previous?.known}),
      });
      if (snapshot.resync_required && previous) {previous = undefined; continue;}
      state = await apply(commit,plan,snapshot,pins,previous);
      if (reset) emit('changed');
      reset = false;
      break;
    }
    retry = 1000;
  } catch (error) {
    retry = Math.min(60000,retry*2);
    if (!state || state.schema !== plan.schema) throw error;
  } finally {
    if (!stopped) timer = setTimeout(() => serial(() => sync()).catch(() => {}), retry===1000 ? 30000 : retry);
  }
}
async function init(message) {
  if (!db) {
    viewer = message.viewer;
    plan = await request('offline.json');
    const binary = await fetch(new URL('routes.wasm',base));
    wasm = (await WebAssembly.instantiate(await binary.arrayBuffer())).instance.exports;
    db = new PGlite('idb://rwf-replica-' + (viewer.user || 'anon'));
    state = await setup(db,plan);
    reset = !!state?.reset;
    pending = !!(await db.query('SELECT 1 FROM _rwf_outbox WHERE failure IS NULL LIMIT 1')).rows.length;
    await db.exec('SET search_path=replica,public');
  }
  if (viewer.user !== message.viewer.user) throw Error('Viewer changed');
  await sync(message.path);
  if (locked || state?.schema !== plan.schema) throw Error('Replica unavailable');
  return {routes:plan.routes,pending};
}
async function local(req) {
  if (!db || stopped || locked || !state || req.user!==viewer.user) throw Error('Replica unavailable');
  const write = req.method!=='GET';
  if (write && (!viewer.user || !req.key)) throw Error('Missing mutation identity');
  let result, events;
  try {
    const transaction = write ? commit : change => db.transaction(change);
    await transaction(async tx => {
      if (write) await tx.exec("SET LOCAL rwf.collect='yes'");
      result = await render(wasm,tx,{...req,locale:viewer.locale,csrf:viewer.csrf});
      if (result.status>=400 || !result.status || result.kind==='checked') throw result;
      if (write) {
        events = (await tx.query('DELETE FROM replica._changes RETURNING event')).rows.map(row => row.event);
        const {key,method,path,search,body,version} = req;
        await tx.query('INSERT INTO public._rwf_outbox(request) VALUES($1)',[JSON.stringify({key,method,path,search,body,version})]);
      }
    });
  } catch (error) {
    if (error===result) return result;
    throw error;
  }
  if (write) {
    pending = true;
    emit('changed',events);
    clearTimeout(timer);
    timer = setTimeout(() => serial(() => sync(req.path)).catch(() => {}),1000);
  }
  return result;
}
async function handle(message) {
  if (message.type==='init') return init(message);
  if (message.type==='purge') return purge(message.viewer);
  if (message.type==='sync') return sync(message.path);
  if (message.type==='pending') return locked || pending;
  if (message.type==='local') return local(message.req);
  throw Error('Unknown offline command');
}
function attach(port) {
  ports.add(port);
  port.onmessage = ({data}) => {
    if (data.type==='close') { ports.delete(port); return; }
    serial(() => handle(data)).then(value => port.postMessage({id:data.id,value}),
      error => port.postMessage({id:data.id,error:String(error)}));
  };
}
if ('onconnect' in self) self.onconnect = event => attach(event.ports[0]);
else attach(self);
