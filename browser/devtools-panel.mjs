// Keep the inspector outside <body> so HTMX and Auto Refresh leave it in place.
import {views} from './devtools-views.mjs';
import {style} from './devtools-style.mjs';
import {icon} from './devtools-icons.mjs';

function positionBadge(host, badge, toggle, restoreSize) {
  const key='rwf.devtools.position';
  const fraction=(value,range)=>Math.max(0,Math.min(1,value/Math.max(1,range)));
  function place(x,y) {
    host.style.setProperty('--x',x*100+'%');
    host.style.setProperty('--y',y);
    host.toggleAttribute('data-below',y<.5);
  }
  function save() {
    try { localStorage.setItem(key,JSON.stringify(position)); } catch { /* Document only. */ }
  }
  // Fractions of the available travel keep the badge in bounds as its label or viewport changes.
  let position=[0,1];
  try {
    const saved=JSON.parse(localStorage.getItem(key));
    if (Array.isArray(saved) && saved.length===2 && saved.every(n=>Number.isFinite(n) && n>=0 && n<=1))
      position=saved;
  } catch { /* Use the bottom left. */ }
  place(...position);
  function move(left,top) {
    const box=host.getBoundingClientRect();
    position=[fraction(left-box.left,box.width-badge.offsetWidth),fraction(top-box.top,box.height-badge.offsetHeight)];
    place(...position);
  }
  let drag, suppressClick=false;
  badge.onpointerdown=e=>{
    if (!e.isPrimary || e.button!==0) return;
    const box=badge.getBoundingClientRect();
    drag={id:e.pointerId,x:e.clientX,y:e.clientY,left:box.left,top:box.top,start:position};
    suppressClick=false;
    badge.setPointerCapture(e.pointerId);
  };
  badge.onpointermove=e=>{
    if (e.pointerId!==drag?.id) return;
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
    if (!suppressClick) {
      if (Math.hypot(dx,dy)<5) return;
      restoreSize();
      suppressClick=true;
    }
    move(drag.left+dx,drag.top+dy);
  };
  badge.onpointerup=e=>{
    if (e.pointerId!==drag?.id) return;
    if (suppressClick) save();
    else if (e.pointerType==='touch') {
      // A browser may omit the synthesized click immediately after a swipe.
      suppressClick=true;
      toggle();
    }
    drag=null;
  };
  badge.onlostpointercapture=badge.onpointercancel=e=>{
    if (e.pointerId!==drag?.id) return;
    position=drag.start;
    place(...position);
    drag=null;
  };
  badge.onclick=e=>{if (!suppressClick || e.detail===0) toggle()};
  badge.onkeydown=e=>{
    const delta={ArrowLeft:[-24,0],ArrowRight:[24,0],ArrowUp:[0,-24],ArrowDown:[0,24]}[e.key];
    if (drag || e.altKey || e.ctrlKey || e.metaKey || (!delta && e.key!=='Home')) return;
    e.preventDefault();
    e.stopPropagation();
    if (delta) {
      const box=badge.getBoundingClientRect();
      restoreSize();
      move(box.left+delta[0],box.top+delta[1]);
    } else {
      position=[0,1];
      place(...position);
    }
    save();
  };
}

