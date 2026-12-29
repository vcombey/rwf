# Use PostgreSQL views and require refresh predicates for eager sync

**Accepted design for eager sync.** Application authors define the rows to keep in the **Browser replica** with ordinary PostgreSQL views. Each eager view requires an application-defined `should_refresh` **Refresh predicate** that decides whether a batch of committed changes can affect its result for a viewer. Recomputing every viewer's entire **Sync scope** on each write is too expensive to use as the default strategy.

## View contract

Application migrations create ordinary PostgreSQL views in the `offline` schema. RWF discovers them in the PostgreSQL catalog after migrations. Each eager view `offline.<name>` supplies the rows and all projected columns for the corresponding `public.<name>` table. For example, `offline.users` returns `id, username, bio, image`. Its output defines the eager projection without a duplicate `sync_table!` declaration. RWF still checks the projection against the independently granted column privileges of `rwf_sync`.

Every projection includes the entire primary key of its source table, including both `user_id` and `article_id` for `article_favorites`. The browser uses that identity to apply updates and deletions. Projected values must come unchanged from the corresponding source row. A computed value such as `upper(username) AS username` is invalid even though its name and type match the source column. SQL expressions can still determine which rows qualify.

The application selects all required parent rows explicitly in SQL. RWF checks referential integrity and reports missing parents without extending the selection. For example, if the replica includes an article's `author_id`, the application must include the referenced profile in `offline.users`. A foreign key alone never authorizes or requests a download.

RWF uses PostgreSQL's catalog to follow dependencies between views. When a view's result changes for a viewer, RWF automatically checks the dependent views for that viewer, even if none of their own base rows changed. This applies transitively. The application does not have to repeat those dependencies in its predicates.

## Shared invalidation

Auto Refresh and eager sync use one invalidation engine for committed changes, typed change batches and predicate evaluation. Each page or eager view supplies its own pure, synchronous `should_refresh`. It can inspect the batch and context captured during the last successful render or selection. It cannot issue SQL, perform I/O or depend on mutable external state.

An eager predicate can use the parts of the previous result it needs, such as the article IDs in the viewer's selection. Retain only the necessary context for that viewer. For an ordinary batch, evaluate the predicate before dispatching a GET or querying the eager view. A change to a comment can affect the replica without affecting the page currently open.

## Consequences

- Developers can query and compose the selections directly in PostgreSQL. The server supplies the authenticated viewer within the transaction. Preserve the role, column grants and row policies in [ADR 0013](0013-rls-and-trigger-sync-engine.md) throughout the view chain. PostgreSQL [security invoker views](https://www.postgresql.org/docs/15/sql-createview.html) require version 15 or later.
- A negative decision on direct changes can skip the read only if dependencies are also unchanged. When an article leaves the latest 50, its comments can disappear for an anonymous reader and remain for its author, whose selection also includes their own articles.
- A predicate cannot grant access or suppress recovery after lost changes. Recheck authorization and reconcile when the previous result can no longer be trusted.
- Defer an application-facing subscription key API. An application can capture an article ID for its own predicate without declaring an index for routing changes. The cost of evaluating predicates across many subscribers still needs measurement.
- Standard PostgreSQL is the only required database infrastructure for this design. Incremental view maintenance extensions and external stream processors remain optional optimizations. See the [IVM investigation](../ivm.md).

## Validation and recovery

- Reject an unprovable projection, including any branch of a set operation. Check the analyzed PostgreSQL rewrite tree, including the source relation and column number. Unsupported expressions fail closed.
- Reject duplicate primary keys in the selected rows during sync, even when both rows have the same revision. Never choose a winner.
- Keep generating the PGlite tables and their projected constraints from the PostgreSQL catalog. The browser applies a delta in one transaction with deferred foreign keys.
- Run the static checks in `rwf db check`. Exercise the projected constraints with anonymous fixture data in its disposable cluster. A build checks the schema without loading the production dataset.

Each view has a sibling application module `eager/<name>.rt` with `pub fn should_refresh(previous: &SyncContext, changes: &[Change<db::Row>]) -> bool`. The server binds the viewer, requested pins and browser revisions to a bounded in-memory notification position. A missing position, changed pins or a gap forces a full comparison. Database sequence IDs are lookup keys and retention hints only. A transaction can commit after another transaction with a higher ID.

Existing on-demand selectors still supply requested keys via the transaction-local `rwf.requested` setting. Their routing API is unchanged. Applications using the previous declaration format can migrate all eager tables together.
