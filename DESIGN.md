# RWF design decisions

The numbers below identify the 55 items in the 20 December 2026 design review.
This file records the public contract, each Rattle-specific choice and its cost.
A test path names the regression check. The review contains 39 implemented changes, 11 retained choices, a cardinality check and four initially deferred items. The first compatibility corpus now covers item 31. The limits below are part of the contract.

## Application structure

- **01, 02, 03, 05, 08.** The application owns its routes, domain rules and views. The framework owns the entry point, dispatcher, server, codecs, generator and browser protocol. The source explorer exports the tracked application alone. A directory creates an inline Rattle module containing file modules, so imports use real paths without a handwritten registry. Routes keep operation-based module names to support path parameters and hyphens. The source map preserves file names. A file and folder sharing a module, or a root shadowing a runtime module, fail generation. Check `tests/native.sh`, `tests/cli.sh` and `site/check.sh`.
- **04.** Journal uses `Source::Home` and `Source::Profile` for the feed. Choosing an author rules out the home-only tag and following filters. The profile tab is a named choice. These types belong to Journal. Check the profile and feed requests in `tests/native_host.sh`.
- **06, 44.** No implicit demo project. The launcher walks up to an OpenAPI document, or takes `--app`. All applications build to `app`, so renaming a checkout has no effect on deployment. PostgreSQL is opened when a database reference or a statement requires it. The optional `auth.rt` module supplies `login_url() -> Option<Url>`. Without a login destination the server returns 401. The application chooses a checked URL. See `examples/journal/auth.rt` and the disconnected starter test in `tests/native.sh`.
- **09, 53.** OpenAPI owns the HTTP contract. SQL-only records and view state stay out of it. Journal uses inferred rows for its feed, profile, comments and settings. Its local ArticleView includes the public ArticleDetails payload. Removing five unused internal schema names can affect clients that imported them independently of an operation. The same three operations remain available through the explicit MCP list. Check `examples/journal/openapi.yaml` and `tests/native_host.sh`.

## Choices specific to Rattle

- **13, 27, 34.** Keep a single `url!` and direct `html!`. Use `Format` and `RedirectOrJson` traits to select the response type. The HTML closure can load comments without issuing those queries for a JSON client. This ties the representation to the call site without an additional endpoint declaration. Check `tests/negative.sh` and `tests/native_host.sh`.
- **16, 22.** PostgreSQL prepares SQL. The generator infers result cardinality from the analyzed statement. A required missing row exits the action. `.optional()?` explicitly makes absence a business outcome. Conservative unknowns return a list. The driver checks cardinality before commit. See `tests/native_cardinality.rt`.
- **26.** Exclude secrets from generated form views. Keep the same typed action for HTML and JSON. Check the negative test for `LoginView.password`.
- **37.** Auto Refresh sends a bounded projection of change keys and can fall back to table invalidation. Avoid broadcasting row contents. The application still chooses which records matter. Check `tests/native_live.rt`.
- **43, 49, 52.** Keep the agent onboarding path and the manual path. Interactive simulations illustrate a property. Only actually verified specifications count as proofs. Fast offline tests may skip proofs, but no such executable starts a listener. The release and development build require both Bazel verdicts. Check `tests/cli.sh`, `tests/site.sh` and `tests/policies.sh`. The landing page links the three Journal functions to their specifications, proofs and CI checks.

## Contract identity

- **10–12, 14.** Constrained named scalars are private tuple types with checked constructors. Decoders and SQL column readers validate the domain. A direct database reference supplies common constraints. A stricter form can refine another schema without tightening stored values. Typed links require those same values. A plain string cannot construct a password. A checked constructor is a runtime check, not a machine-checked proof of the length predicate. Check `tests/urls.rt` and `tests/negative.tsv`.
- **11, 20.** Infer the identity of a direct SQL comparison or assignment from the analyzed PostgreSQL tree. Validated compatible foreign keys reuse the referenced type, including the session user. For expressions with no reliable origin, use the protocol type. Keep nulls from outer joins, literal NULL and NULLIF visible. PostgreSQL int8 maps to i64. A text array permits nullable elements unless an analyzed call to the built-in array_remove removes NULL. COALESCE keeps nullability when all its alternatives may be null. Arbitrary SQL function postconditions are outside this analysis. Check `tests/native.sh` and `tests/native_cardinality.rt`.

## Form processing

- **07, 23, 24.** A source token reader discovers public actions and optional hooks. An operation gets its own field enum. The catalog supplies the message enum, so a validator selects one key for both JSON and HTML. Only non-secret text fields reach the optional business hook. Normalize the selected value, then validate again before constructing the input. Keep the submitted non-secret text for feedback. Journal shares account lookups and draft rules under `model/`.
- **25.** A preflight uniqueness check does not reserve an account name. After an unsuccessful write, check both owners, excluding the current account for an update. If neither owner accounts for the conflict, preserve a database failure. See `tests/native_host.sh` for name and email feedback. The same test runs two independent clients concurrently and requires one redirect and one username conflict. It does not assume which request wins.

