const text=(tag,content,cls)=>{
  const node=document.createElement(tag);
  node.textContent=content;
  if (cls) node.className=cls;
  return node;
};

function stepLabel(e) {
  const operation={viewer:'Session',snapshot:'Snapshot',delta:'Delta'}[e.endpoint];
  return ({
    'rwf.route.start':'Route requested',
    'rwf.route.render':'Rendered with Wasm and PGlite',
    'rwf.route.response':e.source==='local'?'Local response':'Server response',
    'rwf.route.fallback':({gateway:'Server unavailable',outbox_pending:'Earlier edits pending',
      timeout:'Server timed out',network_error:'Network unavailable'})[e.reason],
    'rwf.outbox.queued':'Saved to outbox',
    'rwf.outbox.request':'Replaying saved edit',
    'rwf.outbox.response':'Replay response',
    'rwf.outbox.conflict':'Edit conflict',
    'rwf.outbox.accepted':'Edit accepted',
    'rwf.sync.start':'Reconciliation · '+e.trigger,
    'rwf.sync.request':operation+' requested',
    'rwf.sync.response':operation+' received',
    'rwf.sync.apply':'Applied '+e.endpoint+' to PGlite',
    'rwf.sync.complete':'Reconciliation complete',
    'rwf.sync.retry':'Retry in '+e.retry_ms+' ms'
  })[e.event_name] || e.event_name.slice(4);
}

