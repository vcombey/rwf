import {layoutKeys, sharedOutlet, updateElement} from './rwf-layout.mjs';
import morphdom from './morphdom.mjs';
const inspect = null;

const scopes = new Map();
const subscriptions = new Map();
const requests = new Map();
const pageUrls = new WeakMap();
let socket;
let reconnectTimer;
let delay = 250;
let generation = 0;
let suspended = false;
let recovering = false;

function localUrl(value) {
  let url;
  try { url = new URL(value, location.href); } catch { return null; }
  if (url.origin !== location.origin || !/^https?:$/.test(url.protocol)) return null;
  url.hash = '';
  return url.href;
}

function patch(scope, html) {
  let {target, kind} = scope;
  let next, getNodeKey;
  if (kind === 'page') {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    if (doc.documentElement.dataset.rwfRoot !== document.documentElement.dataset.rwfRoot) {
      location.replace(location.href);
      return;
    }
    document.title = doc.title;
    next = doc.body;
    if (doc.documentElement.hasAttribute('data-rwf-root')) {
      const outlet = sharedOutlet(target, next);
      if (outlet) ({current: target, next} = outlet);
      getNodeKey = layoutKeys(target, next);
    }
  } else {
    const template = document.createElement('template');
    template.innerHTML = html;
    if (kind === 'outer') {
      next = template.content.getElementById(target.id);
      if (!next) throw new Error('Auto Refresh response is missing target ' + target.id);
    } else {
      next = target.cloneNode(false);
      next.append(template.content);
    }
  }
  next.querySelectorAll('script').forEach(node => node.remove());
  morphdom(target, next, {
    childrenOnly: target !== scope.target,
    getNodeKey,
    onBeforeElUpdated(from, to) {
      // A preserved HTMX fragment owns its contents between refreshes of its parent.
      if (from !== target && from.id && from.id === to.id && to.matches('[hx-preserve], [data-hx-preserve]')) return false;
      if (from.isEqualNode(to) || !updateElement(from, to, Boolean(getNodeKey))) return false;
      // A nested subscription owns its rendered content while its source is stable.
      const nested = scopes.get(from);
      if (from !== target && nested?.kind === 'outer' && from.id === to.id) return false;
      return true;
    },
    onBeforeElChildrenUpdated(from, to) {
      const nested = scopes.get(from);
      return from === target || nested?.kind !== 'inner';
    },
  });
  window.htmx?.process(target);
  target.dispatchEvent(new CustomEvent('rwf:refresh', {bubbles: true}));
  scan();
}

function unsubscribe(scope) {
  clearTimeout(scope.retry);
  scope.retry = null;
  if (!scope.id) return;
  if (socket?.readyState === WebSocket.OPEN) socket.send('-' + scope.id);
  subscriptions.delete(scope.id);
  scope.id = null;
}

function subscribe(scope) {
  if (scope.id || scope.retry || scope.rejected || socket?.readyState !== WebSocket.OPEN) return;
  const id = String(generation + 1);
  // Normally an unchanged subscription is silent. After a recovery GET, ask
  // for a render to confirm acceptance, even if the snapshot hasn't changed.
  const snapshot = !scope.awaitingConfirmation && /^[0-9a-f]{64}$/.test(scope.snapshot) ? scope.snapshot : '-';
  const command = ['+' + id, scope.token, snapshot].join('\n');
  if (subscriptions.size >= 256) {
    if (!scope.limited) scope.target.dispatchEvent(new CustomEvent('rwf:refresh-error', {
      bubbles: true, detail: new Error('Auto Refresh subscription exceeds the connection or URL limit'),
    }));
    scope.limited = true;
    return;
  }
  scope.limited = false;
  generation++;
  scope.id = id;
  subscriptions.set(id, scope);
  socket.send(command);
}

async function recover(scope) {
  // The socket keeps the cookies from its handshake. Get fresh markers and
  // wait for any Set-Cookie on the response before opening its replacement.
  if (scope.awaitingConfirmation) {
    unsubscribe(scope);
    scope.rejected = true;
    scope.target.dispatchEvent(new CustomEvent('rwf:refresh-error', {
      bubbles: true, detail: new Error('Auto Refresh subscription rejected after reconnect'),
    }));
    return;
  }
  recovering = true;
  disconnect();
  try {
    await window.htmx.ajax('GET', location.href, {target: document.body, swap: 'innerHTML', replace: 'true'});
  } catch (error) {
    document.body.dispatchEvent(new CustomEvent('rwf:refresh-error', {bubbles: true, detail: error}));
  } finally {
    recovering = false;
    scan();
    for (const fresh of scopes.values()) fresh.awaitingConfirmation = true;
  }
}

