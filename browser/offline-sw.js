// CACHE and ASSETS are generated from the exact public build artifacts.
const send = DEV ? simulatedFetch : fetch.bind(self);
function unavailable(source={}) {
  return new Response('Not available offline.',{status:503,headers:{
    ...source,'X-RWF-Offline-Unavailable':'1','Content-Type':'text/plain','Cache-Control':'no-store'
  }});
}
self.addEventListener('install', event => event.waitUntil((async () => {
  const cache = await caches.open(CACHE);
  await cache.addAll(ASSETS.map(url => new Request(url,{cache:'reload'})));
  await self.skipWaiting();
})()));
self.addEventListener('activate', event => event.waitUntil((async () => {
  for (const key of await caches.keys()) if (key.startsWith('rwf-shell-') && key!==CACHE) await caches.delete(key);
  await clients.claim();
})()));

async function transport(event) {
  const req = event.request, url = new URL(req.url);
  const write = req.method!=='GET';
  const client = await clients.get(event.clientId);
  if (!client) return send(req);
  const call = (type,data) => new Promise((resolve,reject) => {
    const channel = new MessageChannel();
    const timeout = setTimeout(() => reject(Error('Replica not ready')),20000);
    channel.port1.onmessage = ({data}) => {
      clearTimeout(timeout);
      channel.port1.close();
      if (data.error) reject(Error(data.error)); else resolve(data.value);
    };
    client.postMessage({type,data},[channel.port2]);
  });
  const network = req.clone();
  const trace_id = DEV && req.headers.get('X-RWF-Trace');
  const fallback = (reason,extra) => {
    if (trace_id) client.postMessage({type:'fallback',trace_id,reason,...extra});
  };
  if (await call('pending')) {
    fallback('outbox_pending');
  } else {
    const started = performance.now();
    try {
      const response = await send(network,{signal:AbortSignal.timeout(15000)});
      if (![502,503,504].includes(response.status)) return response;
      fallback('gateway',{status:response.status,request_id:response.headers.get('X-Request-Id'),
        duration_ms:Math.round(performance.now()-started)});
    } catch (error) {
      if (req.signal.aborted) throw error;
      fallback(error.name==='TimeoutError'?'timeout':'network_error',{duration_ms:Math.round(performance.now()-started)});
    }
  }
  const raw = write ? await req.text() : '';
  const body = raw.split('&').filter(pair => !new URLSearchParams(pair).has('_csrf')).join('&');
  const h = req.headers;
  const boosted = h.get('HX-Boosted')==='true' && !h.has('HX-Target') && !write;
  const result = await call('local',{
    ...(trace_id ? {trace_id} : {}),
    user:h.get('X-RWF-Viewer') || '', path:url.pathname, search:url.search, query:url.search.slice(1),
    method:req.method, body, key:h.get('Idempotency-Key'), version:h.get('X-RWF-Version'),
    current:h.get('HX-Current-URL') || '',host:url.host, boosted:String(boosted),
    fragment:String(!boosted && !h.has('HX-History-Restore-Request')),
  });
  const source = DEV ? {'X-RWF-Source':'local'} : {};
  if (result.kind==='location') return new Response(null,{headers:{...source,'HX-Location':result.body}});
  if (result.status===204) return new Response(null,{status:204,headers:source});
  if (result.status===404 || result.kind==='unavailable') return unavailable(source);
  if (result.kind!=='html') return new Response(result.error || 'Offline request failed',
    {status:result.status || 500,headers:{...source,'Content-Type':'text/plain'}});
  const headers = {...source,'Content-Type':'text/html'};
  if (result.shared) headers['HX-Retarget']='[data-rwf-outlet="'+result.shared+'"]';
  return new Response(result.body,{status:result.status,headers});
}

self.addEventListener('fetch',event => {
  const req = event.request, url = new URL(req.url);
  if (url.origin!==location.origin) return;
  const htmx = req.headers.has('HX-Request') || req.headers.has('HX-History-Restore-Request');
  if (req.method==='GET' && ASSETS.includes(url.pathname)) {
    event.respondWith(caches.open(CACHE).then(async cache => await cache.match(url.pathname) || fetch(req)));
  } else if (htmx && req.headers.has('X-RWF-Offline')) {
    event.respondWith(transport(event));
  } else if (htmx) {
    event.respondWith(send(req).then(response=>
      DEV && response.status===503 && !response.url ? unavailable() : response
    ).catch(()=>unavailable()));
  } else if (req.mode==='navigate' && req.method==='GET') {
    event.respondWith(send(req).then(response=>{
      if (DEV && response.status===503 && !response.url) throw Error('Simulated outage');
      return response;
    }).catch(() => new Response(
      '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><p data-rwf-offline-shell>Opening offline…</p><script type="module" src="/_rwf/offline/offline-client.mjs"></script>',
      {headers:{'Content-Type':'text/html','Cache-Control':'no-store'}})));
  } else if (DEV) event.respondWith(send(req));
});
