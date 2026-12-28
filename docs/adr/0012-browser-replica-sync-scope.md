# Derive the browser replica schema from PostgreSQL catalog and sync scope

The **Browser replica** does not run raw application `migrations/*.sql`. Instead, the RWF generator queries the PostgreSQL catalog and filters it through the application's declarative **Sync scope** to emit a browser-specific DDL containing only allow-listed tables and columns, compatible constraints and indexes, and pure SQL functions referenced by **Offline-capable routes**, stamped with a `schema_hash`.

Incremental synchronization uses a two-stage protocol on `/_rwf/sync` backed by `rwf_runtime.change_notifications` (`epoch` + `change_id` cursor): the server projects only allow-listed columns and evaluates the viewer's row filter on every change, sending `upsert` when a row is in scope and `delete(pk)` when deleted or moved out of scope, falling back to `resync_required` after database restarts or cursor lag.

## Considered Options

- **Run raw `migrations/*.sql` inside PGlite**: fails as soon as a synced table excludes a `NOT NULL` sensitive column without a default (such as `users.password_hash`) and leaks private schema structure to the browser.
- **Maintain a handwritten browser schema file**: duplicates migrations and invites drift between server PostgreSQL and PGlite.

## Consequences

- Every `sql!` query inside an **Offline-capable route** is verified at generation time to reference only tables and columns present in the **Sync scope**, and never secret columns or auth tables.
- When `schema_hash` changes across deployments, the browser rebuilds the **Browser replica** from a fresh snapshot after draining or preserving pending **Mutation outbox** entries.
