// Back and forward bypass hx-sync. Cancel the outstanding page link first.
window.addEventListener('popstate', () => window.htmx.trigger(document.body, 'htmx:abort'), true);
