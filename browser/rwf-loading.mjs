// The server supplies one inert template per linked destination view. A partial
// swap can introduce new links or select just part of the response (hx-select).
const views = new Map();
const selector = 'template[data-rwf-view]';
let active;

function remember(root) {
  for (const template of root.querySelectorAll(selector)) {
    const key = template.dataset.rwfView;
    if (template.lang === document.documentElement.lang) views.set(key, template.content);
  }
}

function collect() {
  const keys = new Set();
  for (const link of document.querySelectorAll('a[data-rwf-loading]')) keys.add(link.dataset.rwfLoading);
  const seen = new Set();
  for (const template of document.querySelectorAll(selector)) {
    const key = template.dataset.rwfView;
    if (!keys.has(key) || seen.has(key) || template.lang !== document.documentElement.lang) template.remove();
    else seen.add(key);
  }
  remember(document);
  for (const key of views.keys()) if (!keys.has(key)) views.delete(key);
}

// Keep the original nodes (including unsaved values) until HTMX takes its
// history snapshot. The link that dispatched the request must stay connected.
function show(view) {
  const page = Array.from(document.querySelectorAll('[data-rwf-page]'));
  if (!page.length) return;
  const previous = page.map(node => node.getAttribute('style'));
  const fragment = view.cloneNode(true);
  const nodes = Array.from(fragment.childNodes);
  for (const node of page) node.style.setProperty('display', 'none', 'important');
  page[0].before(fragment);
  return () => {
    for (const node of nodes) node.remove();
    page.forEach((node, i) => {
      if (previous[i] === null) node.removeAttribute('style');
      else node.setAttribute('style', previous[i]);
    });
  };
}

function finish(request) {
  if (!request || request !== active) return;
  clearTimeout(request.timer);
  request.restore?.();
  active = undefined;
}

function cancel() {
  if (!active) return;
  const request = active;
  request.config.rwfSuperseded = true;
  finish(request);
  request.xhr.abort();
}

export function installLoading() {
  collect();
  document.addEventListener('htmx:beforeSend', ({detail}) => {
    const {boosted, elt, requestConfig, target, xhr} = detail;
    if (!boosted || target !== document.body || requestConfig.verb !== 'get' || !(elt instanceof HTMLAnchorElement)) return;
    cancel();
    const view = views.get(elt.dataset.rwfLoading);
    if (!view) return;
    const request = {xhr, config: requestConfig};
    active = request;
    request.timer = setTimeout(() => {
      if (active === request) request.restore = show(view);
    }, 150);
    xhr.addEventListener('loadend', () => finish(request), {once: true});
  });
  document.addEventListener('htmx:beforeOnLoad', event => {
    const {requestConfig, xhr} = event.detail;
    if (requestConfig.rwfSuperseded) event.preventDefault();
    if (active?.xhr === xhr) finish(active);
  });
  document.addEventListener('htmx:beforeSwap', ({detail}) => {
    if (detail.target === document.body || !detail.shouldSwap || !detail.serverResponse?.includes('data-rwf-view=')) return;
    const fragment = document.createElement('template');
    fragment.innerHTML = detail.serverResponse;
    remember(fragment.content);
  });
  for (const name of ['htmx:afterSwap', 'htmx:historyRestore', 'rwf:refresh']) {
    document.addEventListener(name, collect);
  }
  window.addEventListener('popstate', cancel, true);
  window.addEventListener('pagehide', cancel);
}
