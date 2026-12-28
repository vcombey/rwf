// Import in any Playwright test. This helper needs no runner-specific globals.
export function rwfTest(page,{timeout=15000}={}) {
  const call=(op,...args)=>page.evaluate(([op,args])=>window.rwfDevtools[op](...args),[op,args]);
  let cursor;
  async function wait(name,expected) {
    try {
      await page.waitForFunction(({name,expected,cursor})=>{
        const api=window.rwfDevtools;
        if (!api) return false;
        const h=api.health();
        switch (name) {
          case 'ready': return h.replica==='Ready';
          case 'pending': return h.pending===expected;
          case 'synced': return h.replica==='Ready' && h.sync==='Current' && !h.pending && !h.paused && h.network==='online';
          case 'local': return api.snapshot().events.some(e=>(e.tab_id!==cursor?.tab_id || e.seq>cursor.seq) && e.event_name==='rwf.route.response' &&
            e.source==='local' && e.status>=200 && e.status<400 && (!expected || e.route===expected));
        }
      },{name,expected,cursor},{timeout});
    } catch (cause) {
      const h=await call('health').catch(()=>null);
      throw new Error('RWF expected '+name+' '+(expected??'')+' · '+JSON.stringify(h),{cause});
    }
  }
  async function mark() {
    cursor=(await call('snapshot')).events.at(-1);
  }
  return {
    ready:()=>wait('ready'),mark,
    async offline() { await wait('ready'); await call('setNetwork','offline'); await mark(); },
    online:()=>call('setNetwork','online'),
    network:mode=>call('setNetwork',mode),
    pauseSync:(pause=true)=>call('pauseSync',pause),
    syncNow:()=>call('syncNow'),
    async expectLocalResponse(route) { await wait('local',route); await mark(); },
    expectPendingWrites:count=>wait('pending',count),
    expectSynced:()=>wait('synced'),
    async expectNoConflicts() {
      const writes=await call('pendingWrites');
      if (writes.some(w=>w.outcome==='conflict')) throw Error('RWF found a quarantined conflict');
    }
  };
}