export function views(root,state,api,row) {
  const el=id=>root.getElementById(id);
  const timeline=el('timeline'), output=el('result'), schema=el('schema');
  const controls=el('controls');
  let generation=0;
  function drawTimeline() {
    const groups=api.actions();
    const open=new Set([...timeline.querySelectorAll('details[open]')].map(d=>d.dataset.id));
    const top=timeline.scrollTop;
    const items=groups.map(action=>{
      const item=document.createElement('details');
      item.dataset.id=action.trace_id;
      const title=text('summary','');
      const info=text('div','', 'info');
      info.append(text('code',[action.method,action.route].filter(Boolean).join(' ') || 'Restored action'),
        text('small',(action.partial?'Partial · ':'')+action.steps.length+' events · '+action.steps[0].at.slice(11,19)));
      const failed=['error','conflict','rejected'].includes(action.outcome);
      title.append(info,text('b',action.outcome,failed?'warn':action.outcome==='queued'?'outbox':'local'));
      item.append(title);
      function fill() {
        if (item.childElementCount>1 || !item.open) return;
        for (const e of action.steps) {
          const step=row(e);
          const label=step.querySelector('code');
          label.className='step';
          label.textContent=stepLabel(e)+(e.status?' · '+e.status:'');
          step.querySelector('small').remove();
          const elapsed=step.querySelector('time');
          elapsed.className='elapsed';
          elapsed.title=e.at;
          elapsed.textContent=e.duration_ms==null?'':e.duration_ms+' ms';
          step.dataset.id=e.event_id;
          step.open=open.has(e.event_id);
          item.append(step);
        }
        if (failed) item.append(text('aside',action.outcome==='conflict'?
          'The server refused this edit. The failed write is retained for review.':'Check the failed step above.','warn'));
      }
      item.ontoggle=fill;
      item.open=open.has(action.trace_id);
      fill();
      return item;
    });
    timeline.replaceChildren(...(items.length?items:[text('p','Open a link or submit a form to trace an action.')]));
    timeline.scrollTop=top;
  }
  async function run(task) {
    const id=++generation;
    el('notice').textContent='';
    try { await task(()=>generation===id); }
    catch (error) { if (id===generation) el('notice').textContent=error.message; }
  }
  function query() {
    return run(async active=>{
      output.replaceChildren();
      const rows=await api.query(el('sql').value);
      if (!active()) return;
      output.append(text('small',rows.length+(rows.length===1?' result':' results')+' · values stay in this panel'));
      for (const {values,rules} of rows) {
        const d=document.createElement('details');
        const preview=Object.values(values).slice(0,2).map(v=>String(v).slice(0,100)).join(' · ');
        const summary=text('summary','');
        const label=text('div','', 'info');
        label.append(text('code',preview),text('small',rules.map(r=>r.name).join(' · ') || (Object.hasOwn(values,'count')?'Aggregate':'Local or untracked')));
        summary.append(label);
        d.append(summary);
        for (const rule of rules) d.append(text('aside',rule.name+' · offline.rt:'+rule.line,'local'));
        d.append(text('pre',JSON.stringify(values,(_,v)=>typeof v==='bigint'?String(v):v,2)));
        output.append(d);
      }
    });
  }
  function load() {
    return run(async active=>{
      if (!el('path').value) el('path').value=location.pathname;
      schema.replaceChildren(text('small','Reading PGlite…'));
      output.replaceChildren();
      const data=await api.database();
      if (!active()) return;
      const pins=Object.entries(data.pins).map(([name,v])=>name+' '+v.used+'/'+v.limit).join(' · ');
      schema.replaceChildren(text('aside',Math.ceil(data.bytes/1024)+' KiB including indexes'+(pins?' · Pins · '+pins:'')));
      for (const [name,table] of Object.entries(data.tables)) {
        const d=document.createElement('details');
        const title=text('summary','');
        title.append(text('code',name,'info'),text('small',table.rows+' rows · '+Math.ceil(table.bytes/1024)+' KiB'));
        d.append(title,text('aside',table.columns.join(', ')));
        for (const rule of table.rules) {
          const line=text('div','', 'line');
          const info=text('div','', 'info');
          info.append(text('code',rule.name,'local'),text('small',rule.kind+(rule.limit?' · limit '+rule.limit:'')+' · offline.rt:'+rule.line));
          line.append(info,text('span',rule.rows+' unique · '+rule.matches+' matched'));
          d.append(line);
        }
        if (table.local) d.append(text('aside',table.local+' local or untracked rows'));
        const button=text('button','Browse '+name);
        button.onclick=()=>{
          el('sql').value='SELECT * FROM '+name+' LIMIT 25';
          query().then(()=>el('sql').scrollIntoView({block:'nearest'}));
        };
        d.append(button);
        schema.append(d);
      }
      schema.append(text('small','Each row counts once under its first matching rule. Expand a query result for all matches.'));
    });
  }
  function clear() {
    generation++;
    schema.replaceChildren();
    output.replaceChildren();
    el('sql').value='';
    el('path').value='';
    el('availability').replaceChildren();
    el('notice').textContent='';
    timeline.replaceChildren();
  }
  el('reload').onclick=load;
  el('execute').onclick=query;
  el('check').onclick=()=>run(async active=>{
    const result=el('availability');
    result.replaceChildren();
    const route=await api.explainRoute(el('path').value);
    if (!active()) return;
    result.append(text('aside',[route.route,route.status,route.reason].filter(Boolean).join(' · '),
      route.available_locally?'local':'warn'));
    for (const pin of route.pins || []) result.append(text('aside',pin.rule+' · offline.rt:'+pin.line+
      (pin.pinned?' · pinned':' · unpinned')));
    if (route.suggestion) result.append(text('aside',route.suggestion));
  });
  const command=(fn,success)=>run(async active=>{
    await fn();
    if (active()) el('notice').textContent=success;
  });
  for (const button of controls.querySelectorAll('[data-mode]')) {
    button.onclick=()=>command(()=>api.setNetwork(button.dataset.mode),'Network mode applied across this origin.');
  }
  el('pause').onclick=()=>command(()=>api.pauseSync(!state.paused),'Sync setting updated.');
  el('now').onclick=()=>command(()=>api.syncNow(),'Sync complete.');
  el('rebuild').onclick=()=>{
    if (confirm('Replace the local replica and clear subscriptions? Queued or failed writes block this action.'))
      command(()=>api.resetReplica(),'Replica rebuilt from a fresh snapshot.');
  };
  function draw(filter) {
    if (filter==='Timeline') drawTimeline();
    if (filter==='Network') {
      for (const button of controls.querySelectorAll('[data-mode]'))
        button.setAttribute('aria-pressed',String(button.dataset.mode===state.network));
      el('pause').textContent=state.paused?'Resume sync':'Pause sync';
    }
    if (state.replica==='Cleared' || state.replica==='Locked') clear();
  }
  return {draw,load,clear};
}
