import {icon} from './devtools-icons.mjs';

const text=(tag,content,cls)=>{
  const node=document.createElement(tag);
  node.textContent=content;
  if (cls) node.className=cls;
  return node;
};

// Coalesce only adjacent pairs in this action. Never match across retries,
// sync cycles or outbox entries. Each raw record remains inspectable.
function timelineRows(steps) {
  const rows=[];
  for (const e of steps) {
    const before=rows.at(-1)?.event;
    if (before?.event_name.endsWith('.request') && /\.(response|error)$/.test(e.event_name) &&
        before.event_name===e.event_name.replace(/\.(response|error)$/,'.request') &&
        before.endpoint===e.endpoint &&
        before.sync_id===e.sync_id && before.outbox_id===e.outbox_id) {
      rows.pop();
      rows.push({event:e,request:before});
    } else rows.push({event:e});
  }
  return rows;
}

function stepLabel(e,request) {
  const operation={viewer:'Session',snapshot:'Snapshot',delta:'Delta'}[e.endpoint];
  if (request && e.status>=200 && e.status<300) return ({
    viewer:'Session checked',snapshot:'Snapshot downloaded',delta:'Delta downloaded',replay:'Saved edit sent'
  })[e.endpoint] || 'Response received';
  return ({
    'rwf.route.document':'Page received from server',
    'rwf.route.cold':'Page restored offline',
    'rwf.replica.start':'Opening replica',
    'rwf.replica.identity':'Session identified',
    'rwf.replica.shell':'Offline assets ready',
    'rwf.replica.wasm':'Wasm routes ready',
    'rwf.replica.open':'PGlite opened',
    'rwf.replica.ready':'Replica ready',
    'rwf.replica.error':'Replica unavailable',
    'rwf.sync.error':operation+' request failed',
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
    'rwf.sync.start':'Reconciliation · '+(({init:'initial load',resume:'resumed',reconnect:'reconnected',
      settle:'navigation',queued:'queued edit',visible:'tab visible'})[e.trigger] || e.trigger || 'sync'),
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
  // Preserve disclosure state, keyboard focus and the user's scroll position
  // when a replay appends steps to an existing action.
  function drawTimeline() {
    const groups=api.actions();
    const events=api.snapshot().events;
    const doc=events.find(e=>['rwf.route.document','rwf.route.cold'].includes(e.event_name));
    if (doc) {
      const first=events.find(e=>e.event_name==='rwf.sync.start');
      const steps=events.filter(e=>e===doc || e.event_name.startsWith('rwf.replica.') ||
        (first && e.sync_id===first.sync_id && e.event_name.startsWith('rwf.sync.')));
      groups.push({method:'GET',route:doc.route,trace_id:doc.event_id,outcome:doc.source,steps,document:true});
    }
    const visible=new Set(groups.map(action=>action.trace_id));
    for (const child of [...timeline.children]) if (!visible.has(child.dataset.id)) child.remove();
    if (!groups.length) {
      timeline.append(text('p','Open a link or submit a form to trace an action.','empty'));
      return;
    }
    let next=timeline.firstElementChild;
    for (const action of groups) {
      let item=next;
      if (item?.dataset.id===action.trace_id) next=next.nextElementSibling;
      else {
        item=document.createElement('details');
        item.className='action';
        item.dataset.id=action.trace_id;
        item.innerHTML='<summary><div class="info"><div class="route"><b></b><code></code></div><small></small></div><span class="outcome"></span></summary><div class="steps"></div>';
        item.open=action===groups[0] && !timeline.querySelector('.action[open]');
        timeline.insertBefore(item,next);
      }
      const {steps,outcome}=action;
      const title=item.firstElementChild;
      title.querySelector('b').textContent=action.method || '';
      title.querySelector('code').textContent=action.route || 'Restored action';
      const response=steps.find(e=>e.event_name==='rwf.route.response');
      const source=response?.source==='local'?'Local':'Server';
      const meta=[steps[0].at.slice(11,19)+' UTC',action.document?'Page load':action.partial?'Partial trace':'',
        steps.length+(steps.length===1?' event':' events'),response?source+' '+response.duration_ms+' ms':''];
      title.querySelector('small').textContent=meta.filter(Boolean).join(' · ');
      const result=title.querySelector('.outcome');
      const failed=['error','conflict','rejected'].includes(outcome);
      result.className='outcome '+(failed?'warn':outcome);
      result.innerHTML=icon(failed?'issues':outcome==='accepted'?'check':outcome==='queued'?'outbox':
        outcome==='local'?'local':outcome==='network'?'server':'timeline');
      result.append(text('span',outcome==='network'?'Server':outcome));
      function fill() {
        if (!item.open) return;
        const body=item.lastElementChild;
        const rows=timelineRows(steps);
        const ids=new Set(rows.map(({event})=>event.event_id));
        for (const child of [...body.children]) if (!ids.has(child.dataset.id)) child.remove();
        const longest=Math.max(1,...steps.map(e=>e.duration_ms||0));
        let cursor=body.firstElementChild;
        for (const {event:e,request} of rows) {
          let step=cursor;
          if (step?.dataset.id===e.event_id) cursor=cursor.nextElementSibling;
          else {
            step=row(e);
            step.dataset.id=e.event_id;
            if (request) {
              const raw=step.querySelector('pre');
              raw.textContent=JSON.stringify({request,response:e},null,2);
            }
            const summary=step.firstElementChild;
            const mark=summary.querySelector('.tag');
            mark.classList.toggle('warn',e.status>=400 || /\.(error|retry|conflict|rejected)$/.test(e.event_name));
            const symbol=({
              'rwf.route.fallback':'offline','rwf.route.response':'arrow','rwf.outbox.accepted':'check',
              'rwf.replica.open':'database','rwf.replica.ready':'check','rwf.sync.apply':'database',
              'rwf.sync.complete':'check','rwf.outbox.response':'outbox'
            })[e.event_name];
            mark.classList.toggle('success',symbol==='check');
            mark.innerHTML=icon(mark.classList.contains('warn')?'issues':symbol || (e.source==='network'?'server':e.source));
            if (e.event_name==='rwf.sync.start') step.classList.add('phase');
            mark.title=e.source;
            mark.setAttribute('aria-label',e.source);
            const label=summary.querySelector('.info');
            label.replaceChildren(text('span',stepLabel(e,request),'step'));
            if (e.status) label.append(text('code',e.status,e.status>=400?'warn':''));
            const elapsed=summary.querySelector('time');
            elapsed.title=e.at;
            elapsed.textContent=e.duration_ms==null?'':e.duration_ms+' ms';
            elapsed.before(text('i','','bar'));
            body.insertBefore(step,cursor);
          }
          if (e.duration_ms!=null) step.querySelector('.bar').style.setProperty('--width',100*e.duration_ms/longest+'%');
        }
      }
      item.ontoggle=fill;
      fill();
    }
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
        for (const rule of rules) d.append(text('aside',rule.name+(rule.line?' · '+(rule.file||'offline.rt')+':'+rule.line:''),'local'));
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
      el('size').textContent=Math.ceil(data.bytes/1024)+' KiB with indexes';
      el('pins').textContent=pins?'Pins per parameter · '+pins:'';
      schema.replaceChildren();
      for (const [name,table] of Object.entries(data.tables)) {
        const d=document.createElement('details');
        const title=text('summary','');
        title.innerHTML=icon('table');
        title.append(text('code',name,'info'),text('small',table.rows+' rows'),text('small',Math.ceil(table.bytes/1024)+' KiB'));
        const inner=text('div','','table-info');
        d.append(title,inner);
        const cols=text('details','','columns');
        cols.append(text('summary',table.columns.length+' columns'),text('code',table.columns.join(', ')));
        const button=text('button','Browse '+name);
        button.onclick=()=>{
          el('sql').value='SELECT * FROM '+name+' LIMIT 25';
          query().then(()=>el('sql').scrollIntoView({block:'center'}));
        };
        const tools=text('div','','pair');
        tools.append(cols,button);
        inner.append(tools);
        const headings=text('div','','rule headings');
        headings.append(text('span','Download rule'),text('span','Unique'),text('span','Matched'));
        inner.append(headings);
        for (const rule of table.rules) {
          const line=text('div','','rule');
          const info=text('div','','info');
          info.append(text('code',rule.name),text('small',rule.kind.replaceAll('_',' ')+(rule.limit?' · limit '+rule.limit:'')+(rule.line?' · '+(rule.file||'offline.rt')+':'+rule.line:'')));
          line.append(info,text('span',rule.rows),text('span',rule.matches));
          inner.append(line);
        }
        if (table.local) inner.append(text('aside',table.local+' local or untracked rows'));
        inner.append(text('p','Unique counts each row under its first matching rule.'));
        schema.append(d);
      }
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
    el('size').textContent='';
    el('pins').textContent='';
  }
  el('reload').onclick=load;
  el('execute').onclick=query;
  el('sql').onkeydown=event=>{
    if ((event.ctrlKey || event.metaKey) && event.key==='Enter') query();
  };
  el('path').onkeydown=event=>{ if (event.key==='Enter') el('check').click(); };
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
      el('pause').innerHTML=state.paused?icon('play')+'Resume sync':icon('pause')+'Pause sync';
      el('sync-note').textContent=state.paused?'Paused. Run a single cycle or resume automatic sync.':'Automatic sync is on. Edits replay when connected.';
      const blocked=state.pending || state.failed;
      el('reset-note').textContent=blocked?'Resolve pending and failed edits first.':'Replace local rows and pins with a fresh snapshot.';
      el('rebuild').disabled=!!blocked;
    }
    if (filter==='Database' && ['Cleared','Locked'].includes(state.replica)) clear();
  }
  return {draw,load,clear};
}
