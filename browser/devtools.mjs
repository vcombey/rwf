// rwf dev prepends the public OpenAPI path templates at build time.
import {mount} from './devtools-panel.mjs';
import {actions,cycle,finding} from './devtools-diagnostics.mjs';
import {simulation} from './devtools-network.mjs';

// Plain HTTP on a LAN can serve an HTML app without service workers or randomUUID.
function diagnosticId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
}
const history = [];
const tab = diagnosticId();
const state = {online:navigator.onLine, last_route:null, replica:'Disabled', sync:'Idle',
  pending:0, failed:0, tables:{}, worker:null, live:'Closed',network:'online',paused:false};
let seq = 0, panel;
const snapshot = () => structuredClone({state,events:history});
function clear() {
  history.length = 0;
  panel?.update();
}
let worker;
export function attach(send) { worker=send; }
async function inspect(op,input) {
  if (!worker) throw Error('Wait for a ready offline replica.');
  return worker(op,input);
}
const channel=typeof BroadcastChannel==='function'?new BroadcastChannel('rwf-devtools'):null;
function network(mode) {
  state.network=mode;
  trace('simulation.network',{source:'browser',reason:mode});
  window.dispatchEvent(new CustomEvent('rwf:network',{detail:mode}));
}
if (channel) channel.onmessage=()=>simulation().then(network);
async function setNetwork(mode) {
  if (!navigator.serviceWorker?.controller && mode!=='online') throw Error('Wait for the Service Worker.');
  network(await simulation(mode));
  channel?.postMessage('changed');
  // The recovery shell reloads on reconnect and syncs during the next boot.
  if (mode==='online' && worker && !state.paused && !document.querySelector('[data-rwf-offline-shell]')) {
    await inspect('sync');
  }
}
const api=Object.freeze({
  snapshot,clear,
  actions:()=>actions(snapshot().events),
  explainLastAction:id=>api.actions().find(a=>!id || a.trace_id===id) ?? null,
  explainSync:id=>cycle(snapshot().events,id),
  explainRoute:path=>inspect('route',path),
  database:()=>inspect('database'),
  query:sql=>inspect('query',sql),
  pendingWrites:()=>inspect('writes'),
  health:()=>structuredClone({...state,issues:history.filter(e=>e.event_name==='rwf.diagnostic.warning')}),
  setNetwork,pauseSync:(pause=true)=>inspect('pause',pause),syncNow:()=>inspect('sync'),
  resetReplica:()=>inspect('reset')
});
window.rwfDevtools=api;

