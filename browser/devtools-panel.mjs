// A shadow root outside <body> keeps the inspector independent of HTMX swaps,
// Auto Refresh, the application's stylesheet and the HTML history cache.
import {views} from './devtools-views.mjs';
export function mount(state, history, api) {
  const host = document.createElement('rwf-devtools');
  const root = host.attachShadow({mode:'open'});
  root.innerHTML = `
    <style>
      :host{all:initial;position:fixed;left:14px;bottom:14px;z-index:2147483647;
        color:#f4f5f8;font:13px/1.45 system-ui,sans-serif;color-scheme:dark;direction:ltr}
      *{box-sizing:border-box} [hidden]{display:none!important}
      button,summary{cursor:pointer;color:inherit;font:inherit}
      button{border:0;background:transparent;padding:5px 8px;border-radius:6px}
      button:hover,button[aria-pressed=true]{color:white;background:#323740}
      :focus-visible{outline:2px solid #85ddc6;outline-offset:1px}
      button#badge,section{background:#16191e;border:1px solid #40454c;box-shadow:0 6px 24px #0003}
      #badge{display:flex;align-items:center;gap:8px;padding:8px 13px;border-radius:24px;
        font-weight:650;font-size:12px;letter-spacing:.03em}
      #badge:before{content:"";height:8px;width:8px;border-radius:50%;background:var(--dot)}
      #badge:hover{border-color:var(--dot)}
      #label{font-weight:500;letter-spacing:0;border-left:1px solid #444b57;padding-left:9px}
      section{display:flex;flex-direction:column;width:min(425px,calc(100vw - 28px));
        max-height:min(595px,calc(100dvh - 82px));border-radius:16px;overflow:auto;margin-bottom:10px}
      header,footer,nav,summary,.line{display:flex;align-items:center;gap:5px}
      header{padding:10px 12px 8px 16px;font-weight:650;font-size:14px}
      #net{margin-left:auto;font-size:12px;font-weight:500;color:var(--dot)}
      #close{line-height:1;font-size:19px}
      #stats{display:grid;grid-template-columns:repeat(3,1fr);padding:4px 16px 10px;gap:8px}
      small{display:block;color:#aab1bf;font-size:11px;font-weight:450}
      strong{font-size:13px;font-weight:550}
      .line{padding:7px 16px;border-top:1px solid #313741;color:#bcc4ce;font-size:12px}
      #last{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      nav{padding:6px 8px;color:#c1c6d1;border-top:1px solid #313741;font-size:12px}
      #scope,.links{display:flex;gap:6px;padding:0 12px 8px;font-size:12px}
      #scope button,.links button{color:#abceff;background:#263142}
      #scope button:hover,.links button:hover{background:#37465e}
      #list,.view{background:#101216;overflow:auto;min-height:110px;height:285px;overscroll-behavior:contain}
      #tabs{gap:4px;flex-wrap:wrap}
      #tabs button{flex:1;background:#242a33;font-weight:550}
      #tabs button[aria-pressed=true],#controls button[aria-pressed=true]{color:#8cf0cd;background:#193932}
      nav{flex-wrap:wrap;gap:2px}
      #timeline details details{margin-left:14px;border-left:2px solid #324153}
      #timeline b{font-size:12px;text-transform:capitalize}
      #controls,#database{padding:10px 12px}
      .view button{background:#242d38;margin:3px 2px;font-size:12px}
      .view button:hover{background:#37465e}
      .view aside,#notice{overflow-wrap:anywhere;padding:7px 8px}
      #notice{color:#ffcb83;font-size:12px}
      #notice:empty{display:none}
      textarea,input{display:block;width:100%;margin:5px 0 4px;background:#1a1f26;color:#c7e4ff;
        border:1px solid #424e5c;padding:8px;resize:vertical;font:12px/1.5 monospace;border-radius:6px}
      textarea{min-height:58px}
      #probe{display:flex;align-items:center;gap:4px} #probe button{white-space:nowrap}
      #timeline>details>details summary{padding:7px 10px}
      #timeline .step{font:12px system-ui}
      #timeline .elapsed{font-size:11px;color:#bcc4ce}
      #rebuild{color:#ffae9f}
      details{border-top:1px solid #252b34}
      summary{padding:9px 13px;gap:8px;list-style:none}
      summary::-webkit-details-marker{display:none}
      summary:hover,details[open]{background:#1e232b}
      summary:after{content:"›";color:#939ba8} details[open]>summary:after{transform:rotate(90deg)}
      .tag{font-weight:600;font-size:11px;min-width:51px;color:#b5c3d4}
      .sync{color:#c6a9ff}.local{color:#6be1ba}.network{color:#8cbfff}.outbox{color:#ffcb83}.warn{color:#ff9e92}
      code,pre,time{font:11.5px/1.5 ui-monospace,monospace}
      code{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .info{min-width:0;flex:1}
      time{color:#aab1bf;font-size:10px}
      pre{margin:0;padding:0 13px 10px;white-space:pre-wrap;overflow-wrap:anywhere;color:#c5cad6}
      footer{padding:7px 9px;border-top:1px solid #313741;font-size:12px}
      footer small{margin:0 auto 0 6px}
      p{text-align:center;color:#aab1bf;padding:16px}
      aside{font-size:12px;padding:0 13px 10px;color:#d4d8de}
    </style>
    <section id="panel" role="region" aria-label="RWF inspector" hidden>
      <header>RWF DevTools<span id="net"></span><button id="close" aria-label="Close inspector">×</button></header>
      <div id="stats">
        <div><small>PGlite</small><strong id="replica"></strong></div>
        <div><small>Reconciliation</small><strong id="sync"></strong></div>
        <div><small>Outbox</small><strong id="pending"></strong></div>
      </div>
      <div class="line"><code id="last"></code></div>
      <div class="line" id="rows"></div>
      <nav id="tabs" aria-label="Inspect">
        <button>Timeline</button><button>Database</button><button>Network</button>
      </nav>
      <nav aria-label="Filter events">
        <button>All</button><button>Routes</button><button>Sync</button><button>Outbox</button><button>Issues</button>
      </nav>
      <div id="scope" hidden><button id="reset" aria-label="Show all events"></button></div>
      <div id="list"></div>
      <div id="timeline" class="view" hidden></div>
      <div id="database" class="view" hidden>
        <div id="probe"><input id="path" aria-label="Local route" placeholder="/path" autocomplete="off"><button id="check">Check GET</button></div>
        <div id="availability"></div>
        <button id="reload">Refresh counts</button>
        <div id="schema"></div>
        <textarea id="sql" aria-label="Read-only SQL" spellcheck="false" placeholder="SELECT * FROM articles LIMIT 10"></textarea>
        <button id="execute">Run SELECT</button><small>Projected tables only · up to 100 rows</small>
        <div id="result"></div>
      </div>
      <div id="controls" class="view" hidden>
        <aside>Simulate requests across tabs and workers on this origin. The setting persists until you select Online.</aside>
        <button data-mode="online">Online</button><button data-mode="offline">Offline</button>
        <button data-mode="slow">Slow +750 ms</button><button data-mode="unavailable">Server 503</button>
        <aside>Pause automatic reconciliation or run a single cycle.</aside>
        <button id="pause">Pause sync</button><button id="now">Sync now</button>
        <aside>Replace local rows and pins with a fresh snapshot. Pending and failed writes block reset.</aside>
        <button id="rebuild">Reset replica</button>
      </div>
      <div id="notice" role="status"></div>
      <footer><small id="count"></small><button id="clear">Clear</button><button id="save">Export JSONL</button></footer>
    </section>
    <button id="badge" aria-label="RWF DevTools" aria-controls="panel" aria-expanded="false">RWF<span id="label"></span></button>`;
  document.documentElement.append(host);
  const el = id => root.getElementById(id);
  const set = (id,value) => { el(id).textContent=value; };
  const list = el('list');
  let filter = 'Timeline', frame, scope;
  const extra=views(root,state,api,row);
  function show(open) {
    el('panel').hidden = !open;
    if (!open) extra.clear();
    else if (filter==='Database') extra.load();
    el('badge').setAttribute('aria-expanded',String(open));
    update();
    el(open?'close':'badge').focus();
  }
  el('badge').onclick = () => show(el('panel').hidden);
  el('close').onclick = () => show(false);
  root.addEventListener('keydown',event => { if (event.key==='Escape') show(false); });
  el('clear').onclick = () => { scope=undefined; extra.clear(); api.clear(); };
  el('save').onclick = () => {
    const link=document.createElement('a');
    link.href=URL.createObjectURL(new Blob(history.map(e=>JSON.stringify(e)+'\n'),{type:'application/x-ndjson'}));
    link.download='rwf-trace.jsonl';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),1000);
  };
  const buttons = [...root.querySelectorAll('nav button')];
  function select(category, focus) {
    extra.clear();
    filter=category;
    scope=focus;
    list.scrollTop=0;
    if (category==='Database') extra.load();
    update();
  }
  for (const button of buttons) button.onclick=()=>select(button.textContent);
  el('reset').onclick=()=>{ select('All'); buttons.find(b=>b.textContent==='All').focus(); };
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
          select('All',{key,id:e[key]});
          requestAnimationFrame(()=>el('reset').focus());
        };
        links.append(button);
      }
      item.querySelector('pre').before(links);
    }
    item.querySelector('pre').textContent=JSON.stringify(e,null,2);
    return item;
  }
  function draw() {
    frame=null;
    const {pending,failed,replica,last_route:last}=state;
    const alert=failed || ['Unavailable','Locked'].includes(replica);
    const simulated=state.network!=='online';
    host.style.setProperty('--dot',alert?'#ff9e92':pending || !state.online || simulated || state.paused?'#ffcb83':'#6be1ba');
    set('label',failed?failed+' failed':pending?pending+' pending':simulated?'Sim · '+state.network:state.paused?'Paused':!state.online?'Offline':alert?replica:
      last?.source==='local'?'Local':'Server');
    if (el('panel').hidden) return;
    set('net',simulated?'Sim · '+state.network:state.online?'Online':'Offline');
    set('replica',replica);
    set('sync',state.paused?'Paused':state.sync);
    set('pending',pending+' queued'+(failed?' · '+failed+' failed':''));
    set('last',last?[last.source==='local'?'Local':'Server',last.method,last.route,last.status].filter(Boolean).join('  '):'Opening…');
    const tables=Object.entries(state.tables);
    el('rows').hidden=!tables.length;
    set('rows','Last sync · '+tables.map(([name,count])=>name.replace(/^article_/,'')+' '+count).join(' · '));
    if (!history.length) scope=undefined;
    for (const id of ['database','controls']) {
      const label=id==='database'?'Database':'Network';
      buttons.find(b=>b.textContent===label).hidden=state.replica==='Disabled';
    }
    el('scope').hidden=!scope;
    if (scope) set('reset',(scope.key==='sync_id'?'Sync ':'Action ')+scope.id.slice(0,8)+'  ×');
    for (const button of buttons) button.setAttribute('aria-pressed',String(!scope && filter===button.textContent));
    el('timeline').hidden=filter!=='Timeline';
    el('database').hidden=filter!=='Database';
    el('controls').hidden=filter!=='Network';
    list.hidden=['Timeline','Database','Network'].includes(filter);
    extra.draw(filter);
    if (list.hidden) {
      list.replaceChildren();
      set('count',history.length+' events · UTC');
      return;
    }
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
