// Pure projections over the same bounded JSONL stream used by the panel and agents.
export function actions(events) {
  const groups=new Map(), cycles=new Map(), related=new Map();
  for (const e of events) {
    if (e.trace_id && e.sync_id && !e.event_name.startsWith('rwf.diagnostic.')) {
      if (!related.has(e.trace_id)) related.set(e.trace_id,new Set());
      related.get(e.trace_id).add(e.sync_id);
    }
    if (e.sync_id) {
      if (!cycles.has(e.sync_id)) cycles.set(e.sync_id,[]);
      cycles.get(e.sync_id).push(e);
    }
    if (!e.trace_id || !/^rwf\.(route|outbox)\./.test(e.event_name)) continue;
    if (!groups.has(e.trace_id)) groups.set(e.trace_id,[]);
    groups.get(e.trace_id).push(e);
  }
  return [...groups].map(([trace_id,steps])=>{
    const ids=[...(related.get(trace_id) || [])];
    const linked=ids.flatMap(id=>cycles.get(id)).filter(e=>e.event_name.startsWith('rwf.sync.'));
    const timeline=[...steps,...linked].sort((a,b)=>a.seq-b.seq);
    const route=steps.find(e=>e.route);
    const response=steps.find(e=>e.event_name==='rwf.route.response');
    const write=steps.findLast(e=>/^rwf\.outbox\.(queued|accepted|conflict|rejected)$/.test(e.event_name));
    const outcome=write?.event_name.split('.').pop() ??
      (steps.some(e=>e.event_name.endsWith('.error')) || response?.status>=400?'error':response?.source || 'started');
    return {trace_id,method:route?.method,route:route?.route,source:response?.source,status:response?.status,
      outcome,sync_ids:ids,partial:!steps.some(e=>e.event_name==='rwf.route.start'),steps:timeline};
  }).reverse();
}

export function cycle(events,id=events.findLast(e=>e.sync_id)?.sync_id) {
  if (!id) return null;
  const steps=events.filter(e=>e.sync_id===id);
  if (!steps.length) return null;
  const last=steps.findLast(e=>e.event_name.startsWith('rwf.sync.')) ?? steps.at(-1);
  return {sync_id:id,trigger:steps[0].trigger,outcome:last.event_name,steps};
}

// Only evaluate a threshold at the event that crosses it.
export function finding(events) {
  const e=events.at(-1);
  if (!e) return;
  const of=name=>events.filter(x=>x.event_name==='rwf.'+name);
  if (e.event_name==='rwf.replica.ready' && e.duration_ms>2000)
    return ['slow_start','Replica startup took '+e.duration_ms+' ms. Compare shell, Wasm and initial sync times.'];
  if (e.event_name==='rwf.sync.start') {
    const starts=of('sync.start').slice(-3);
    const elapsed=Date.parse(e.at)-Date.parse(starts[0].at);
    if (starts.length===3 && elapsed>=0 && elapsed<500)
      return ['sync_burst','3 sync cycles started in '+elapsed+' ms. Check their triggers.'];
  }
  if (e.event_name==='rwf.sync.apply') {
    const recent=of('sync.apply').slice(-9);
    const empty=x=>x.endpoint==='delta' && x.upserts===0 && x.removals===0;
    if (recent.length>=8 && recent.slice(-8).every(empty) && (recent.length===8 || !empty(recent[0])))
      return ['empty_deltas','8 consecutive deltas contained no changes. Check the polling interval.'];
    const writes=of('outbox.response').filter(x=>x.sync_id===e.sync_id);
    if (e.reason==='after_replay' && writes.length===1 && writes[0].status<300)
      return ['snapshot_after_write','One replay triggered a full snapshot of '+e.upserts+' rows.'];
  }
  if (e.event_name==='rwf.route.response' && e.source==='local' && e.method==='GET' && e.status===200) {
    const server=of('route.response').findLast(x=>x.route===e.route && x.method===e.method && x.status===200 && x.source==='network');
    if (server && e.duration_ms>server.duration_ms)
      return ['slow_local','Local response '+e.duration_ms+' ms vs last server response '+server.duration_ms+' ms for this template. Check fallback time.'];
  }
}
