# RWF DevTools

Run `rwf start` or `rwf dev` and open an HTML page on localhost. Click **RWF**
at the bottom left or focus the button with Tab and press Enter. If it covers
a control, drag it with a mouse or finger, or use the arrow keys while the
button has focus. Home returns it to the bottom left. The browser remembers
the position for this origin when storage is available. Escape closes the panel
when focus is inside it. The panel runs in the page, including the offline
shell. It needs no extension. The panel defaults to dark even on a light
desktop. Use the sun or moon in the header to switch themes. The browser
remembers the choice for this origin when local storage is available.
On larger screens, use the expand button beside Close for more space.
`rwf build` omits the inspector modules and row provenance.

## Read the panel

The header reports the browser's network hint. **Server** and **Local**
describe the last route response. A green indicator alone cannot tell you
whether the server answered. A page may render locally while a separate
request checks the server. With no `offline.rt`, PGlite stays disabled.

| View | What to look for |
| --- | --- |
| Timeline | The latest action opens first. On a fresh page the timeline shows document loading, Wasm startup and initial sync. |
| Events | Filter individual records by Routes, Sync, Outbox or Issues. Export the entire history or clear it. |
| Database | Inspect projected tables and rules, run a read-only query or probe a local GET |
| Network | Simulate a connection, pause reconciliation, sync once or reset the replica |

Bars compare each duration to the longest measured step in that action.
Durations can overlap. A request and its immediate response share a line
in **Timeline**. Expand it to inspect both JSON records. The bottom status
bar links to PGlite, sync cycles, queued writes and issues.

In **Events**, use **Follow action** to isolate one route and
its queued write by `trace_id`. On a replay event, **Follow sync** switches
to the reconciliation cycle that sent it, grouped by `sync_id`. Select any
filter or dismiss the active ID to leave this view.

**Events → Sync** shows the last server projection in the JSON of
`rwf.sync.apply`. Local edits can change the current PGlite rows until the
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

## Find out why a row is local

**Database** reads PGlite on demand. **Refresh counts** rereads the current
rows and the disk space occupied by projected tables and indexes. This size
excludes the browser cache, runtime and outbox. The pin budget applies
separately to each parameter.

During a dev sync, the inspector links each row to its PostgreSQL view in
the migration and to matching on-demand rules in `offline.rt`. These rules
run under the same restricted role. The
revision includes rule membership so an unchanged article can gain or lose
a reason during a delta. The inspector assigns each row to its first
matching rule for the **unique** count. **Matched** counts include overlaps.
Rows created locally can lack a server rule until reconciliation. The rule
names, line numbers and counts refer to the current plan and the last
successful server projection.

For Journal, enter `/article/test-window-60` after seeding the window
fixtures. **Check GET** runs the actual Wasm route in a read-only local
transaction. It does not navigate or pin the URL. A local 404 cannot prove
whether the server has a matching row. Visit the URL online and wait for
sync. Expand **articles** to see how `visited_article` adds the extra row.

Use **Run SELECT** or Ctrl/Command+Enter to inspect the row and all matching rules.

```sql
SELECT title, slug FROM articles WHERE slug = 'test-window-60'
```

The editor accepts one projected table, a column list, `*` or `count(*)`,
an optional equality predicate with a string, integer or boolean, one
`ORDER BY` column and a `LIMIT` of 1–100 (default 25). It compiles the
selection against the manifest and binds the literal as a parameter.
The panel displays real local values. Closing it clears the results.
The trace export and MCP tools exclude SQL and row values.

## Reproduce a network problem

Select **Offline**, **Slow +750 ms** or **Server 503**. The simulator acts on
subsequent same-origin requests handled by the Service Worker and on the
replica worker's sync and replay attempts. Cached assets remain available.
Offline and 503 also disconnect RWF Auto Refresh. This leaves other origins,
in-flight requests and the OS connection alone. The mode survives reloads
and is shared across tabs on this origin. Return to **Online** when finished.

**Pause sync** affects automatic reconciliation in the current replica worker.
**Sync now** runs one cycle even while paused. A fresh worker resumes normal
operation. **Reset replica** asks for confirmation, refuses queued and failed
writes, and replaces the projection and pins from a fresh snapshot in one
transaction. A failed download leaves the existing replica available.

## Agent API

All methods below live on `window.rwfDevtools`. For asynchronous operations
wait for `rwf:offline-ready` or check `health().replica === 'Ready'`.

| Call | Result |
| --- | --- |
| `actions()`, `explainLastAction(trace_id?)` | Timelines including retries, related cycles and the write outcome. A partial timeline has no retained start. |
| `explainSync(sync_id?)` | One cycle and its trigger. Omit the ID for the latest. |
| `health()` | Replica, live connection, simulated network, pending and failed counts, and performance warnings |
| `await explainRoute(path)` | Local GET availability, HTTP status, applicable on-demand rules and pin state |
| `await database()` | Aggregate projection metadata, sizes and counts |
| `await query(sql)` | Local values and row provenance. Keep this output private. |
| `await pendingWrites()` | Pending and quarantined requests with route templates and diagnostic IDs |
| `await setNetwork(mode)` | Use `online`, `offline`, `slow` or `unavailable`. Online triggers sync unless paused. |
| `await pauseSync(boolean)`, `await syncNow()` | Control reconciliation |
| `await resetReplica()` | Rebuild with the same write protection as the panel. The programmatic call skips the confirmation dialog. |

**Issues** includes `rwf.diagnostic.warning` for three sync starts in 500 ms,
eight consecutive empty deltas, a full snapshot after one accepted replay,
startup over two seconds, or a slower local GET than the previous successful
server GET for the same route template. These are investigation prompts.
Different rows, network delays and simulated failures can affect timings.

## Optional MCP server and Playwright helpers

From the repository root, install the optional tools with Node.js 20+.

```sh
npm ci --prefix devtools --ignore-scripts
devtools/node_modules/.bin/playwright install chromium --only-shell
node devtools/mcp.mjs http://127.0.0.1:8000/
```

Configure the last command as a stdio server in an MCP client using the
absolute path to `devtools/mcp.mjs`. It opens its own temporary Chromium
profile on the given loopback HTTP URL. For an interactive session, install
full Playwright Chromium and append `--headed` on your own display.
The agent sees only this session. Use the page API for a different test tab.

The seven read-only tools are `rwf_health`, `rwf_trace`, `rwf_database`,
`rwf_pending_writes`, `rwf_explain_action`, `rwf_explain_sync` and
`rwf_explain_route`. The last one requires a relative `path` beginning with
`/`. The two ID lookups accept `trace_id` and `sync_id` respectively.
There is no SQL, arbitrary JavaScript or simulation command over MCP.

For a signed-in Playwright page showing an article, use the test helper.

```js
import {rwfTest} from './devtools/playwright.mjs';
const rwf = rwfTest(page);
await rwf.offline();
await page.locator('form[action$="/favorite"]').evaluate(form => form.requestSubmit());
await rwf.expectLocalResponse('/article/{slug}/favorite');
await rwf.expectPendingWrites(1);
await rwf.online();
await rwf.expectSynced();
await rwf.expectPendingWrites(0);
await rwf.expectNoConflicts();
```

Call `rwf.mark()` before another action to ignore earlier responses.
Run `node devtools/badge.test.mjs http://127.0.0.1:8000` against your local
preview to check pointer, touch and keyboard movement of the RWF button.
The [Journal integration test](../devtools/journal.test.mjs) also exercises
pause, manual sync, rejection of unsafe queries and recovery from an outage.
