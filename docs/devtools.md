# RWF DevTools

Run `rwf dev` and open an HTML page on localhost. Click **RWF** at the bottom
left or focus the button with Tab and press Enter. Escape closes the panel
when focus is inside it. The panel runs in the page, including the offline
shell. It needs no extension. `rwf build` omits both inspector modules.

## Read the panel

The header reports the browser's network hint. **Server** and **Local**
describe the last route response. A green indicator alone cannot tell you
whether the server answered. A page may render locally while a separate
request checks the server. With no `offline.rt`, PGlite stays disabled.

| Filter | What to look for |
| --- | --- |
| Routes | Document loads, HTMX requests, fallback reasons, local renders and WebSocket refreshes |
| Sync | Replica startup, session checks, snapshot and delta requests, local application and retry delays |
| Outbox | Durable writes, HTTP replay, accepted writes, conflicts and rejections |
| Issues | Failed requests, local fallback, retry, authentication and conflict events |

Expand a row for its JSON. Use **Follow action** to isolate one route and
its queued write by `trace_id`. On a replay event, **Follow sync** switches
to the reconciliation cycle that sent it, grouped by `sync_id`. Select any
filter or dismiss the active ID to leave this view.

**Last sync** counts rows in the most recent
server projection. Local edits can change the current PGlite rows until the
next reconciliation. **Clear** clears the document's event history. It
leaves the replica, queued writes and the browser console alone.
**Export JSONL** downloads the entire retained history, including events
outside the selected filter.

## Trace one action

1. Open Journal, wait for `rwf.replica.ready`, disconnect the network and
   change a favorite. Find `rwf.route.start` for `/article/{slug}/favorite`.
2. Match `trace_id` on `rwf.route.fallback`, `rwf.route.render`,
   `rwf.outbox.queued` and `rwf.route.response`. A local 200 or 204 only
   confirms the local result. A redirect can have a different status in
   the Wasm handler and the HTMX response.
3. Reconnect. Find `rwf.outbox.request` and `rwf.outbox.response` with that
   same `trace_id`. Check the outcome. An accepted write can trigger a full
   snapshot. A 409 or 412 leaves a failed entry for conflict review. A
   temporary failure leaves the write queued. A session mismatch pauses replay.
4. Follow `sync_id` through the worker's `rwf.sync.request`,
   `rwf.sync.response`, `rwf.sync.apply` and `rwf.sync.complete`.
   Inspect `trigger` to distinguish initial load, timer, reconnect, visibility,
   HTMX settle and mutation. A `rwf.sync.retry` contains the failing stage
   and the next retry delay. Look for the preceding HTTP status or network error.
5. For a server response, match `request_id` to the server's
   `http.response` on stderr. The operation names for reconciliation are
   `rwf.offline.viewer`, `rwf.sync.snapshot` and `rwf.sync.delta`.
   Browser-only responses lack a server request ID.

## Read from an agent

Use the console or evaluate the following in a browser test.

```js
const {state, events} = await page.evaluate(() => window.rwfDevtools.snapshot());
const write = events.findLast(e => e.event_name === 'rwf.outbox.queued');
if (write) console.log(events.filter(e => e.trace_id === write.trace_id));
```

For sessions spanning reloads and multiple tabs, attach a Playwright listener
before opening the page. A shared worker emits one event to several tabs.
Deduplicate by `event_id`. Each document has a fresh `tab_id` and increasing
`seq`. Times are UTC and durations are in milliseconds.

```js
const seen = new Set();
context.on('console', message => {
  const line = message.text();
  if (!line.startsWith('{"event_name":"rwf.')) return;
  const event = JSON.parse(line);
  if (seen.has(event.event_id)) return;
  seen.add(event.event_id);
  process.stdout.write(line + '\n');
});
```

Page code can also listen to `window.addEventListener('rwf:trace', handler)`
and read `event.detail`. The console and panel use the same records. The
inspector retains the latest 250 events in memory per document. A diagnostic
trace ID also travels with a queued development write so replay can be
correlated after a reload. No log collector receives these events.

The inspector records route templates, counters, timings and diagnostic IDs.
It omits raw paths, query strings, cookies, CSRF tokens, idempotency keys,
request bodies and row values. Application logs are separate. Inspect
exports before sharing them since route and table names describe the app.

To exercise the full flow in a disposable Journal database, run the
[Journal browser test](../examples/journal/README.md) with `RWF_TRACE=1`.
Pipe stdout to a JSONL file. Test progress goes to stderr.