// The logger is a projection, never a dump of an HTMX or worker message.
const paths = templates.sort((a,b) => a.includes('{') - b.includes('{')).map(path => [path,path.split('/')]);
const endpoints=new Map([['viewer','/_rwf/offline/viewer'],['snapshot','/_rwf/sync/snapshot'],['delta','/_rwf/sync/delta']]);
function route(path) {
  const parts = path.split('/');
  return paths.find(([,pattern]) => pattern.length===parts.length &&
    pattern.every((segment,i) => segment.startsWith('{') || segment===parts[i]))?.[0] ?? '(unmatched)';
}
function project(fields) {
  const out = {};
  if (fields.path) out.route = route(fields.path);
  if (fields.method && endpoints.has(fields.endpoint)) out.route=endpoints.get(fields.endpoint);
  for (const key of ['status','duration_ms','retry_ms','outbox_id','pending','failed','upserts','removals','routes']) {
    if (Number.isSafeInteger(fields[key])) out[key] = fields[key];
  }
  for (const key of ['event_id','trace_id','sync_id','request_id']) {
    if (/^(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/.test(fields[key])) out[key]=fields[key];
  }
  for (const key of ['method','source','reason','trigger','worker','endpoint','stage']) {
    if (/^[A-Za-z][A-Za-z0-9_-]{0,40}$/.test(fields[key] ?? '')) out[key]=fields[key];
  }
  if (fields.tables) out.tables = Object.fromEntries(Object.entries(fields.tables)
    .filter(([table,count]) => /^[a-z_]\w*$/.test(table) && Number.isSafeInteger(count)));
  return out;
}

export function trace(name, fields={}) {
  const e = {event_name:'rwf.'+name,seq:++seq,at:new Date().toISOString(),tab_id:tab,...project(fields)};
  if (name==='diagnostic.warning') e.message=fields.message;
  e.event_id ??= diagnosticId();
  if (name==='route.response' || name==='route.document' || name==='route.cold') state.last_route = e;
  if (e.pending!==undefined) state.pending = e.pending;
  if (e.failed!==undefined) state.failed = e.failed;
  if (e.worker) state.worker = e.worker;
  if (e.tables) state.tables = e.tables;
  switch (name) {
    case 'replica.start': state.replica='Loading'; break;
    case 'replica.ready': state.replica='Ready'; break;
    case 'replica.error': state.replica='Unavailable'; break;
    case 'replica.purge':
      worker=undefined;
      Object.assign(state,{tables:{},pending:0,failed:0,replica:'Cleared',sync:'Idle'});
      break;
    case 'sync.start': state.sync='Syncing'; break;
    case 'sync.paused': state.paused=true; break;
    case 'sync.resumed': state.paused=false; break;
    case 'sync.complete':
      state.sync='Current';
      if (state.replica==='Locked') state.replica='Ready';
      break;
    case 'sync.retry': state.sync='Retrying'; break;
    case 'sync.auth': state.sync='Sign in'; state.replica='Locked'; break;
    case 'live.open': state.live='Open'; break;
    case 'live.close': state.live='Closed'; break;
  }
  state.online = navigator.onLine;
  history.push(e);
  if (history.length>250) history.shift();
  console.info(JSON.stringify(e));
  window.dispatchEvent(new CustomEvent('rwf:trace',{detail:structuredClone(e)}));
  panel?.update();
  const warning=finding(history);
  if (warning) trace('diagnostic.warning',{source:'browser',reason:warning[0],message:warning[1],
    trace_id:e.trace_id,sync_id:e.sync_id});
}

const requests = new WeakMap();
export const requestId = xhr => requests.get(xhr);
function request({detail}) {
  const {xhr,requestConfig:config} = detail;
  if (!config || !xhr) return;
  let url;
  try { url = new URL(config.path,location.href); } catch { return; }
  if (url.origin!==location.origin) return;
  const routed = config.headers['X-RWF-Offline']==='1';
  const fields = {trace_id:diagnosticId(),path:url.pathname,method:config.verb.toUpperCase()};
  requests.set(xhr,fields.trace_id);
  if (routed) xhr.setRequestHeader('X-RWF-Trace',fields.trace_id);
  const started = performance.now();
  const reason = routed?'eligible':config.headers['RWF-Validate']?'validation':
    state.replica==='Loading'?'replica_loading':'server_only';
  trace('route.start',{...fields,source:'browser',reason});
  xhr.addEventListener('loadend', () => {
    const source = xhr.getResponseHeader('X-RWF-Source')==='local'?'local':'network';
    trace(xhr.status?'route.response':'route.error',{...fields,source,status:xhr.status,
      duration_ms:Math.round(performance.now()-started),request_id:xhr.getResponseHeader('X-Request-Id')});
  },{once:true});
}
function connectivity(event) { trace('browser.'+event.type,{source:'browser'}); }
function refreshError() { trace('live.error',{source:'network'}); }

// The offline shell replaces the entire document, including its listeners.
export function install() {
  document.addEventListener('htmx:beforeSend',request);
  document.addEventListener('rwf:refresh-error',refreshError);
  window.addEventListener('online',connectivity);
  window.addEventListener('offline',connectivity);
  panel = mount(state,history,api);
}
install();
if (navigator.serviceWorker?.controller) simulation().then(mode=>{
  if (mode!=='online') network(mode);
}).catch(()=>{});
if (!document.querySelector('[data-rwf-offline-shell]')) {
  trace('route.document',{source:'network',method:'GET',path:location.pathname});
}
