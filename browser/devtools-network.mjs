// Service workers can restart and SharedWorker fetches may bypass the SW.
// Read the same origin-local setting at the point of each network attempt.
const simulationKey = '/_rwf/devtools/network';
export async function simulation(mode) {
  const cache=await caches.open('rwf-devtools-v1');
  if (mode!==undefined) {
    if (!['online','offline','slow','unavailable'].includes(mode)) throw Error('Invalid simulation');
    if (mode==='online') await cache.delete(simulationKey);
    else await cache.put(simulationKey,new Response(mode));
    return mode;
  }
  return (await (await cache.match(simulationKey))?.text()) || 'online';
}
export async function simulatedFetch(input, init) {
  const mode=await simulation();
  if (mode==='offline') throw new TypeError('Simulated offline');
  if (mode==='unavailable') return new Response('Simulated outage',{status:503});
  if (mode==='slow' && !input.headers?.has('X-RWF-Dev-Slow')) {
    await new Promise(resolve=>setTimeout(resolve,750));
    if (!(input instanceof Request)) init={...init,headers:{...init?.headers,'X-RWF-Dev-Slow':'1'}};
  }
  return fetch(input,init);
}