export function mount(state, history, api) {
  const host=document.createElement('rwf-devtools');
  const root=host.attachShadow({mode:'open'});
  const el=id=>root.getElementById(id);
  const set=(id,value)=>{el(id).textContent=value};
  const tool=(id,name,symbol=id)=>`<button id="${id}" title="${name}" aria-label="${name}">${icon(symbol)}</button>`;
  const tabs=['Timeline','Events','Database','Network'];
  const filters=['All','Routes','Sync','Outbox','Issues'];
  const modes=[
    ['online','network','Online','Normal connection'],
    ['slow','slow','Slow network','+750 ms per request'],
    ['offline','offline','Offline','Drop requests'],
    ['unavailable','server','Server unavailable','HTTP 503']
  ];
  root.innerHTML=`
    <style>${style}</style>
    <section id="panel" role="region" aria-label="RWF inspector" hidden>
      <header>
        <span class="brand">${icon('orbit')}<b>RWF</b> DevTools</span>
        <span id="net"></span>
        ${tool('theme','Use light theme','sun')}
        ${tool('expand','Expand inspector')}${tool('close','Close inspector')}
      </header>
      <nav id="tabs" aria-label="Inspector views">
        ${tabs.map(name=>`<button data-tab="${name}">${icon(name.toLowerCase())}${name}</button>`).join('')}
      </nav>
      <div id="timeline" class="view"></div>
      <div id="events" hidden>
        <nav id="filters" aria-label="Filter events">
          ${filters.map(name=>`<button>${name}</button>`).join('')}
        </nav>
        <div id="scope" hidden><button id="reset" aria-label="Show all events"><span></span>${icon('close')}</button></div>
        <div id="list" class="view"></div>
        <div class="toolbar">
          <small id="count"></small>
          <button id="clear">${icon('clear')}Clear</button>
          <button id="save">${icon('save')}Export JSONL</button>
        </div>
      </div>
      <div id="database" class="view" hidden>
        <div class="heading"><h2>Replica</h2><small id="size"></small>${tool('reload','Refresh counts','sync')}</div>
        <div id="schema"></div>
        <div id="pins"></div>
        <div class="group">
          <h2>Local route</h2>
          <div id="probe"><input id="path" aria-label="Local route" placeholder="/path" autocomplete="off"><button id="check">Check GET</button></div>
          <div id="availability"></div>
        </div>
        <div class="group">
          <h2>SQL editor</h2>
          <textarea id="sql" aria-label="Read-only SQL" spellcheck="false" placeholder="SELECT * FROM articles LIMIT 10"></textarea>
          <div class="pair"><small>Read only · 100 rows max</small><button id="execute" class="primary">${icon('play')}Run SELECT</button></div>
          <div id="result"></div>
        </div>
      </div>
      <div id="controls" class="view" hidden>
        <div class="group">
          <h2>Connection</h2>
          <p>Applies to all tabs on this origin, including after reload.</p>
          <div class="modes">
            ${modes.map(([mode,symbol,label,note])=>`<button data-mode="${mode}" aria-label="${mode==='slow'?'Slow +750 ms':mode==='unavailable'?'Server 503':label}">
              ${icon(symbol)}<span>${label}</span><small>${note}</small><i></i>
            </button>`).join('')}
          </div>
        </div>
        <div class="group">
          <h2>Reconciliation</h2>
          <p id="sync-note"></p>
          <div class="pair"><button id="pause">${icon('pause')}<span></span></button><button id="now">${icon('sync')}Sync now</button></div>
        </div>
        <div class="group pair">
          <div><h2>Reset local data</h2><p id="reset-note"></p></div>
          <button id="rebuild">Reset replica</button>
        </div>
      </div>
      <div id="notice" role="status"></div>
      <footer>
        <button id="db-status" title="Inspect replica">${icon('database')}<span></span></button>
        <button id="sync-status" title="View sync events">${icon('sync')}<span></span></button>
        <button id="write-status" title="View outbox">${icon('outbox')}<span></span></button>
        <button id="issues" title="View issues">${icon('issues')}<span></span></button>
      </footer>
    </section>
    <button id="badge" aria-label="RWF DevTools" aria-controls="panel" aria-expanded="false"
      title="Drag or use arrow keys to move · Home to reset">
      ${icon('orbit')}<b>RWF</b><span id="label"></span>
    </button>`;
  const themeKey='rwf.devtools.theme';
  function setTheme(theme) {
    host.dataset.theme=theme;
    const light=theme==='light';
    const button=el('theme');
    button.title=light?'Use dark theme':'Use light theme';
    button.setAttribute('aria-label',button.title);
    button.innerHTML=icon(light?'moon':'sun');
  }
  try {
    if (localStorage.getItem(themeKey)==='light') setTheme('light');
  } catch { /* Storage may be disabled. Keep the dark default. */ }
  el('theme').onclick=()=>{
    setTheme(host.dataset.theme==='light'?'dark':'light');
    try { localStorage.setItem(themeKey,host.dataset.theme); } catch { /* Document only. */ }
  };
  document.documentElement.append(host);
  const list=el('list'), panel=el('panel');
  let view='Timeline',filter='All',frame,scope;
  const extra=views(root,state,api,row);
  function show(open) {
    panel.hidden=!open;
    if (!open) extra.clear();
    else if (view==='Database') extra.load();
    el('badge').setAttribute('aria-expanded',String(open));
    // Reopening after an offline edit must expose current control states immediately.
    if (frame) cancelAnimationFrame(frame);
    draw();
    el(open?'close':'badge').focus();
  }
  positionBadge(host,el('badge'),()=>show(panel.hidden),()=>{
    if (!panel.hidden && panel.classList.contains('wide')) setWide(false);
  });
  el('close').onclick=()=>show(false);
  el('expand').onclick=()=>setWide(!panel.classList.contains('wide'));
  function setWide(wide) {
    panel.classList.toggle('wide',wide);
    const label=wide?'Restore inspector':'Expand inspector';
    el('expand').title=label;
    el('expand').setAttribute('aria-label',label);
    el('expand').innerHTML=icon(wide?'shrink':'expand');
  }
  root.addEventListener('keydown',event=>{
    if (event.key==='Escape' && !panel.hidden) {
      event.stopPropagation();
      show(false);
    }
  });
  el('clear').onclick=()=>{scope=undefined; api.clear()};
  el('save').onclick=()=>{
    const link=document.createElement('a');
    link.href=URL.createObjectURL(new Blob(history.map(e=>JSON.stringify(e)+'\n'),{type:'application/x-ndjson'}));
    link.download='rwf-trace.jsonl';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),1000);
  };
  const nav=[...el('tabs').children], options=[...el('filters').children];
  function select(name,category='All',focus) {
    if (view!==name) extra.clear();
    view=name;
    filter=category;
    scope=focus;
    list.scrollTop=0;
    if (view==='Database') extra.load();
    update();
  }
  for (const button of nav) button.onclick=()=>select(button.dataset.tab);
  for (const button of options) button.onclick=()=>select('Events',button.textContent);
  el('reset').onclick=()=>{select('Events'); options[0].focus()};
  el('db-status').onclick=()=>select('Database');
  el('sync-status').onclick=()=>select('Events','Sync');
  el('write-status').onclick=()=>select('Events','Outbox');
  el('issues').onclick=()=>select('Events','Issues');
  function issue(e) {
    return e.status>=400 || /\.(warning|error|retry|auth|conflict|rejected|fallback)$/.test(e.event_name);
  }
  function explain(e) {
    switch (e.event_name) {
      case 'rwf.route.fallback': return e.reason==='outbox_pending'
        ? 'Skipped the network to keep queued edits in order.'
        : 'The server request did not complete successfully. RWF tried the local route.';
      case 'rwf.route.render': return 'The Wasm route ran against PGlite. The HTMX response can have a different status after a redirect.';
      case 'rwf.outbox.queued': return 'Saved to IndexedDB. Waiting for the server to accept this change.';
      case 'rwf.outbox.accepted': return 'The server accepted the replay. A snapshot will reconcile local IDs and timestamps.';
      case 'rwf.outbox.conflict': return 'The server refused a stale edit. Its request stays in the outbox for review.';
      case 'rwf.sync.apply': return e.endpoint==='delta'?'Applied the changes since the previous sync.':'Rebuilt the local tables from a server snapshot.';
      case 'rwf.sync.retry': return 'Reconciliation stopped during '+e.stage+'. The worker will retry automatically.';
      case 'rwf.sync.auth': return 'The session changed or expired. Replay is paused.';
      case 'rwf.live.patch': return 'Auto Refresh applied HTML from the server over WebSocket.';
    }
  }
  function row(e) {
    const item=document.createElement('details');
    item.dataset.seq=e.seq;
    item.innerHTML='<summary><span class="tag"></span><div class="info"><code></code><small></small></div><time></time></summary><pre></pre>';
    const tag=item.querySelector('.tag');
    tag.textContent=e.source;
    tag.classList.add(issue(e)?'warn':e.source);
    item.querySelector('code').textContent=e.event_name.slice(4)+(e.status?' · '+e.status:'');
    const info=[e.method,e.route || e.endpoint,e.reason || e.trigger,e.outbox_id?'#'+e.outbox_id:'',
      e.retry_ms?'retry in '+e.retry_ms+' ms':'',e.duration_ms!=null?e.duration_ms+' ms':'',
      e.upserts!=null?'+'+e.upserts+' / −'+e.removals:''].filter(Boolean);
    item.querySelector('small').textContent=e.message || info.join(' ');
    item.querySelector('time').textContent=e.at.slice(11,19);
    const text=explain(e);
    if (text) {
      const help=document.createElement('aside');
      help.textContent=text;
      item.querySelector('pre').before(help);
    }
    if (e.trace_id || e.sync_id) {
      const links=document.createElement('div');
      links.className='links';
      for (const [key,label] of [['trace_id','Follow action'],['sync_id','Follow sync']]) {
        if (!e[key]) continue;
        const button=document.createElement('button');
        button.textContent=label;
        button.onclick=()=>{
          item.open=false;
          select('Events','All',{key,id:e[key]});
          requestAnimationFrame(()=>el('reset').focus());
        };
        links.append(button);
      }
      item.querySelector('pre').before(links);
    }
    item.querySelector('pre').textContent=JSON.stringify(e,null,2);
    return item;
  }
  function status(id,label,warning=false) {
    const button=el(id);
    button.querySelector('span').textContent=label;
    button.classList.toggle('warn',warning);
  }
  function draw() {
    frame=null;
    const {pending,failed,replica,last_route:last}=state;
    const unavailable=['Unavailable','Locked'].includes(replica);
    const offline=state.network!=='online' || !state.online;
    host.dataset.signal=failed || unavailable?'error':pending || offline || state.paused?'busy':'ok';
    const connection=state.network==='online'?(state.online?'Online':'Offline'):
      ({offline:'Offline',slow:'Slow',unavailable:'503'})[state.network]+' · Sim';
    set('label',failed?failed+' failed':pending?pending+' pending':offline?connection:state.paused?'Paused':unavailable?replica:
      last?.source==='local'?'Local':'Server');
    if (panel.hidden) return;
    set('net',connection);
    el('net').classList.toggle('warn',offline);
    const disabled=replica==='Disabled';
    for (const button of nav) {
      button.hidden=disabled && ['Database','Network'].includes(button.dataset.tab);
      button.setAttribute('aria-pressed',String(view===button.dataset.tab));
    }
    for (const id of ['db-status','sync-status','write-status']) el(id).hidden=disabled;
    status('db-status','PGlite '+replica.toLowerCase(),unavailable);
    status('sync-status',state.paused?'Paused':state.sync==='Current'?'Synced':state.sync,state.sync==='Retrying');
    status('write-status',failed?failed+' failed':pending+' queued',failed>0);
    el('write-status').title=failed?failed+' failed, '+pending+' queued':'View outbox';
    const issues=history.filter(issue).length;
    status('issues',String(issues),issues>0);
    el('issues').setAttribute('aria-label','View issues ('+issues+')');
    for (const name of tabs) el(name==='Network'?'controls':name.toLowerCase()).hidden=view!==name;
    extra.draw(view);
    if (view!=='Events') {
      list.replaceChildren();
      return;
    }
    if (!history.length) scope=undefined;
    el('scope').hidden=!scope;
    if (scope) el('reset').querySelector('span').textContent=(scope.key==='sync_id'?'Sync ':'Action ')+scope.id.slice(0,8);
    for (const button of options) button.setAttribute('aria-pressed',String(!scope && filter===button.textContent));
    const entries=history.filter(e=>scope?e[scope.key]===scope.id:filter==='All' || (filter==='Issues'?issue(e):
      filter==='Routes'?/^rwf\.(route|live)\./.test(e.event_name):
      filter==='Sync'?/^rwf\.(sync|replica)\./.test(e.event_name):e.event_name.startsWith('rwf.outbox.')));
    set('count',entries.length+' / '+history.length+' events · UTC');
    // Keep expanded entries and keyboard focus intact while events arrive.
    const top=list.scrollTop, height=list.scrollHeight;
    if (!entries.length) { list.innerHTML='<p>No matching events</p>'; return; }
    const visible=new Set(entries.map(e=>String(e.seq)));
    for (const item of [...list.children]) if (!visible.has(item.dataset.seq)) item.remove();
    let next=list.firstElementChild;
    for (const e of entries.reverse()) {
      if (next?.dataset.seq===String(e.seq)) next=next.nextElementSibling;
      else list.insertBefore(row(e),next);
    }
    if (top) list.scrollTop=top+list.scrollHeight-height;
  }
  function update() { if (!frame) frame=requestAnimationFrame(draw); }
  draw();
  return {update};
}