## SQL at the call site

- **07, 17–19.** A single literal in `sql!` carries value paths such as `{user.id}`. The generator binds them as protocol parameters in first-use order. SQL comments and strings do not introduce bindings. Explicit identifiers remain supported for internal probes. Journal needs none. A raw literal accepts quoted dotted aliases for nested records. `sql!(as ArticleView, ...)` constructs a local projection and reuses the public payload. PostgreSQL checks the SQL and Rattle checks construction. See `routes/article/_slug/get.rt` in Journal, `tests/negative.tsv`, `tests/formatting.sh` and `tests/native.sh`.

## Verification

- **42.** Journal calls a verified policy library. Zero, one and multiple deleted rows map to 404, 204 and 500. For updates they map to 404, 303 and 500. A zero-length trimmed draft field selects 422. The specification covers these decision functions. It assumes that the caller supplies the actual count or length. Run `tests/policies.sh` to verify all three and deliberately falsify each one. PostgreSQL and the runtime check the query bound before commit. Ownership, identity and path matching are covered by integration tests. See the application’s specs/policy.rt, specs/Lib.antt and proofs/Lib.antt. Incomplete proof sources and application modules that would replace the policy library fail staging. The [CI proof run](https://github.com/vcombey/rwf/actions/runs/50661086616/job/156323789569) checks all three laws.

## Runtime

- **21, 39.** A database-using action borrows one connection. `transaction(async { ... }).await` commits on success and rolls back on failure. Nested transactions use savepoints. Errors in checked SQL invalidate the scope even when handled locally. Outside a group, each statement keeps its own cardinality check and commit. Input, rows, hashes, validation issues and tool calls travel as typed values. See `host/channel.rt`, `tests/native_cardinality.rt` and `tests/native_host.sh`.

### Async actions and I/O

- Write `async fn` and await each database call explicitly. `sql!(...).await?` propagates errors and `sql!(...).await.optional()?` translates a missing row. The source transform preserves the await written by the author. A negative fixture removes it and expects a future type error. The generator uses the same driver with a synchronous entry point.
- Use [Coil](https://github.com/chalfel/coil/tree/b17639719b347418ea6d995b7e6d2e515918bb8e) for the executor, epoll, TCP, timers and semaphores. `tools/coil.sh` checks the pinned archive before staging the Rattle sources, proofs and license. Coil has its own Bazel package so its proof tactic cannot consume the application's policy files. The library is alpha. Memory safety verification does not establish scheduling fairness, progress or application correctness. Blocking password hashing and static file reads can still occupy a worker.
- Keep the TypedSQL protocol adapter. [Fang](https://github.com/chalfel/fang/tree/a3c42016c29f1209038ba497ede1f7ae188b9a75) also runs on Coil, but its public query interface at review time did not expose the source table OID and column number before execution. Generation and runtime signature checks need this information to distinguish identically typed columns.
- Each worker owns a reactor and a pool of `floor(32 / RWF_WORKERS)` leases. The default worker count is capped at four. Futures own their action between polls. Only the current poll installs its action on the worker and restores the enclosing one on return. Form replay and tool dispatch use boxed futures at the recursive boundary. No action-state borrow spans an await. Rattle requires total thread-local destructors. Each worker allocates one process-lifetime container with `Box::leak`. The thread-local key holds only a reference. The wrapper takes and drops the action and pool on return while the reactor is alive. The empty container stays allocated once per worker. This assumes fixed workers with no thread churn. The host invokes AnTT's default tactic to check the drop obligations.
- A complete idle exchange and a successful `DISCARD ALL` are required for reuse. Interrupted wire exchanges cannot issue new queries. Cancelling a task drops its socket and its permit. Tests interleave two session settings, interrupt a query and abort a transaction holding an advisory lock.
- One additional connection listens for changes across workers. WebSockets check the last 512 changes at most 150 ms apart while idle. A reconnect or lag beyond that history forces a fresh snapshot. The history is local to one process.

## Pages, forms and browser code

- **15.** Keep Url and Html data private. The public operations are `url!`, `html!`, `clone`, `append` and explicit `Html::trusted` for audited markup. Raw response helpers live outside the application prelude. Internal crate APIs are an implementation boundary, not a sandbox for hostile code. Four misuse cases in `tests/negative.tsv` include a password read and a forged URL.
- **24, 54–55.** The GET receives controls with a generated field name, submitted text, feedback and hints. Passwords expose feedback alone. The component renders its own markup. The host supplies accessible plain markup for an unhandled error. Accept a single compatible GET or the exact same-host page among several candidates. Reject ambiguity. When `html!` closes a form, resolve its POST route using the complete attributes in any order and attach validation to the controls of that node. Wait for the final session and document to insert CSRF fields. Arbitrary raw HTML is outside this contract. See `tests/native_forms.rt` and `tests/native_host.sh`.
- **32–33.** Track top-level insertion points while expanding `html!`. Layout boundaries come from the route directories. An explicit document bypasses the normal page layout. The framework consumes a leading head fragment and the root layout chooses the default title. Journal has no routing markers in its views. See the header and nav cases in `tests/native_forms.rt`.
- **35.** HTML applications get the browser runtime even without an asset directory. Swagger UI, the component library and Markdown dependencies are selected from source references. Computed asset URLs must be supplied by the project. JSON-only applications keep their own static files. Check `tests/native.sh`.

## HTTP compatibility

| Review | Contract | Runtime and regression test |
| --- | --- | --- |
| 28 | A folder can define `not_found.rt` and `error.rt`. | Resolve the deepest matching path, including parameter segments. A declared JSON error returned by the action retains its payload. An unhandled missing resource uses the generic problem or the local HTML handler. See `tests/contracts.sh`. |
| 29 | Required and optional path/query inputs, repeated scalar query items, scalar headers. | A path parameter is always required. Query arrays preserve order and empty elements. Scalar duplicates are errors. Header names are case insensitive and fields use underscores. The request header record follows URL arguments. A response header record precedes the body. Only registered tools without header parameters are eligible for MCP. Unsupported parameter locations and styles fail generation. |
| 29 | Exact statuses, classes and default. | An operation-specific status constructor checks the range and excludes more specific responses. Dynamic statuses support a single representation. The redirect Location belongs to Redirect. Reserved transport headers cannot be overridden. See `tests/contracts.sh`. |
| 30 | Nullable values in JSON objects. | A required nullable value is `Nullable<T>`. `Option<Nullable<T>>` distinguishes omission, null and a concrete value. Omission is decided before encoding. Both scalar/null type orders and integer ranges are covered in `tests/native_json.rt`. |

### 31. Compatibility against real operations

The [versioned corpus](tests/openapi/README.md) projects GitHub 3.1 and Stripe 3.0 descriptions with pinned input digests. The regression suite generates and compiles eleven GitHub operations, replays twenty-two local requests and runs six Stripe schema codecs. CI runs the test executables with networking disabled. The corpus covers selected operations. It cannot establish full OpenAPI conformance.

- Keep wire identifiers separate from Rattle symbols. `rate-limit/get` survives in logs and the public document. `type_` in a generated record still encodes as `type`. Reject collisions instead of silently replacing a route or field.
- Keep anonymous objects local to generated code. Inline inputs and nested response records get names derived from the operation or containing model. Typed dictionaries use an ordered map with recursively validated values. A mixed record and dictionary would require an extra field to preserve unknown keys, so generation rejects that combination.
- JSON request bodies can be scalars, arrays, dictionaries, records or unions. Forms retain field-level validation. An optional body and a nullable body have distinct types.
- Compile alternatives to Rattle enums. Validate the JSON before selecting a branch. Multiple matches invalidate `oneOf`. Overlapping `anyOf` matches retain the whole value in `Overlap(JsonValue)`. Merge compatible open `allOf` records and reject conflicting fields or closed branches. Reject recursive expansion and cap its size.
- Preserve decimal spelling and compare bounds without binary floating point. Free objects use `Dictionary<JsonValue>`. Keys such as `+1` are escaped only on the Rattle side. The compiler reads inputs up to 32 MiB while HTTP and runtime JSON inputs stay capped at 1 MiB.
- Use the same bracket convention for reading and writing `deepObject` parameters. HTTP Basic and Bearer checks use per-scheme server configuration. They do not create database sessions or grant access to MCP. Missing credentials fail closed.
- `tests/openapi.sh` checks both accepted and rejected contracts. The [corpus notes](tests/openapi/README.md#boundaries) list unsupported cases and how to add an operation.

## Generation and development

- **07–08.** `compiler/source.rt` identifies public functions, macro definitions and real SQL and HTML invocations. Diagnostics use source paths and line and column numbers. The formatter requests these positions from the verified generator when `RATTLE_ROOT` is set. It converts byte offsets to UTF-16 for Chromium. Without a Linux workspace a standalone scanner keeps the editor usable. Run `tests/formatting.sh` in both environments. `tests/native.sh` covers schema vs column identity, generated response type collisions, duplicate module paths and a PostgreSQL diagnostic.
- **36.** Generate message functions with named string and integer arguments. Interpolate once so user text stays literal. Support one integer selector with `one` and `*` branches in French and English. Reject unknown syntax and mismatched signatures at generation with the message key. This is a subset of MessageFormat 2. See `compiler/messages.rt` and `tests/native_json.rt`.
- **38.** The application declares change keys in `refresh.json`. Generate the matching SQL projections and Rattle subscription functions from one catalog. Journal subscribes with typed identifiers in `refresh.rt`. Custom trigger SQL remains an explicit alternative for other applications. `rwf install-refresh` rejects simultaneous declarations. Check `tests/native_live.rt`, `tests/native_browser.sh` and `tests/negative.tsv`.
- **40.** Allow 64 simultaneous HTTP requests and 512 upgraded live sockets per process. A full listener replies 503. Log the operation, request ID, elapsed milliseconds, status, active count and cause without request arguments. See `tests/server.sh`, `tests/async.sh` and `tests/load.sh`.
- **45.** `rwf db check` starts a private PostgreSQL cluster on a local socket, runs sorted migrations then fixtures in one transaction and discards the cluster. It ignores the development database. PostgreSQL requires a non-root user. Installation into a real project remains explicit. See `tests/db.sh`.
- **46, 51.** Hash sources including specifications, assets, catalogs and framework tools. Use stable Bazel package labels for each dev session and stage a fresh tree per build. Failed or superseded builds leave the previous process running. There is a short restart gap after success. Bind 8000 or ask the kernel for a free port, record the live socket port and reuse it. An explicit occupied port is an error. See `tests/cli.sh` and `tests/server.sh`.
- **50.** `rwf sync` uses the verified generator to create missing typed actions. A new action returns 501. Publish with a hard link in the destination directory to avoid overwriting concurrent edits. Running twice leaves existing files untouched. See `tests/contracts.sh` and `tests/native.sh`.

## Validation before the async migration, 20 December 2026

These are measurements on one isolated Linux x86-64 preview environment. They are not throughput targets.

- Bazel verified the generator, Journal and the database-free starter. The verified generator reproduced the staged Rattle, specifications, contracts, trigger SQL and source maps byte for byte. The initial three-target build after dependency setup took 153.975 s. The last generator change took 32.617 s. Rebuilding unchanged targets took 1.631 s. These times exclude downloading and bootstrapping the toolchain.
- The pinned community image in `.github/workflows/checks.yml` uses Rattle 3237c14. The compiler SHA-256 is `f33002fbf311d44a0c1d4df229dbcbed5bdb06e401a992fb12f615fdc35747e0`. CI runs the three policy proofs and requires three incorrect specifications to fail. The compiler, checker, OS, database and the values passed by callers remain trust assumptions.
- `tests/native_host.sh` replayed 121 requests on the verified executable. The response logs covered all 28 OpenAPI operations. `tests/negative.sh` checked URL encoding and rejected 39 incorrect programs. The disconnected starter built two operations and zero statements.
- Twelve concurrent home requests waited on twelve database connections during a fixture-only lock. All returned 200 and released their connections. At the listener limit a 65th client got 503, then a new client succeeded after a slot was freed.
- `tests/parity.sh` compared 64 fixture screenshots in two languages and two viewport widths against the reference. All images, controls, links and visible text matched. Sixteen browser titles differ only in the project name. Chromium also exercised refresh, reconnect and history in both layouts.

## Async validation, 20 December 2026

- Bazel verified Coil, the generator, Journal and the starter on isolated Linux x86-64. The verified generator reproduced the staged sources, contracts and maps byte for byte. The verified Journal executable passed 121 requests covering all 28 operations.
- `tests/load.sh` observed 12 requests simultaneously waiting on a table lock with one worker. All returned 200, the next request reused the pool and shutdown left zero database connections. `tests/async.sh` measured two threads, 70 live sockets, one listener, a concurrent HTTP 200 and 70 pongs. `tests/server.sh` checked HTTP overload and recovery on the starter.
- The 64 fixture screenshots matched byte for byte. The only page metadata differences were 16 project titles. Article refresh, reconnect and history passed in desktop and mobile Chromium.
- The offline suite covers all 28 Journal actions, 23 statements, form replay, tool calls, nested transactions, interrupted exchanges, isolated tasks and slow live subscribers. `tests/negative.sh` checks 40 rejected programs, including a missing `.await`.
- `tests/cli.sh` rejects corrupted runtime archives and verifies that generated projects include Coil's sources and proofs. The guide checks cover 56 pages, 53 Journal files and 588 source links.

## Deferred scope

- **41.** Keep the preview on isolated Linux x86-64 and local PostgreSQL. This is not a production deployment profile.
- **47.** Use Rattle revision `3237c1496bb7566637d2bacf51c67d8c984d4e56`. Package distribution and a general static exporter are separate projects.
- **48.** The server, PostgreSQL driver and generator run in Rattle. Shell, jq, a YAML reader, Bazel and a browser for formatting remain build tools. Browser code remains JavaScript. Do not add a second application runtime.
