# Build a first site with Rattle Web Framework

Start in the user's language. If they haven't described their site yet, ask
**“What would you like to build?”** Give two or three concrete ideas, such as
a photo portfolio, a recipe book or a reading list. Wait for the answer
before creating files or installing tools. If the goal is already clear,
start with one small, complete user journey.

Build the actual site in Rattle with RWF. Keep the first version local.
This is an experimental preview. Never publish it, expose a port on all
interfaces, change an existing database's authentication or use real secrets.

## Set up a project

Look for an existing project and `rwf` command first. Preserve existing work.
On Linux or macOS, if the CLI is missing, install it once with
`curl -fsS https://vcombey.github.io/rwf/cli/install.sh | bash`.
Ensure `~/.local/bin` is on PATH. Use `rwf update` for an explicit upgrade.

```sh
rwf new my-site
cd my-site
rwf start
```

`rwf new --out my-site` also works. In an existing app run only `rwf start`.
Use `rwf new journal --journal` for a separate copy of the demo. From the
checkout root use `rwf start --app examples/journal`.

The launcher detects a prepared native Linux x86-64 Rattle workspace from
`rattle` on PATH or `RATTLE_ROOT`. Otherwise start Docker or Podman with
Linux amd64 and AVX2 support. Expect a multi-GB download on first use.
Wait for the local URL. In an interactive terminal, Enter opens that URL in the default browser. Stop with Ctrl+C. For trusted projects with
`migrations/*.sql` or `fixtures.sql`, `start` runs migrations in filename order,
loads fixtures and installs Auto Refresh in a new disposable PostgreSQL cluster.
Restart after changing SQL files. Database changes disappear on exit.

Use lowercase application paths with underscores between words, such as
`migrations/001_create_posts.sql`. Preserve the exact spelling of OpenAPI
route segments and parameters. Use `./gen/db.openapi.yaml#/components/schemas/`
for database references and `specs/lib.antt` and `proofs/lib.antt` for policy
sources. RWF handles Rattle’s capitalization during the build.

## Optional native setup for manual builds and persistent data

For projects with `offline.rt` (including Journal), install Node.js 20+, psql and recent
stable Rust with `rustup target add wasm32-unknown-unknown`. Apply every migration in
order including Journal’s `001_offline.sql` and `002_eager.sql`. Journal uses PostgreSQL 15+
security invoker views in `offline`. Pair each view with a pure synchronous
`should_refresh` in `eager/<table>.rt` and run `rwf db check`. Check role provisioning with the database
administrator and run `rwf install-refresh` before serving. Use HTTPS or localhost.
Keep authentication and private fields out of browser projections. The starter
has no offline prerequisites.

Use a dedicated Linux x86-64 environment with AVX2. On another architecture
look for an existing compatible Linux VM or container. Check the architecture,
compiler and available resources before attempting a large toolchain build.
If the runtime is unavailable, still create the project, run available checks
and give the exact missing prerequisite. Never start a server from an
unproved build.

