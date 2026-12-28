const base = '/_rwf/offline/';
const inspector = null;
const storage = 'rwf-offline-viewer';
const notify = (name,detail) => document.dispatchEvent(new CustomEvent('rwf:'+name,{detail}));
const cold = !!document.querySelector('[data-rwf-offline-shell]');
let viewer, routes = [], port, ready = false;
const calls = new Map();

function receive({data}) {
  if (inspector && data.event==='trace') {
    inspector.trace(data.detail.name,data.detail.fields);
    return;
  }
  if (data.event) {
    if (data.event==='purged') {
      ready = false;
      if (JSON.parse(localStorage.getItem(storage))?.user===viewer.user) localStorage.removeItem(storage);
    }
    if (data.event==='changed' && ready) refresh(data.detail).catch(() => {});
    notify(data.event,data.detail);
    return;
  }
  const done = calls.get(data.id);
  if (done) { calls.delete(data.id); done(data); }
}

// The lock is held for the lifetime of the dedicated worker, including idle
// time. Followers only relay messages and never open the database themselves.
async function owner(user) {
  const url = base+'offline-worker.mjs', name = 'rwf-offline:'+(user || 'anon');
  if (typeof SharedWorker==='function') {
    const worker = new SharedWorker(url,{type:'module',name});
    worker.port.onmessage = receive;
    return worker.port;
  }
  const channel = new BroadcastChannel(name);
  let worker;
  const waiting = new Map();
  const send = data => {
    if (worker) worker.postMessage(data);
    else { waiting.set(data.id,data); channel.postMessage({request:data}); }
  };
  channel.onmessage = ({data}) => {
    if (data.request && worker) worker.postMessage(data.request);
    if (data.response) { waiting.delete(data.response.id); receive({data:data.response}); }
    if (data.leader) for (const request of waiting.values()) send(request);
  };
  navigator.locks.request(name, async () => {
    worker = new Worker(url,{type:'module'});
    worker.onmessage = event => {
      waiting.delete(event.data.id);
      receive(event);
      channel.postMessage({response:event.data});
    };
    channel.postMessage({leader:true});
    for (const request of waiting.values()) send(request);
    if (ready) worker.postMessage({type:'init',viewer,path:location.pathname});
    await new Promise(resolve => addEventListener('pagehide',resolve,{once:true}));
    worker.terminate();
  });
  return {postMessage:send};
}
function call(type, extra={}) {
  const id = crypto.randomUUID();
  return new Promise((resolve,reject) => {
    const timer = setTimeout(() => {
      calls.delete(id);
      inspector?.trace('worker.error',{source:'browser',stage:type,reason:'timeout'});
      reject(Error('Offline worker timeout'));
    },45000);
    calls.set(id, data => {
      clearTimeout(timer);
      if (data.error) {
        inspector?.trace('worker.error',{source:'browser',stage:type,reason:'worker_error',trace_id:extra.req?.trace_id});
        reject(Error(data.error));
      } else resolve(data.value);
    });
    port.postMessage({type,id,...extra});
  });
}
function supports(method,path) {
  const parts = path.split('/');
  return routes.some(r => {
    const pattern = r.path.split('/');
    return r.method===method && pattern.length===parts.length &&
      pattern.every((s,i) => s.startsWith('{') ? !!parts[i] : s===parts[i]);
  });
}
async function render(events) {
  return call('local',{req:{method:'GET',events,path:location.pathname,query:location.search.slice(1),user:viewer.user,
    ...(inspector?{trigger:cold&&!ready?'cold':'refresh'}:{})}});
}
async function refresh(events) {
  if (!supports('GET',location.pathname)) return;
  const url = location.href;
  const result = await render(events);
  if (result.watched && result.status===200 && location.href===url) notify('offline-refresh',result.body);
}
function connect() {
  navigator.serviceWorker.addEventListener('message',async event => {
    if (inspector && event.data?.type==='fallback' && event.source===navigator.serviceWorker.controller) {
      const {trace_id,status,reason,duration_ms,request_id}=event.data;
      inspector.trace('route.fallback',{source:'local',trace_id,status,reason,duration_ms,request_id});
      return;
    }
    if (event.data.type==='unavailable') return notify('offline-unavailable');
    const reply = event.ports[0];
    if (!reply || !['pending','local'].includes(event.data.type)) return;
    try { reply.postMessage({value:await call(event.data.type,{req:event.data.data})}); }
    catch (error) { reply.postMessage({error:String(error)}); }
  });
  document.addEventListener('htmx:configRequest',({detail}) => {
    if (!ready || !navigator.serviceWorker.controller || detail.headers['RWF-Validate']) return;
    const url = new URL(detail.path,location.href), method = detail.verb.toUpperCase();
    if (url.origin!==location.origin || !supports(method,url.pathname)) return;
    if (method!=='GET') {
      if (!viewer.user) return;
      detail.headers['Idempotency-Key'] = crypto.randomUUID();
      detail.headers['X-RWF-Version'] = document.querySelector('[data-rwf-version]')?.dataset.rwfVersion || '';
      // Keep the hashed form stable across session/CSRF rotation.
      delete detail.parameters._csrf;
    }
    detail.headers['X-RWF-Offline']='1';
    detail.headers['X-RWF-Viewer']=viewer.user;
  });
  const sync = (trigger,detail) => ready && call('sync',{path:location.pathname,
    ...(inspector?{trigger,trace_id:inspector.requestId(detail?.xhr)}:{})}).catch(() => {});
  addEventListener('online',() => sync('reconnect'));
  document.addEventListener('visibilitychange',() => { if (!document.hidden) sync('visible'); });
  document.addEventListener('htmx:afterSettle',({detail}) => sync('settle',detail));
  document.addEventListener('htmx:afterRequest',({detail}) => {
    if (detail.xhr.getResponseHeader('RWF-Logout')) {
      ready = false;
      localStorage.removeItem(storage);
      call('purge',{viewer}).catch(() => {});
    } else if (detail.successful && detail.requestConfig.verb!=='get') sync('mutation',detail);
  });
  addEventListener('pagehide',() => port.postMessage({type:'close'}),{once:true});
}
async function boot() {
  const start = performance.now();
  inspector?.trace('replica.start',{source:'browser',trigger:cold?'cold':'page',
    worker:typeof SharedWorker==='function'?'shared':'dedicated'});
  const previous = JSON.parse(localStorage.getItem(storage));
  let response;
  try { response = await fetch(base+'viewer',{cache:'no-store'}); }
  catch {
    inspector?.trace('replica.identity',{source:'local',reason:previous?'cached':'missing'});
    if (!previous) throw Error('No offline identity');
  }
  if (response) inspector?.trace('replica.identity',{source:'network',endpoint:'viewer',method:'GET',
    request_id:response.headers.get('X-Request-Id'),status:response.status,duration_ms:Math.round(performance.now()-start)});
  if (inspector && response?.status===503 && previous && cold) response=null;
  if (response && !response.ok) throw Error('Viewer unavailable');
  viewer = response ? await response.json() : {...previous,csrf:''};
  if (previous && previous.user!==viewer.user) {
    localStorage.removeItem(storage);
    if (viewer.user) {
      port = await owner(previous.user);
      await call('purge',{viewer:previous});
    } else notify('outbox-auth-required');
  }
  if (response) await navigator.serviceWorker.register(base+'sw.js',{scope:'/',updateViaCache:'none'});
  await navigator.serviceWorker.ready;
  inspector?.trace('replica.shell',{source:'browser',duration_ms:Math.round(performance.now()-start)});
  port = await owner(viewer.user);
  ({routes} = await call('init',{viewer,path:location.pathname}));
  localStorage.setItem(storage, JSON.stringify({user:viewer.user,locale:viewer.locale,schema:viewer.schema}));
  if (cold) {
    const result = await render();
    if (result.status!==200 || result.kind!=='html') throw Error('Page unavailable');
    document.open();
    connect();
    document.write(result.body);
    document.close();
    inspector?.install();
    inspector?.trace('route.cold',{source:'local',method:'GET',path:location.pathname,status:result.status});
  } else connect();
  ready = true;
  inspector?.attach((op,input)=>call('inspect',{op,input,path:location.pathname,user:viewer.user}));
  inspector?.trace('replica.ready',{source:'local',routes:routes.length,duration_ms:Math.round(performance.now()-start)});
  notify('offline-ready');
}
if ('serviceWorker' in navigator) {
  const load = () => boot().catch(error => {
    inspector?.trace('replica.error',{source:'browser',reason:'initialization'});
    if (cold) document.body.textContent='Not available offline.';
    notify('offline-unavailable',String(error));
  });
  if (cold || document.readyState==='complete') load();
  else addEventListener('load',load,{once:true});
}
