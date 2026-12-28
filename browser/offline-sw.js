// CACHE and ASSETS are generated from the exact public build artifacts.
const send = DEV ? simulatedFetch : fetch.bind(self);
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
    current:h.get('HX-Current-URL') || '',host:url.host, boosted:String(boosted),fragment:String(!boosted),
  });
  const source = DEV ? {'X-RWF-Source':'local'} : {};
  if (result.kind==='location') return new Response(null,{headers:{...source,'HX-Location':result.body}});
  if (result.status===204) return new Response(null,{status:204,headers:source});
  if (result.status===404 || result.kind==='unavailable') {
    client.postMessage({type:'unavailable'});
    return new Response('<p role="status">Not available offline.</p>',{headers:{...source,'Content-Type':'text/html'}});
  }
  if (result.kind!=='html') return new Response(result.error || 'Offline request failed',
    {status:result.status || 500,headers:{...source,'Content-Type':'text/plain'}});
  const headers = {...source,'Content-Type':'text/html'};
  if (result.shared) headers['HX-Retarget']='[data-rwf-outlet="'+result.shared+'"]';
  return new Response(result.body,{status:result.status,headers});
}

self.addEventListener('fetch',event => {
  const req = event.request, url = new URL(req.url);
  if (url.origin!==location.origin) return;
  if (req.method==='GET' && ASSETS.includes(url.pathname)) {
    event.respondWith(caches.open(CACHE).then(async cache => await cache.match(url.pathname) || fetch(req)));
  } else if (req.headers.has('X-RWF-Offline') && req.headers.has('HX-Request')) {
    event.respondWith(transport(event));
  } else if (req.headers.has('HX-Request')) {
    event.respondWith(send(req).catch(async () => {
      const client = await clients.get(event.clientId);
      client?.postMessage({type:'unavailable'});
      return new Response('Not available offline.',{status:503,headers:{'Content-Type':'text/plain'}});
    }));
  } else if (req.mode==='navigate' && req.method==='GET') {
    event.respondWith(send(req).then(response=>{
      if (DEV && response.status===503 && !response.url) throw Error('Simulated outage');
      return response;
    }).catch(() => new Response(
      '<!doctype html><meta charset="utf-8"><p data-rwf-offline-shell>Opening offline…</p><script type="module" src="/_rwf/offline/offline-client.mjs"></script>',
      {headers:{'Content-Type':'text/html','Cache-Control':'no-store'}})));
  } else if (DEV) event.respondWith(send(req));
});
