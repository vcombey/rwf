# RWF · Rattle Web Framework

Build a full-stack web application in [Rattle](https://github.com/anthropics/rattle). Keep HTML, SQL and typed URLs next to the action that uses them.

[Website and demos](https://vcombey.github.io/rwf/) · [Guide](https://vcombey.github.io/rwf/guide/) · [Guide en français](https://vcombey.github.io/rwf/fr/guide/) · [Source explorer](https://vcombey.github.io/rwf/code/)

[![RWF website](site/preview.png)](https://vcombey.github.io/rwf/)

> Experimental preview for isolated Linux x86-64 environments. Keep the application and database on loopback. Do not deploy this preview to production.

## One route, two responses

In [the starter](starter/routes/hello/[name]/get.rt), a browser gets an HTML greeting and an API client gets the same name in JSON. The [OpenAPI contract](starter/openapi.yaml) defines the operation, path parameter and response.

```rust
pub async fn action<F: Format<Greeting>>(_config: Config, name: String) -> Action<HelloResponse<F>> {
    let body = F::respond(Greeting { name }, |g| {
        Ok(html! {
          <h1>Hello, {g.name}!</h1>
        })
    })?;
    Ok(HelloResponse::Status200(body))
}
```

- **Typed SQL** checks statements against PostgreSQL during generation. [Search articles](examples/journal/routes/articles/query.rt) with optional filters.
- **HTML and HTMX** share actions, typed links and validation. [Post a comment](examples/journal/routes/article/[slug]/comments/get.rt) without losing your place.
- **Streaming route responses** send bytes progressively over HTTP/1.1. See the [route and client examples](docs/streaming.md) and the [standalone HTTP client](http-client/lib.rt).
- **Auto Refresh** checks a typed predicate before calling the GET action. Register it with [`auto_refresh(watch!(...));`](examples/journal/routes/profile/[username]/feed/get.rt) and use a `move` closure to keep the keys from the current render. An unrelated change skips the entire GET. RWF shares PostgreSQL notification reads across subscriptions and sends changed HTML over WebSockets.
- **Translations** come from [a MessageFormat 2 catalog](examples/journal/messages.mf2.json). [Login](examples/journal/routes/login/get.rt) uses the request locale for errors.
- **Dependent types** carry OpenAPI bounds into [Journal’s pagination calculation](examples/journal/README.md#what-rattle-checks-in-the-feed) and [41 application laws](examples/journal/laws.rt). RWF generates ghost fields and constructor postconditions for integer bounds, Unicode string lengths, excluded values, formats, patterns, scaled decimals and arrays. Pure [framework rules](native/rules.rt) use `#![total]` by default to prove HTML anti-XSS escaping, RFC 3986 URL segment round-trip and injectivity, secret field non-disclosure, form submission, HTMX fragment, loading stream, CSRF, OAuth/OIDC claim checks, mail header/TLS guards and format validators. The [Journal policies](examples/journal/specs/policy.rt) check how a supplied length or row count maps to an HTTP status. These properties do not verify the database, the supplied count or the entire application.

## Typed form validation

For a comment, OpenAPI checks the length first. The [model](examples/journal/model/draft.rt) receives a `CommentFormBody`, trims it and returns either a new `CommentFormBody` or `draft::Blank`. The [POST](examples/journal/routes/article/[slug]/comments/post.rt) connects that rule to the form.

```rust
pub async fn validate(_user: SignedIn, _slug: ArticleSlug, input: CommentInput) -> Task<CommentValidation> {
    Ok(input.fields(draft::comment))
}
```

The [GET](examples/journal/routes/article/[slug]/comments/get.rt) implements `CommentFormMessages`. Its associated type `Body` specifies the business error for that field. Match `Reason::Broken(problem)` and `Reason::Denied(error)` to select the translated message for HTML and JSON. The action only receives a complete, validated `CommentForm`.

Each non-secret property in a generated GET view has its own `Control<F>`. For example, [Journal’s title component](examples/journal/components/article_title.rt) accepts `Control<ArticleFormTitleField>`. Passing `form.body` fails at compile time. The [create page](examples/journal/routes/editor/get.rt) passes `form.title` directly. The [edit page](examples/journal/routes/editor/[slug]/get.rt) uses `form.title.or(a.title)`, which requires the SQL domain `ArticleTitle`. A submitted value, even an empty string, takes precedence over that initial value. Use `field.text()` for display and `field.feedback()` for errors and hints. Passwords expose only feedback.

To migrate a field hook, replace the mutable string callback with `validate` over the generated operation input. Pass one rule per non-secret field in alphabetical order to `fields`, or use `fields_async` for database checks as in [registration](examples/journal/routes/register/post.rt). Use `keep` and `Never` for a field with no business rule. Move the old POST `issue` mapping and optional `preview_message` to the view. For a conflict at write time, use the generated form denial with the corresponding field error.

## View components

Write a function and use its parameter names as attributes. RWF resolves `ArticleCard` to `article_card` in the same module or through a module-level import.

```rust
fn article_card(title: &str, children: Html) -> Html {
    html! {
        <article>
            <h2>{title}</h2>
            {children}
        </article>
    }
}

fn preview(title: &str, author: &str) -> Html {
    html! {
        <ArticleCard {title}>
            <p>Written by {author}.</p>
        </ArticleCard>
    }
}
```

`{title}` on the tag means `title={title}`. Write borrows explicitly, as in [Journal's Favorite button](examples/journal/components/feed.rt). An omitted `Option<T>` argument becomes `None`. When supplied, it takes an option. A tag calling an async function that returns `Task<Html>` adds `.await?` at the call site.

Inside an element, `{expr}` escapes text and inserts an `Html` fragment directly. Plain text and explicit strings can share a line, as in `<p>Hello,{" "}{name}!</p>`. Use explicit strings for literal braces or a less-than sign. When migrating older views, replace `@{page}` with `{page}`. Ordinary function calls such as `{tags(items)}` still work. See the [component design](docs/adr/0001-view-component-calls.md) for examples.

## Route loading views

Add [`routes/loading.rt`](examples/journal/routes/loading.rt) to show a placeholder when opening a page takes longer than 150 ms. Use `pub fn loading() -> Html` for a language-independent skeleton. To translate the view, declare the locale as in [Journal's article view](examples/journal/routes/article/loading.rt).

```rust
#![dialect(Rust)]
use crate::rwf::*;
use crate::generated::*;

pub fn loading(locale: &str) -> Html {
    html! { <p role="status">{msg_loading_article(locale)}</p> }
}
```

The closest loading file above the destination GET wins. Keep it synchronous and independent of user data. A boosted link with a typed `href={url!(...)}` uses a template already in the current document. Links sharing a loading file reuse the same template in the page language. Forms, fragment requests and Auto Refresh leave the page in place.

On a direct visit or reload, the server can stream the layout and placeholder while the action runs. JavaScript applies the final document from the same response. Authentication runs first. Routes with dynamic response headers or possible redirects wait for a complete response. Once streaming starts, the HTTP status stays 200 even if the action later fails. RWF shows the error page, marks it `noindex` and logs the action status. JSON and HTMX requests retain their HTTP status.

### Typed HTML and HTMX destinations

Write the HTTP method once, on the element that sends the request. Given Journal's routes, a link and a form can share the same destination.

```rust
let login = url!(/login);
html! {
    <a href={login.clone()}>Sign in</a>
    <form method="post" action={login}><input name="email" /></form>
}
```

A button with `hx-delete={url!(/login)}` fails to compile. RWF checks the operation's path and query arguments and requires an HTML response or redirect for a default swap. Use `hx-swap="none"` for a mutation that returns 204. Keep `method` and `action` on forms to retain validation and native submission.

A reusable component can accept `action: RouteUrl<R>` with `R: Supports<method::POST>` for form submission or `R: Fragment<method::POST>` for an HTML selection. Use `.page()` when passing a multi-method destination to an API expecting a page-only `Url`. The generator checks simple ID selectors against declarations in application sources. Test dynamic selectors, conditional content and the resulting DOM in a browser. See [the comparison and tests in French](docs/htmx-typing.md).

## Start a project

```sh
curl -fsS https://vcombey.github.io/rwf/cli/install.sh | bash
```

The installer checks the download and installs `rwf` in `~/.local/bin` on Linux or macOS (x86-64 or ARM64). If the installer prints a PATH command, run it and add it to your shell profile. Use `rwf update` for subsequent releases.

Start Docker or Podman, then run the following in a new directory. If you already have an app, run just `rwf start` inside it.

```sh
rwf new hello
cd hello
rwf start
```

When RWF prints its address, press Enter to open the app in your default browser. Follow “Say hello” or visit [the greeting](http://127.0.0.1:8000/hello/Ada). Edit `routes/hello/[name]/get.rt` and reload after verification. The server keeps the last verified build running if a change fails. Stop with Ctrl+C.

For [Journal](examples/journal/README.md), use `rwf new journal --journal`, then `cd journal` and `rwf start`. When `migrations/*.sql` or `fixtures.sql` exist, RWF creates a temporary PostgreSQL cluster on loopback, applies the migrations in filename order, loads fixtures and installs Auto Refresh. **Stopping the server discards database changes.** Restart to pick up SQL file changes. Use `rwf dev` with an explicitly configured database for persistence.

Rattle requires Linux x86-64 with AVX2. On ARM, the container runtime must support these instructions under emulation. The first container build downloads several GB and may take several minutes. The project is mounted read-only and HTTP is published on loopback. The starter needs no database.

### Native toolchain

On Linux x86-64, `rwf start` detects `rattle` on PATH or uses `RATTLE_ROOT`. For a native setup, prepare a writable [Rattle workspace at 3237c14](https://github.com/anthropics/rattle/tree/3237c1496bb7566637d2bacf51c67d8c984d4e56/rattle) with its compiler and pinned Bazel version. Install jq, either yaml2json (Haskell yaml) or Mike Farah’s yq v4, curl, tar and OpenSSL. Install PostgreSQL 14+ for SQL apps. Journal requires PostgreSQL 15+ for security invoker views, plus libcurl and OpenSSL development headers. The formatter also uses Chrome or Chromium. Set `CHROMIUM` to its executable if needed.

For `rwf dev`, `check`, `generate`, `sync` and `build`, set `RATTLE_ROOT` to the directory containing `MODULE.bazel` and `build/rattle`. For SQL, use a dedicated local role and database with temporary object privileges. The driver requires passwordless loopback connections. Leave authentication on existing instances unchanged.

### Application filenames

Use lowercase names for application files and directories. Separate words with underscores, as in `routes/not_found.rt` and `migrations/000_journal_schema.sql`. Route folders preserve the spelling of the OpenAPI path. For example, `GET /posts/{id}/comments/{comment}` maps to `routes/posts/[id]/comments/[comment]/get.rt`. Keep braces in OpenAPI and `url!` expressions.

When upgrading, rename `Migrations/` to `migrations/`, `Fixtures.sql` to `fixtures.sql` and any `specs/Lib.antt` and `proofs/Lib.antt` to `specs/lib.antt` and `proofs/lib.antt`. RWF restores Rattle’s required capitalization during the build. In `openapi.yaml`, change `./Gen/Db.openapi.yaml#` to `./gen/db.openapi.yaml#` in database references. Keep schema names such as `ArticleTitle` unchanged.

**Upgrading an existing app** — Rename dynamic folders before running `rwf sync`, for example `mv routes/hello/_name 'routes/hello/[name]'`. Quote paths with brackets in the shell. Leave literal segments such as `/_status` unchanged. The sync command creates missing actions and leaves existing files in place.

Within one `rwf dev` session, the generator reuses unchanged view expansions and route code. Changing a module path or function signature invalidates the view cache. Each build still checks every distinct prepared SQL query against PostgreSQL, checks each call's projection, and requires both Bazel verdicts. The cache lives in the private development directory and disappears when the session ends. See the [compilation benchmarks](benchmarks/compilation/README.md).

## Sessions and optional OAuth / OpenID Connect

Local sessions use stateless AEAD cookies (`rwf_session`, ChaCha20-Poly1305 via Coil) with no session table — configure `RWF_SESSION_KEY` in deployed environments, or let local development generate `.rwf_session_key`.

Applications choose their own OAuth routes in `openapi.yaml` and call the `oauth::*` helpers (`oauth::configured`, `oauth::begin`, `oauth::login`, `oauth::delegate`, `oauth::renew`). See Journal's [OpenAPI routes](examples/journal/openapi.yaml), [Google start](examples/journal/routes/auth/google/post.rt), [Google callback](examples/journal/routes/auth/google/callback/get.rt) and [login page](examples/journal/routes/login/get.rt). Applications calling `oauth::*` link `libcurl` (OpenSSL backend) and OpenSSL 3 (`libcrypto`) for HTTPS and RS256 verification; applications without `oauth::*` keep their pure-Rattle build. See [setup, callback URLs and delegation examples](docs/oauth.md). Without provider configuration, Journal keeps provider buttons hidden.

## Transactional mail

Applications compose transactional emails as ordinary RWF views in `mail/*.rt` using `html!`, `url!`, reusable components (`<MailLayout>`) and `msg_*(locale)`, returning a `Mail` value without a trait. Relative links emitted by `url!` are resolved against `RWF_ORIGIN` (failing closed with `MailError::MissingOrigin` if absent), and RWF automatically generates a `text/plain` fallback preserving link URLs when `.text(...)` is omitted. See Journal’s [welcome email](examples/journal/mail/welcome.rt), [mail layout](examples/journal/mail/layout.rt), [registration route](examples/journal/routes/register/post.rt) and the [mail design guide](docs/mail.md).

Configure `RWF_MAIL_TRANSPORT` (`smtp`, `resend`, `file`, `memory` or `log`) and `RWF_MAIL_FROM`. Plaintext `smtp://` is restricted to loopback (`127.0.0.1` / `localhost` for tools like Mailpit); remote SMTP requires `smtps://` or `smtp+starttls://` with TLS >= 1.2 and certificate verification. Only applications calling `mail::*` link `libcurl` (OpenSSL), and network delivery runs on a bounded worker pool off the Coil reactor. Run `bash tests/mail.sh` for offline verification.

## Typed SQL

`sql!` infers the result shape during generation. For example, [Journal](examples/journal/routes/article/[slug]/get.rt) loads an article and a list of comments with the same macro.

| Query | Result of `sql!(…).await?` |
| --- | --- |
| Ungrouped `count(*)` | One row |
| Lookup by a single-column primary or unique key, or literal `LIMIT 1` | One row, or an early return if missing |
| List, grouped aggregate or unknown bound | `Vec<Row>`, possibly empty |

Missing rows give 404 when the operation declares it, otherwise 500. Use `sql!(…).await.optional()?` to handle absence as `None`, as in [login](examples/journal/routes/login/post.rt). SQL failures still propagate. Nullable columns keep their own `Option`.

The generator reads PostgreSQL’s analyzed query tree from a temporary SQL function and rolls back its creation. It never runs the application statement during inference. It also checks writes with `RETURNING`. Use an explicit `LIMIT 1` when you want a single result from a join. At runtime RWF checks the inferred bound before committing.

Use `sql!("…")` or `sql!(as Model, "…")`. Put a local value or field in braces. Expressions are evaluated before the query and passed as separate PostgreSQL parameters. Reusing a value reuses the same parameter. The compiler assigns the statement identity.

```rust
sql!("
  DELETE FROM article_comments
  WHERE id = {comment} AND author_id = {user.id}
    AND article_id = (SELECT id FROM articles WHERE slug = {slug})
  RETURNING id
").await?;
```

## Shared layouts

A `layout.rt` wraps pages in its directory and subdirectories. Put the child where the page should appear, as in [Journal's layout](examples/journal/routes/layout.rt). A dedicated parent such as `<main>{content}</main>` lets HTMX update that element directly. When the child has siblings, RWF wraps it in a `<rwf-slot>` with `display: contents` to keep those siblings in place.

On a boosted page link, RWF uses `HX-Current-URL` to skip shared layouts on the server and `HX-Retarget` to update the deepest shared layout's child. For example, a layout in `routes/profile/[username]/` persists across Alice's tabs and reruns when opening Bob's profile. Query parameters do not change layout identity. Opening a URL directly or signing in loads the full document.

An explicit `hx-get` or a boosted link targeting a local element receives the action's HTML without route layouts. If a local update uses `hx-push-url`, keep the new URL consistent with the layouts on screen. See the [navigation decision](docs/adr/0004-shared-layout-navigation.md).

The starter and Journal put `hx-sync="body:replace"` on navigation links or their navigation menu. A second click cancels the previous request. Back and forward cancel it with `htmx:abort`. Keep forms and independent previews outside that group. Use `hx-push-url="false"` for a boosted preview that should leave the address bar unchanged.

## Async execution

Actions and validation hooks use `pub async fn`. A `sql!` invocation produces a future. Write `.await?` for a required result or `.await.optional()?` to handle a missing row. The macro never inserts an await. Await transaction blocks explicitly too, for example `transaction(async { save().await?; Ok(()) }).await?`.

[Coil](https://github.com/chalfel/coil/tree/b17639719b347418ea6d995b7e6d2e515918bb8e) drives nonblocking HTTP, WebSocket and PostgreSQL traffic on Linux. The first build downloads its pinned Rattle sources and checks their SHA-256. Cache them with `RWF_ASSET_CACHE`. Each worker runs a separate event loop and connection pool. Set `RWF_WORKERS=1` to exercise concurrent tasks on one thread. The default is the available parallelism capped at four.

## Commands

| Command | Result |
| --- | --- |
| `rwf new DIR [--journal]` | Create the starter or Journal in a fresh directory. `rwf new --out DIR` still works. |
| `rwf start` | Verify and watch the current project with a disposable database when needed. Use `--port PORT` to choose a port. |
| `rwf update` | Download and verify the latest CLI, then replace the installed binary. |
| `rwf fmt` | Format embedded HTML and SQL in place. Add `--check` to keep files unchanged. |
| `rwf generate --out ../modules` | Verify the generator and emit Rattle modules, OpenAPI JSON and a source map. |
| `rwf sync` | Add missing route actions with typed signatures and a 501 response. Existing files remain untouched. |
| `rwf db check` | Replay migrations and fixtures on a temporary PostgreSQL cluster. Run as a non-root user with PostgreSQL installed. |
| `rwf install-refresh` | Install `rwf_runtime.change_notifications` and Auto Refresh triggers in the selected application database. |
| `rwf check` | Verify both generator and application with Bazel. |
| `rwf build --out ../app` | Package the checked executable, contract and browser assets. |
| `rwf dev` | Use port 8000 or another available port on loopback. Reuse it across verified rebuilds. Pass `--port` for a fixed port. |

Use a fresh output directory for each build. Pass `--app DIR` to choose an application explicitly. From the repository root, pass `--app examples/journal` to work on [Journal](examples/journal/README.md). The output executable is `app`. See [design decisions](DESIGN.md).

## Development

Build the CLI from a checkout with Go, Git and Bash using `bash cli/build.sh build/cli`. Pass `--all` for all four targets. Run `bash tests/install.sh build/cli` to test installation and updates offline. The Pages workflow publishes the installer, checksums and binaries together.

- [compiler](compiler) generates the routing, bindings and types. [src](src), [host](host) and [native](native) implement the framework, HTTP server and PostgreSQL protocol in Rattle.
- [browser](browser) contains browser modules. Downloads are [pinned by checksum](tools/archives.json).
- Run `bash tests/openapi.sh` for the [OpenAPI compatibility corpus](tests/openapi/README.md). It covers selected GitHub operations and Stripe data models, including inline records, typed dictionaries and nullable payloads.
- Run `bash tests/cli.sh` and `bash tests/formatting.sh` for the launcher and formatter. See [Journal](examples/journal/README.md) for database and browser tests.
- The [bilingual website](site/app) is an RWF application. Run `bash site/build.sh` then `bash site/check.sh` with a fresh `dist/`. The static export uses `yq` v4 or `yaml2json` and a Linux x86-64 Rattle workspace or Docker/Podman. It compiles the generator and app without proofs, renders each GET route offline in both languages and writes HTML and assets to `dist/` for GitHub Pages. No database or running server is required. The default prefix is `/rwf/`. Export `PAGES_BASE_PATH=''` before both commands for a root deployment.
- To [compare guide drafts](site/review/README.md), run `node site/review/build.mjs` and open `build/relecture.html`. The review stays local.

[MIT license](LICENSE) · [Space Grotesk](site/assets/space-grotesk.OFL.txt) · [Instrument Serif](site/assets/instrument-serif.OFL.txt)

## RWF DevTools

Run `rwf dev` and open the RWF button at the bottom left of an HTML page.
Inspect server and local route responses, WebSocket refreshes, the last sync
and queued writes. Expand an event to see its IDs or export the latest 250
events as JSON Lines. In the console, use `window.rwfDevtools.snapshot()`.
See [how to trace a write across reconnection](docs/devtools.md).
**Timeline** groups actions and replay. **Database** explains row membership
using SQL views and rules from `offline.rt`, probes local GET routes and runs bounded
read-only queries. **Network** simulates outages and latency across tabs.
Use `window.rwfDevtools.health()` for warnings or connect the optional
[stdio MCP server and Playwright helpers](docs/devtools.md#optional-mcp-server-and-playwright-helpers).
The inspector and row provenance are omitted from `rwf build`.

## Offline routes (experimental)

[Journal](examples/journal/README.md) opts in through [offline.rt](examples/journal/offline.rt).
A **Browser replica** stores projected PostgreSQL rows in PGlite. Journal defines each
**Eager view** in a [PostgreSQL 15+ migration](examples/journal/migrations/002_eager.sql).
The view `offline.articles` selects original columns from `public.articles`, including
the primary key. Reads use `rwf_sync` with the viewer’s row policies. Select required
parents explicitly. Pair each view with a synchronous [refresh predicate](examples/journal/eager/article_comments.rt)
in `eager/<table>.rt`. RWF checks dependent views when an upstream result changes.
Use `rwf db check` to validate projections, grants and fixture constraints.

During
**Offline fallback**, the same HTML actions run as Wasm and a **Mutation outbox**
queues signed-in writes for HTTP replay. See the [implementation status and limits](docs/local-first.md).

For opted-in builds install Node.js 20+, psql and recent stable Rust with
`rustup target add wasm32-unknown-unknown`. Apply all migrations, run
`rwf install-refresh` and use HTTPS or localhost. Applications without
`offline.rt` need none of the additional browser tools.
