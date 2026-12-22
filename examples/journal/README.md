# Journal

A publishing app built with RWF. [Follow the tutorial](https://vcombey.github.io/rwf/chapitres/journal/) or [read it in French](https://vcombey.github.io/rwf/fr/chapitres/journal/).

![Journal article feed](https://vcombey.github.io/rwf/assets/journal.png)

## Run locally

Follow the [toolchain instructions](https://github.com/vcombey/rwf#start-a-project). Use a separate empty test database with the PostgreSQL environment variables set. Put the RWF checkout on your PATH and open a shell in this directory. The same commands work in an extracted Journal archive.

```sh
export PGHOST=127.0.0.1 PGPORT=5432 PGUSER=journal PGDATABASE=journal
rwf db check
psql -X -v ON_ERROR_STOP=1 -1 \
  -f Migrations/000_journal_schema.sql -f Migrations/001_identities.sql -f Fixtures.sql
rwf install-refresh
rwf dev --port 8000
```

Open http://127.0.0.1:8000 and sign in with the public fixture `camille@example.test` and its demo password `journal-demo`. Publish an article and open it in two tabs. Posting a comment in one tab refreshes the other. The [key declarations](refresh.json) generate SQL and typed subscriptions. The [subscription rules](refresh.rt) determine which changes matter to each view.

[OpenAPI](openapi.yaml) describes the HTTP surface. Explore the [article page](routes/article/_slug/get.rt), [comment action](routes/article/_slug/comments/post.rt) and [MCP tool selection](mcp.rt). The stylesheet in `static/` is precompiled.

## Optional provider login

Sessions use stateless encrypted cookies (`rwf_session`, ChaCha20-Poly1305) without a session table. Existing databases need `Migrations/001_identities.sql` (`journal_logins`) before generating Journal. Journal declares its own OAuth routes in [openapi.yaml](openapi.yaml) (`/auth/google`, `/auth/microsoft` and their callbacks) using the `oauth::*` helpers, and only signs in identities explicitly linked in `journal_logins`. Applications calling `oauth::*` link `libcurl` (OpenSSL) and OpenSSL 3 (`libcrypto`). No provider is configured by default. See the [OAuth setup](../../docs/oauth.md) for configuration and offline tests.

## Tests

Run from the repository root. These tests write to the database. Use fresh disposable databases for independent runs.

- `bash tests/policies.sh` verifies the [three decision functions](specs/policy.rt) against their [specification](specs/Lib.antt) and rejects a change to each law. See the [proofs](proofs/Lib.antt). This check needs the Rattle workspace only.
- `bash tests/native.sh` checks generation, HTTP responses, notifications, JSON and the starter offline. Its fast test binaries skip proofs and never serve requests.
- `./rwf generate --app examples/journal --out ../modules` followed by `bash tests/negative.sh ../modules` exercises invalid programs and URL encoding.
- `./rwf build --app examples/journal --out ../journal-app` followed by `(cd ../journal-app && bash ../rwf/tests/native_host.sh ./app)` replays HTTP against the verified executable when the checkout is named `rwf`.
- From a verified Journal build directory with a dedicated, idle fixture database, export `PGDATABASE` and run `bash ../rwf/tests/load.sh "$PWD/app"` then `bash ../rwf/tests/async.sh "$PWD/app"`. The first test briefly locks the articles table. The second opens 70 WebSockets and checks that they share one PostgreSQL listener.
- With a verified server running on a fresh fixture database, run `bash tests/native_browser.sh http://127.0.0.1:8000` in a second terminal.

The launcher uses Bazel targets with `proved = True`. The scope of those checks depends on the upstream Rattle libraries and compiler settings. No production security guarantee is implied.
