import {PGlite} from './pg/index.js';
import {setup, apply, render} from './offline-sql.mjs';

const base = new URL('./',import.meta.url);
const DEV = false;
const inspector = null;
let paused=false;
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
// The worker serializes all actions. Only aggregate counts and operation
// metadata go to inspector tabs, never the requests or change rows.
let batch, queued=0, failed=0;
function trace(name, fields) {
  if (DEV) emit('trace',{name,fields:{event_id:crypto.randomUUID(),...batch,...fields}});
}
function action(req) {
  if (!DEV) return;
  const parts=req.path.split('/');
  const route=plan.routes.find(r=>{
    const pattern=r.path.split('/');
    return r.method===req.method && pattern.length===parts.length &&
      pattern.every((s,i)=>s.startsWith('{') || s===parts[i]);
  });
  return {method:req.method,path:route?.path,trace_id:req.trace_id,...(req.trigger?{trigger:req.trigger}:{})};
}
function counts() {
  return Object.fromEntries(Object.keys(plan.tables).map(table=>[table,Object.keys(state?.known?.[table] ?? {}).length]));
}
async function exchange(endpoint, url, init, meta={}) {
  const started=performance.now();
  const kind=endpoint==='replay'?'outbox':'sync';
  const fields={source:'network',endpoint,method:init?.method || 'GET',...meta};
  trace(kind+'.request',fields);
  try {
    const response=await inspector.simulatedFetch(url,init);
    trace(kind+'.response',{...fields,status:response.status,request_id:response.headers.get('X-Request-Id'),
      duration_ms:Math.round(performance.now()-started)});
    return response;
  } catch (error) {
    trace(kind+'.error',{...fields,reason:error.name==='TimeoutError'?'timeout':'network_error',
      duration_ms:Math.round(performance.now()-started)});
    throw error;
  }
}
function serial(task) {
  const result = queue.then(task);
  queue = result.catch(() => {});
  return result;
}
async function request(path, init) {
  const url = new URL(path,base);
  const options = {cache:'no-store',signal:AbortSignal.timeout(15000),...init};
  const response = DEV && batch ? await exchange(path.split('/').pop(),url,options) : await fetch(url,options);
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
  trace('replica.purge',{source:'local'});
  setTimeout(() => self.close(),0);
}
async function replay() {
  const {rows} = await db.query('SELECT seq,request FROM public._rwf_outbox WHERE failure IS NULL ORDER BY seq');
  pending = !!rows.length;
  queued = rows.length;
  for (const {seq,request:entry} of rows) {
    const url = entry.path + entry.search;
    const options = {
      method:entry.method, body:entry.body, redirect:'error', signal:AbortSignal.timeout(15000),
      headers:{...headers(),'Content-Type':'application/x-www-form-urlencoded','HX-Request':'true',
        'Idempotency-Key':entry.key,'X-RWF-Version':entry.version || ''},
    };
    const meta=DEV ? {...action(entry),outbox_id:Number(seq)} : null;
    const response = DEV ? await exchange('replay',url,options,meta) : await fetch(url,options);
    if ([401,403].includes(response.status)) {
      locked = true;
      trace('sync.auth',{source:'outbox',reason:'replay_denied',status:response.status,...meta});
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
    if (DEV) {
      queued--;
      if (!response.ok) failed++;
      const outcome=response.ok?'accepted':[409,412].includes(response.status)?'conflict':'rejected';
      trace('outbox.'+outcome,{source:'outbox',...meta,status:response.status,pending:queued,failed});
    }
    if (!response.ok) emit([409,412].includes(response.status)?'outbox-conflict':'outbox-error',
      {status:response.status,entry});
  }
  pending = false;
}
async function sync(path,trigger='timer',trace_id) {
  if (stopped) return;
  if (DEV && paused && !['manual','reset'].includes(trigger) && state?.schema===plan.schema) {
    trace('sync.paused',{source:'sync',trigger});
    return;
  }
  clearTimeout(timer);
  const started=performance.now();
  let stage='viewer';
  if (DEV) {
    batch={sync_id:crypto.randomUUID(),trigger,trace_id};
    trace('sync.start',{source:'sync',pending:queued,failed});
  }
  try {
    const fresh = await request('viewer');
    if (fresh.user !== viewer.user) {
      locked = true;
      trace('sync.auth',{source:'sync',reason:'viewer_changed'});
      emit('outbox-auth-required');
      return;
    }
    locked = false;
    viewer = fresh;
    if (viewer.schema !== plan.schema) {
      trace('replica.error',{source:'sync',reason:'schema_changed'});
      throw Error('Reload required');
    }
    stage='replay';
    await replay();
    if (pending) return;
    const rebuild=DEV && trigger==='reset';
    const pins = rebuild?{}:pin(path || '');
    let recover = reset || rebuild;
    let previous = recover || state?.schema !== plan.schema ? undefined : state;
    for (;;) {
      stage=previous?'delta':'snapshot';
      const snapshot = await request('/_rwf/sync/' + stage,{
        method:'POST', headers:{...headers(),'X-RWF-Sync':plan.schema,'Content-Type':'application/json'},
        body: JSON.stringify({pins,epoch:previous?.epoch,cursor:previous?.cursor,known:previous?.known}),
      });
      if (snapshot.resync_required && previous) {
        trace('sync.reset',{source:'sync',reason:'cursor_expired'});
        recover = true;
        previous = undefined;
        continue;
      }
      stage='apply';
      const applying=performance.now();
      state = await apply(commit,plan,snapshot,pins,previous);
      if (DEV) {
        const removals=snapshot.changes.filter(change=>change.v===null).length;
        trace('sync.apply',{source:'local',endpoint:previous?'delta':'snapshot',
          reason:trigger==='reset'?'manual_reset':reset?'after_replay':previous?'incremental':'bootstrap',
          duration_ms:Math.round(performance.now()-applying),upserts:snapshot.changes.length-removals,removals,tables:counts()});
      }
      if (recover || (trigger==='reconnect' && snapshot.changes.length)) emit('changed');
      reset = false;
      break;
    }
    retry = 1000;
    trace('sync.complete',{source:'sync',duration_ms:Math.round(performance.now()-started)});
    return true;
  } catch (error) {
    retry = Math.min(60000,retry*2);
    trace('sync.retry',{source:'sync',stage,retry_ms:retry,pending:queued,failed,
      reason:state?.schema===plan.schema?'using_replica':'no_replica'});
    if (!state || state.schema !== plan.schema) throw error;
  } finally {
    batch=undefined;
    if (!stopped) timer = setTimeout(() => serial(() => sync()).catch(() => {}), retry===1000 ? 30000 : retry);
  }
}
async function init(message) {
  if (!db) {
    const started=performance.now();
    viewer = message.viewer;
    plan = await request('offline.json');
    const binary = await fetch(new URL('routes.wasm',base));
    wasm = (await WebAssembly.instantiate(await binary.arrayBuffer())).instance.exports;
    trace('replica.wasm',{source:'local',duration_ms:Math.round(performance.now()-started)});
    db = new PGlite('idb://rwf-replica-' + (viewer.user || 'anon'));
    state = await setup(db,plan);
    reset = !!state?.reset;
    pending = !!(await db.query('SELECT 1 FROM _rwf_outbox WHERE failure IS NULL LIMIT 1')).rows.length;
    await db.exec('SET search_path=replica,public');
  }
  if (viewer.user !== message.viewer.user) throw Error('Viewer changed');
  if (DEV) {
    const {rows}=await db.query('SELECT count(*) FILTER (WHERE failure IS NULL)::int AS queued, count(failure)::int AS failed FROM public._rwf_outbox');
    queued=rows[0].queued;
    failed=rows[0].failed;
    trace('replica.open',{source:'local',reason:state?'restored':'empty',pending:queued,failed,tables:counts()});
  }
  await sync(message.path,'init');
  if (locked || state?.schema !== plan.schema) throw Error('Replica unavailable');
  return {routes:plan.routes,pending};
}
async function local(req) {
  const started=performance.now();
  if (!db || stopped || locked || !state || req.user!==viewer.user) throw Error('Replica unavailable');
  const write = req.method!=='GET';
  if (write && (!viewer.user || !req.key)) throw Error('Missing mutation identity');
  let result, events, outbox_id;
  try {
    const transaction = write ? commit : change => db.transaction(change);
    await transaction(async tx => {
      if (write) await tx.exec("SET LOCAL rwf.collect='yes'");
      result = await render(wasm,tx,{...req,locale:viewer.locale,csrf:viewer.csrf});
      if (result.status>=400 || !result.status || result.kind==='checked') throw result;
      if (write) {
        events = (await tx.query('DELETE FROM replica._changes RETURNING event')).rows.map(row => row.event);
        const {key,method,path,search,body,version} = req;
        const sql='INSERT INTO public._rwf_outbox(request) VALUES($1)';
        const request={key,method,path,search,body,version};
        // Keep a separate diagnostic id through reloads. Never log the idempotency key.
        if (DEV) request.trace_id=req.trace_id;
        const inserted=await tx.query(DEV?sql+' RETURNING seq':sql,[JSON.stringify(request)]);
        if (DEV) outbox_id=Number(inserted.rows[0].seq);
      }
    });
  } catch (error) {
    trace('route.error',{source:'local',...action(req),status:result?.status,reason:error===result?'unavailable':'execution'});
    if (error===result) return result;
    throw error;
  }
  if (result.kind==='unchanged') return result;
  trace('route.render',{source:'local',...action(req),status:result.status,duration_ms:Math.round(performance.now()-started)});
  if (write) {
    pending = true;
    if (DEV) trace('outbox.queued',{source:'outbox',...action(req),outbox_id,pending:++queued,failed});
    emit('changed',events);
    clearTimeout(timer);
    timer = setTimeout(() => serial(() => sync(req.path,'queued',req.trace_id)).catch(() => {}),1000);
  }
  return result;
}
async function handle(message) {
  if (message.type==='init') return init(message);
  if (message.type==='purge') return purge(message.viewer);
  if (message.type==='sync') return sync(message.path,
    ['settle','mutation','visible','reconnect'].includes(message.trigger)?message.trigger:'timer',message.trace_id);
  if (message.type==='pending') return locked || pending;
  if (message.type==='local') return local(message.req);
  if (DEV && message.type==='inspect') {
    if (!db || stopped || !state || message.user!==viewer.user) throw Error('Replica unavailable');
    const {op,input}=message;
    if (op==='pause') {
      paused=!!input;
      trace(paused?'sync.paused':'sync.resumed',{source:'sync',trigger:'manual'});
      if (!paused) await sync(message.path,'resume');
      return;
    }
    if (op==='reset') {
      if (locked || (await db.query('SELECT 1 FROM public._rwf_outbox LIMIT 1')).rows.length)
        throw Error('Reset blocked. Resolve all queued or failed writes first.');
      // Fetch first, then replace the projection in one transaction.
      if (!await sync('','reset')) throw Error('Reset failed. Previous replica preserved.');
      return;
    }
    if (op==='sync') {
      if (!await sync(message.path,'manual')) throw Error('Sync unavailable');
      return;
    }
    if (locked) throw Error('Session changed');
    return inspector.inspect(message,{db,plan,state,viewer,wasm,action});
  }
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
