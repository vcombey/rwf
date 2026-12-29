# Enforce PostgreSQL RLS on a dedicated sync role over trigger notifications

[ADR 0014](0014-eager-views-and-refresh-predicates.md) updates the eager selection and invalidation design below.

Every table in the **Sync scope** must have row security enabled and a SELECT policy applicable to the restricted, non-owner role `rwf_sync`. Migrations grant SELECT on exactly the projected columns. RWF checks the PostgreSQL catalog during generation and checks effective column privileges and active row security again at sync time. The server sets the role and the viewer ID locally inside a read-only transaction. Ordinary routes continue to use the application role.

RWF uses the existing trigger log in `rwf_runtime.change_notifications` to detect expired cursors. The first implementation reevaluates each viewer’s selection on HTTP pull and compares projected rows with the client’s known keys and revisions. The notification payload stays on the server.

## Considered options

- Logical replication through `pgoutput` can supply ordered changes to a separate synchronization service. It requires a logical replication setup and slot monitoring. A shared stream still needs a mechanism to compute each viewer’s authorized window, including rows that leave a JOIN or a LIMIT.
- Relying on application WHERE clauses alone would duplicate authorization checks in each slice. A missing predicate could expose another user’s data.

## Consequences

- RLS and column grants control access. The developer chooses volume and dependencies in `offline.rt`. An RLS-bounded table can use `eager = all`.
- PostgreSQL evaluates joins and limits with its own indexes. Only changed projected rows and removed keys travel back to the client. The client sends its current key and revision inventory on each delta.
- Omitting a Visitor parameter does not imply a public result. A policy on any dependency can still read the viewer ID. Sharing results between accounts requires an explicit guarantee of public visibility.
- This implementation has no measured concurrency target. Selective invalidation and shared public subscriptions remain future optimizations. A WAL-backed change feed could be introduced behind the same application configuration.
