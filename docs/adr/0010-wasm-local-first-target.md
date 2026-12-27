# Compile offline-capable routes to WebAssembly over PGlite for online-first fallback

RWF compiles **Offline-capable routes** to a `wasm32-unknown-unknown` module with `rustc` and runs their real HTML views, layouts, form validation, and PostgreSQL `sql!` statements against a browser-hosted PGlite **Browser replica**. Online requests continue to hit the verified Rattle server; the browser runtime acts as a warm replica that takes over during **Offline fallback** and replays queued mutations against the server on reconnect.

This conditionally amends item 48 of [DESIGN.md](../../DESIGN.md): applications without any **Offline-capable route** remain pure Rattle plus JavaScript with no `rustc`, `wasm32`, or PGlite dependency, mirroring how `oauth::` keeps native C dependencies conditional.

## Considered Options

- **Rattle MIR to WebAssembly backend**: preserves a single compiler pipeline, but Rattle's compiler and standard library target Linux x86-64 only; building a Wasm backend, allocator, async runtime, and JS/Wasm ABI from scratch is disproportionate.
- **Syntax-level CRUD transpilation to JavaScript** (as in IHP's experimental `local-ihp-rebased` branch): avoids a Wasm build, but restricts offline code to a narrow CRUD subset and cannot execute arbitrary HTML views, layouts, validation rules, or PostgreSQL queries.
- **Local-first-always execution** (browser always authoritative, server only syncs): avoids online round-trips, but forfeits executing online requests on the Rattle-verified server binary and complicates server-side authorization and uniqueness guarantees.

## Consequences

- The server x86-64 binary remains verified by Rattle (`app.verdict.*`), while the browser Wasm module compiles the stripped Rust view of the same `#![dialect(Rattle)]` sources via `rustc` without a binary Wasm proof; `rustc` and PGlite are explicit trust assumptions for offline execution.
- Opt-in routes are checked at generation time to forbid server-only capabilities (`oauth::`, host I/O, secrets) and to ensure every `sql!` table and column is covered by the application's **Sync scope**.