function receive(data) {
  const first = data.indexOf('\n'), second = data.indexOf('\n', first + 1);
  if (first < 0 || second < 0) return;
  const scope = subscriptions.get(data.slice(0, first));
  if (!scope || !scope.target.isConnected || (scope.kind === 'page' && localUrl(location.href) !== scope.url)) return;
  const status = data.slice(first + 1, second);
  if (status === 'auth' || status === 'expired' || (status === 'gone' && scope.kind === 'page')) {
    recover(scope);
    return;
  }
  if (status === 'gone') {
    scope.target.removeAttribute('data-rwf-refresh');
    scope.target.removeAttribute('data-rwf-subscription');
    scope.target.replaceChildren();
    scan();
    return;
  }
  if (status !== 'retry') {
    try {
      if (!scope.awaitingConfirmation || scope.snapshot !== status) {
        patch(scope, data.slice(second + 1));
        inspect?.('live.patch',{source:'network'});
      }
      scope.awaitingConfirmation = false;
      scope.snapshot = status;
      scope.delay = 250;
      return;
    } catch (error) {
      scope.target.dispatchEvent(new CustomEvent('rwf:refresh-error', {bubbles: true, detail: error}));
      scope.snapshot = '';
    }
  }
  unsubscribe(scope);
  scope.delay = Math.min(15000, (scope.delay || 250) * 2);
  scope.retry = setTimeout(() => { scope.retry = null; scan(); }, scope.delay);
}

let simulatedOutage=false;
if (inspect) window.addEventListener('rwf:network',({detail})=>{
  simulatedOutage=['offline','unavailable'].includes(detail);
  if (simulatedOutage) disconnect();
  else scan();
});
function connect() {
  if (simulatedOutage || suspended || recovering || socket || reconnectTimer || !scopes.size) return;
  const url = new URL('/_rwf/live', location.href);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  const current = new WebSocket(url, 'rwf3');
  inspect?.('live.connect',{source:'network'});
  socket = current;
  current.onopen = () => {
    if (socket === current) {
      inspect?.('live.open',{source:'network'});
      delay = 250;
      scan();
    }
  };
  current.onmessage = ({data}) => { if (socket === current) receive(data); };
  current.onclose = () => {
    if (socket !== current) return;
    inspect?.('live.retry',{source:'network',retry_ms:delay});
    disconnect();
    reconnectTimer = setTimeout(() => { reconnectTimer = null; connect(); }, delay);
    delay = Math.min(15000, delay * 2);
  };
}

function disconnect() {
  clearTimeout(reconnectTimer);
  reconnectTimer = null;
  const previous = socket;
  socket = null;
  if (previous) inspect?.('live.close',{source:'network'});
  for (const scope of scopes.values()) unsubscribe(scope);
  previous?.close();
}

const markerSelector = '[data-rwf-subscription]';

function scan() {
  const seen = new Set();
  for (const marker of document.querySelectorAll(markerSelector)) {
    if (marker.closest('[hx-disable], [data-hx-disable]')) continue;
    const page = marker.matches('meta[name="rwf-auto-refresh"]');
    const inner = marker.matches('meta[name="rwf-refresh-contents"]');
    const kind = page ? 'page' : inner ? 'inner' : 'outer';
    const target = page ? document.body : inner ? marker.parentElement : marker;
    if (!target || (!page && (!target.id || document.getElementById(target.id) !== target))) continue;
    const token = marker.dataset.rwfSubscription;
    if (!/^[0-9a-f]{64}$/.test(token)) continue;
    let scope = scopes.get(target);
    if (page) {
      if (!pageUrls.has(marker)) pageUrls.set(marker, localUrl(location.href));
      if (pageUrls.get(marker) !== localUrl(location.href)) continue;
    }
    seen.add(target);
    if (!scope || scope.kind !== kind || scope.token !== token) {
      if (scope) unsubscribe(scope);
      scope = {target, kind, url: localUrl(location.href), token};
      scopes.set(target, scope);
    }
    if (scope.marker !== marker || scope.markedHash !== marker.dataset.rwfSnapshot) {
      scope.marker = marker;
      scope.snapshot = scope.markedHash = marker.dataset.rwfSnapshot;
    }

  }
  for (const [target, scope] of scopes) {
    if (!seen.has(target)) { unsubscribe(scope); scopes.delete(target); }
  }
  if (!scopes.size) return disconnect();
  connect();
  for (const scope of scopes.values()) {
    if (![...requests.values()].some(request => request.has(scope.target))) subscribe(scope);
  }
}

// An HTMX swap can replace an entire scope or mutate a child of its nearest
// live owner. Retire those generations before a stale frame can reach the DOM.
document.addEventListener('htmx:beforeSend', ({detail: {xhr, target, elt}}) => {
  if (!(target instanceof Element)) return;
  if (elt === target && elt.matches('form[hx-swap="none"]')) return;
  const affected = new Set();
  for (let node = target; node; node = node.parentElement) {
    if (scopes.has(node)) { affected.add(node); break; }
  }
  for (const scope of scopes.values()) {
    if (target.contains(scope.target)) affected.add(scope.target);
    if (affected.has(scope.target)) unsubscribe(scope);
  }
  requests.set(xhr, affected);
  xhr.addEventListener('loadend', () => { requests.delete(xhr); scan(); }, {once: true});
});

new MutationObserver(records => {
  const containsMarker = node => node.nodeType === 1 && (node.matches(markerSelector) || node.querySelector(markerSelector));
  if (records.some(r => r.type === 'attributes' || [...r.addedNodes, ...r.removedNodes].some(containsMarker))) scan();
}).observe(document.documentElement, {
  childList: true, subtree: true, attributes: true,
  attributeFilter: ['name', 'id', 'data-rwf-refresh', 'data-rwf-subscription', 'hx-disable', 'data-hx-disable'],
});
for (const event of ['htmx:afterSwap', 'htmx:historyRestore']) document.addEventListener(event, scan);
window.addEventListener('pagehide', () => { suspended = true; disconnect(); });
window.addEventListener('pageshow', () => { suspended = false; scan(); });
scan();