- Use [Rattle at 3237c14](https://github.com/anthropics/rattle/tree/3237c1496bb7566637d2bacf51c67d8c984d4e56/rattle).
  Follow its README to build the compiler if needed. Set `RATTLE_ROOT` to
  the writable **rattle** subdirectory containing `MODULE.bazel` and
  `build/rattle`. Put the Bazel version in `.bazelversion` on PATH as `bazel`.
- Install jq, curl, tar, OpenSSL and either Haskell yaml's yaml2json or
  Mike Farah's yq v4. Applications using `oauth::*` or `mail::*` helpers also
  need `libcurl` (OpenSSL backend), and `oauth::*` needs OpenSSL 3 development
  headers (`libcurl4-openssl-dev`, `libssl-dev`). Formatting also uses Chrome or
  Chromium (set `CHROMIUM` to the executable if needed). Formatting can run on
  the host.
- The starter needs no database. For SQL or database schema references, set up PostgreSQL. Use a new
  disposable cluster on loopback inside the isolated environment. For example,
  as a non-root user with PostgreSQL tools on PATH and a free port:

```sh
unset DATABASE_URL
export PGHOST=127.0.0.1 PGPORT=55432 PGUSER=rwf PGDATABASE=first_site
cluster=$(mktemp -d)
initdb -D "$cluster" -U "$PGUSER" --auth=trust
pg_ctl -D "$cluster" -l "$cluster/server.log" -o "-h 127.0.0.1 -p $PGPORT -k $cluster" -w start
createdb "$PGDATABASE"
```

Use a dedicated role and database if a disposable cluster is already running.
Keep the same environment for the generator and the server. Stop a cluster you
created with `pg_ctl -D "$cluster" -m fast -w stop` after the preview is finished.

## Build the smallest useful version

1. Read `openapi.yaml`, `routes/get.rt` and `routes/hello/[name]/get.rt`.
   Replace the starter content. Keep the contract and routes in sync, removing
   unused demo operations and their files together. A GET on `/books/{id}`
   belongs in `routes/books/[id]/get.rt`. Keep the Rust dialect declaration.
   When upgrading, rename dynamic folders such as `_id` to `[id]` first.
   Keep literal segments unchanged. Run `rwf sync` to create missing actions,
   then replace their 501 responses.
2. Use the starter's typed responses, `html!` for markup and `url!` for
   links. Declare actions and validation hooks with `pub async fn`.
   Follow Journal’s comment POST for typed `input.fields` rules and the
   matching GET for the form’s Messages implementation. Use `fields_async`
   for database checks. Give each rule its schema type and business error.
   In GET views, use `Control<ArticleFormTitleField>` for a specific field
   or `Control<F>` with `F: FormField` and `where F::Initial: Encode` for
   a reusable text renderer. Supply typed defaults with
   `form.title.or(a.title)`. Read `field.text()` and
   `field.feedback()` when rendering. Secret fields expose only `Feedback`.
   Always await database work explicitly, for example `sql!("SELECT 1 AS n").await?`.
   The first build downloads the pinned Coil runtime sources. Follow [Journal](https://github.com/vcombey/rwf/tree/main/examples/journal)
   for real examples of forms, validation, typed SQL and layouts. Read
   [the guide](https://vcombey.github.io/rwf/guide/) for the relevant feature.
   Check actual Rattle examples before assuming a Rust library is available.
3. Edit `routes/layout.rt` for the page title, UTF-8 charset and mobile
   viewport. Link `/static/app.css` and create `static/app.css` in the app.
   RWF packages its browser scripts automatically for HTML applications.
   Check that the stylesheet and scripts load without HTTP errors.
4. Use realistic sample content and make the main action work. For a manually managed database,
   check migrations and fixtures with `rwf db check`, then apply the schema to the disposable database
   **before** checking the app. For Auto Refresh, run `rwf install-refresh` after migrations
   and when upgrading from `refresh.json`. Call `auto_refresh(watch!(...));` in the
   GET action. Use a reusable `move` closure to capture just the keys needed by
   `should_refresh`. Clone keys still needed by the render. The predicate runs
   before the next GET, outside the action, so use only captured values and
   typed changes. Missing events and reconnects require a full GET. See
   Journal's `routes/profile/[username]/feed/get.rt`.
   Sessions and CSRF tokens live in stateless
   encrypted `rwf_session` cookies (ChaCha20-Poly1305) with no session table;
   `rwf dev` persists a local key in `.rwf_session_key` (or set `RWF_SESSION_KEY`).
   Use `Context` for the GET action that renders a POST form and include
   `method="post"` and a typed `action` URL in either order. RWF inserts the CSRF field.
   Submit the real form in a browser or keep the cookie and hidden field
   together in HTTP tests. For optional OAuth / OpenID Connect, declare your
   own start and callback routes in `openapi.yaml` and call `oauth::begin`,
   `oauth::login`, `oauth::delegate`, and `oauth::renew`. For transactional
   emails, write pure Rattle functions in `mail/*.rt` returning `Mail` with
   `html!` and `url!`, configure `RWF_MAIL_TRANSPORT` (`smtp`, `resend`,
   `file`, `memory`, `log`), `RWF_MAIL_FROM` and `RWF_ORIGIN`, and call
   `mail::send(mail).await`.
5. Use `rwf start` for a local preview. With the optional native setup,
   format, check, then serve on loopback as below. Fix the first diagnostic at its
   source. The first Bazel build can take several minutes.

```sh
rwf fmt
rwf fmt --check
rwf check
rwf dev --port 8000
```

Journal keeps each reusable view component in its own file under `components/`.
Write simple submit buttons directly in each form.

`rwf fmt` puts nested components on their own line unless they appear within text.

For a one-off test in a container, `rwf build --out ../preview` checks the
generator and application and creates a self-contained app directory.
Choose a fresh output path. Run `cd ../preview && ./app --serve 8000`
with the same database settings. Use a client inside the container for loopback requests.

## Trace browser behavior in development

On HTML pages served by `rwf dev`, read `window.rwfDevtools.snapshot()` or open
RWF at the bottom left. Use the actual source on `rwf.route.response`
(`local` or `network`). A ready PGlite replica can still serve routes over
the network. To capture a whole journey, listen to console JSON lines whose
`event_name` starts with `rwf.` before navigating. Deduplicate by `event_id`
across tabs. Each document keeps its latest 250 events.

Follow a write by `trace_id` from `rwf.route.fallback` to `rwf.outbox.queued`
and `rwf.outbox.accepted`, `conflict` or `rejected`. Group reconciliation
requests by `sync_id`. Check `rwf.sync.apply` and `rwf.sync.complete` after
replay. Match `request_id` to the server's `http.response` log. Include
the relevant event names and outcome in bug reports. Keep form values,
cookies, raw worker messages and session data out of reports.

Use `const d = window.rwfDevtools` in the relevant browser tab. Read
`d.health()` for warnings, `d.explainLastAction()` for a timeline and
`d.explainSync()` for the latest cycle. Run `await d.explainRoute(path)` for a
local GET and `await d.database()` for rule counts and subscription usage.
A local 404 alone cannot establish server visibility. Check
`await d.pendingWrites()` before drawing conclusions about replay.
The Network simulation persists across tabs and reloads. Restore
`await d.setNetwork('online')` after testing. The optional stdio MCP server
in `devtools/mcp.mjs` uses its own temporary browser profile.

## Verify and hand off

From the same environment, open http://127.0.0.1:8000/ and check the status
and actual content. Exercise the main journey end to end, including a bad
input or missing page. For forms, verify the change after a reload. Test
JSON separately if offered. Check mobile and desktop layouts in a browser
when available. After edits, confirm the latest content appears because
the dev server keeps the last successful build on errors.

Give the user the project path, what worked, the checks actually run and
any failures. Share a preview URL only if reachable from their browser.
Otherwise give exact commands to restart locally. Clean up disposable test
resources when done, preserving the user's project.

## Streaming bytes

For a direct HTTP/1.1 response, mark the OpenAPI success response with
`x-rwf-stream: true`, choose a single media type and omit the body schema.
Return the generated variant with a `StreamBody`. Keep SSE encoding in the
application. Use a separate route for Auto Refresh, HTMX and MCP.
The built-in `client::connect` adapter uses plaintext IPv4 TCP. Use an
authenticated TLS transport for HTTPS. See [streaming](../docs/streaming.md).
