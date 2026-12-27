# Replay offline writes as idempotent HTTP actions with derived keys

During **Offline fallback**, **Offline-capable routes** execute write actions against the **Browser replica** and record the original HTTP request in the **Mutation outbox** within the same PGlite transaction. On reconnect, the browser replays each queued request in FIFO order against the real server route with its `Idempotency-Key` header, checked atomically inside the server's PostgreSQL transaction via `rwf_runtime.idempotency_keys` scoped to `(scope_user, key)`.

To keep created IDs and slugs identical between offline execution and server replay without rewriting queued URLs or bodies, RWF provides a deterministic `request_uuid(label)` helper derived from `(scope_user, idempotency_key, label)` (falling back to a random UUID when no `Idempotency-Key` is sent).

## Considered Options

- **Push PGlite row diffs directly to PostgreSQL**: avoids replaying HTTP actions, but bypasses server-side OpenAPI validation, business rules, authorization predicates, and verified Rattle policies.
- **Temporary-ID remapping table in the outbox**: lets server `IDENTITY` / `gen_random_uuid()` assign IDs on replay, but requires fragile URL, form, and JSON payload rewriting across chained offline mutations.

## Consequences

- Online `POST`/`PUT`/`DELETE` forms targeting **Offline-capable routes** also send an `Idempotency-Key` so a mid-flight network drop cannot duplicate a mutation when replayed from the **Mutation outbox**.
- Chainable offline creates must use `request_uuid(label)` (or another client-stable key) rather than server-only `IDENTITY`/`SERIAL` columns.
- Server-side `409`/`412`/`422`/`404` rejections quarantine the failing outbox entry and emit a DOM event rather than silently dropping user edits; `401`/`403` pauses replay until re-authentication.
