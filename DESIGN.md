# RWF design decisions

The numbers below identify the 55 items in the 20 December 2026 design review.
This file records the public contract, each Rattle-specific choice and its cost.
A test path names the regression check. An open item is a work item, not a guarantee.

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
- **43, 49, 52.** Keep the agent onboarding path and the manual path. Interactive simulations illustrate a property. Only actually verified specifications count as proofs. Fast offline tests may skip proofs, but no such executable starts a listener. The release and development build require both Bazel verdicts. Check `tests/cli.sh`, `tests/site.sh` and `examples/verified-delete`.

## Contract identity

- **10–12, 14.** Constrained named scalars are private tuple types with checked constructors. Decoders and SQL column readers validate the domain. A direct database reference supplies common constraints. A stricter form can refine another schema without tightening stored values. Typed links require those same values. A plain string cannot construct a password. A checked constructor is a runtime check, not a machine-checked proof of the length predicate. Check `tests/urls.rt` and `tests/negative.tsv`.
- **11, 20.** Infer the identity of a direct SQL comparison or assignment from the analyzed PostgreSQL tree. Validated compatible foreign keys reuse the referenced type, including the session user. For expressions with no reliable origin, use the protocol type. Keep nulls from outer joins, literal NULL and NULLIF visible. PostgreSQL int8 maps to i64. A text array permits nullable elements unless an analyzed call to the built-in array_remove removes NULL. COALESCE keeps nullability when all its alternatives may be null. Arbitrary SQL function postconditions are outside this analysis. Check `tests/native.sh` and `tests/native_cardinality.rt`.

## Form processing

- **07, 23, 24.** A source token reader discovers public actions and optional hooks. An operation gets its own field enum. The catalog supplies the message enum, so a validator selects one key for both JSON and HTML. Only non-secret text fields reach the optional business hook. Normalize the selected value, then validate again before constructing the input. Keep the submitted non-secret text for feedback. Journal shares account lookups and draft rules under `model/`.
- **25.** A preflight uniqueness check does not reserve an account name. After an unsuccessful write, check both owners, excluding the current account for an update. If neither owner accounts for the conflict, preserve a database failure. See `tests/native_host.sh` for name and email feedback. The same test runs two independent clients concurrently and requires one redirect and one username conflict. It does not assume which request wins.

## SQL at the call site

- **07, 17–19.** A single literal in `sql!` carries value paths such as `{user.id}`. The generator binds them as protocol parameters in first-use order. SQL comments and strings do not introduce bindings. Explicit identifiers remain supported for internal probes. Journal needs none. A raw literal accepts quoted dotted aliases for nested records. `sql!(as ArticleView, ...)` constructs a local projection and reuses the public payload. PostgreSQL checks the SQL and Rattle checks construction. See `routes/article/_slug/get.rt` in Journal, `tests/negative.tsv`, `tests/formatting.sh` and `tests/native.sh`.

## Verification

- **42.** Journal calls a verified policy library. Zero, one and multiple deleted rows map to 404, 204 and 500. For updates they map to 404, 303 and 500. A zero-length trimmed draft field selects 422. The specification covers these decision functions. It assumes that the caller supplies the actual count or length. Run `tests/policies.sh` to verify all three and deliberately falsify each one. PostgreSQL and the runtime check the query bound before commit. Ownership, identity and path matching are covered by integration tests. See the application’s specs/policy.rt, specs/Lib.antt and proofs/Lib.antt. Incomplete proof sources fail staging.

## Runtime

- **21, 39.** One connection per database-using action. `transaction(|| { ... })` commits on success and rolls back on failure. Nested calls use savepoints. Errors in checked SQL invalidate the scope even when handled locally. Outside a group, each statement keeps its own cardinality check and commit. The native transaction test observes state after commit, rollback and a nested rollback. Input, rows, hashes, validation issues and tool calls travel as typed values. Responses and connections are associated with an action. The verifier rejected holding a TCP stream in thread-local storage because its destructor may block. Transfer ownership under a short lock keyed by thread and release the connection at the end of the action. No lock is held during database I/O. Reentrant tool calls push a distinct scope. See `host/channel.rt`, `tests/native_cardinality.rt` and `tests/native_host.sh`.

## Pages, forms and browser code

- **15.** Keep Url and Html data private. The public operations are `url!`, `html!`, `clone`, `append` and explicit `Html::trusted` for audited markup. Raw response helpers live outside the application prelude. Internal crate APIs are an implementation boundary, not a sandbox for hostile code. Four misuse cases in `tests/negative.tsv` include a password read and a forged URL.
- **24, 54–55.** The GET receives controls with a generated field name, submitted text, feedback and hints. Passwords expose feedback alone. The component renders its own markup. The host supplies accessible plain markup for an unhandled error. Accept a single compatible GET or the exact same-host page among several candidates. Reject ambiguity. Form discovery reads complete attributes produced by `html!` in any order. Arbitrary raw HTML is outside this contract. See `tests/native_forms.rt` and `tests/native_host.sh`.
- **32–33.** Track top-level insertion points while expanding `html!`. Layout boundaries come from the route directories. An explicit document bypasses the normal page layout. The framework consumes a leading head fragment and the root layout chooses the default title. Journal has no routing markers in its views. See the header and nav cases in `tests/native_forms.rt`.
- **35.** HTML applications get the browser runtime even without an asset directory. Swagger UI, the component library and Markdown dependencies are selected from source references. Computed asset URLs must be supplied by the project. JSON-only applications keep their own static files. Check `tests/native.sh`.

## HTTP compatibility

| Review | Contract | Runtime and regression test |
| --- | --- | --- |
| 28 | A folder can define `not_found.rt` and `error.rt`. | Resolve the deepest matching path, including parameter segments. A declared JSON error returned by the action retains its payload. An unhandled missing resource uses the generic problem or the local HTML handler. See `tests/contracts.sh`. |
| 29 | Required and optional path/query inputs, repeated scalar query items, scalar headers. | A path parameter is always required. Query arrays preserve order and empty elements. Scalar duplicates are errors. Header names are case insensitive and fields use underscores. The request header record follows URL arguments. A response header record precedes the body. Only registered tools without header parameters are eligible for MCP. Unsupported parameter locations and styles fail generation. |
| 29 | Exact statuses, classes and default. | An operation-specific status constructor checks the range and excludes more specific responses. Dynamic statuses support a single representation. The redirect Location belongs to Redirect. Reserved transport headers cannot be overridden. See `tests/contracts.sh`. |
| 30 | Nullable values in JSON objects. | A required nullable value is `Nullable<T>`. `Option<Nullable<T>>` distinguishes omission, null and a concrete value. Omission is decided before encoding. Both scalar/null type orders and integer ranges are covered in `tests/native_json.rt`. |

## Open implementation work

- **36.** Localization.
- **38, 40.** Typed subscriptions, concurrency and diagnostics.
- **45–46, 50–51.** Disposable database checks, reload, route synchronization and port selection.

## Deferred scope

- **31.** The preview supports a subset of OpenAPI. Expand it against a compatibility corpus as real operations require it.
- **41.** Keep the preview on isolated Linux x86-64 and local PostgreSQL. This is not a production deployment profile.
- **47.** Use Rattle revision `3237c1496bb7566637d2bacf51c67d8c984d4e56`. Package distribution and a general static exporter are separate projects.
- **48.** The server, PostgreSQL driver and generator run in Rattle. Shell, jq, a YAML reader, Bazel and a browser for formatting remain build tools. Browser code remains JavaScript. Do not add a second application runtime.
