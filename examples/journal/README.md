# Journal

A publishing app built with RWF. [Follow the tutorial](https://vcombey.github.io/rwf/chapitres/journal/) or [read it in French](https://vcombey.github.io/rwf/fr/chapitres/journal/).

![Journal article feed](https://vcombey.github.io/rwf/assets/journal.png)

## Run locally

With [RWF installed](https://github.com/vcombey/rwf#start-a-project), run this command inside Journal.

```sh
rwf start
```

RWF verifies the app, creates a temporary PostgreSQL database, loads the demo data and installs Auto Refresh. Press Enter to open Journal in your default browser, or follow the printed URL. Stop with Ctrl+C. **Database changes disappear on exit.** You can also create a fresh copy from any directory with `rwf new journal --journal`.

### Keep data between runs

For a persistent database, follow the [native setup](https://github.com/vcombey/rwf#native-toolchain). Run the setup below once against a dedicated empty database. On later visits, export the same PostgreSQL settings and run just `rwf dev --port 8000`.

```sh
export PGHOST=127.0.0.1 PGPORT=5432 PGUSER=journal PGDATABASE=journal
rwf db check
psql -X -v ON_ERROR_STOP=1 -1 \
  -f migrations/000_journal_schema.sql -f fixtures.sql
rwf install-refresh
rwf dev --port 8000
```

Open http://127.0.0.1:8000 and sign in with the public fixture `camille@example.test` and its demo password `journal-demo`. Publish an article and open it in two tabs. Posting a comment in one tab refreshes the other. PostgreSQL records committed row changes in `rwf_runtime.change_notifications`, and each route's [refresh predicate](routes/article/[slug]/get.rt) receives typed `Change<Row>` batches for each watched table to decide whether the view should re-render.

[OpenAPI](openapi.yaml) describes the HTTP surface. Explore the [article page](routes/article/[slug]/get.rt), [comment action](routes/article/[slug]/comments/post.rt) and [MCP tool selection](mcp.rt). The stylesheet in `static/` is precompiled.

## Optional provider login and transactional mail

Sessions use stateless encrypted cookies (`rwf_session`, ChaCha20-Poly1305) without a session table. Journal declares its own OAuth routes in [openapi.yaml](openapi.yaml) (`/auth/google`, `/auth/microsoft` and their callbacks) using the `oauth::*` helpers, and only signs in identities explicitly linked in `journal_logins`. Applications calling `oauth::*` link `libcurl` (OpenSSL) and OpenSSL 3 (`libcrypto`). No provider is configured by default. See the [OAuth setup](../../docs/oauth.md) for configuration and offline tests.

Registration sends a translated welcome email built with [mail/welcome.rt](mail/welcome.rt) and [mail/layout.rt](mail/layout.rt) when `mail::configured()` is true (`RWF_MAIL_TRANSPORT` set to `smtp`, `resend`, `file`, `memory`, or `log`, plus `RWF_MAIL_FROM` and `RWF_ORIGIN`). See the [mail guide](../../docs/mail.md) and `bash tests/mail.sh`.

## What Rattle checks in the feed

Journal's routes, components and models use `#![dialect(Rattle)]`. The RWF host and generator retain their Rust dialect. The [feed](components/feed.rt) uses a zero-based page number and ten articles per page.

```rattle
#[total]
fn page_offset(page: &PageNumber) -> i32 {
    page.value() * 10
}
```

[OpenAPI](openapi.yaml) bounds `PageNumber` from 0 to 99,999. The generator emits ghost fields for those bounds and postconditions on `value()` and `into_inner()`. The constructor and decoder check the input before building the value. The proof can then use the bounds without parsing the schema again. The largest offset is 999,990.

The same mechanism carries the minimum of 1 from `CommentId` to the database type `ArticleCommentId`. Named integer domains support representable integer limits, including strict bounds. For strings, the generator proves `minLength` and `maxLength` in Unicode scalar values. For example, `ArticleFormTitle` accepts 1 through 200 characters, even when each takes several UTF-8 bytes. Patterns and email formats still use runtime validation.

[Journal laws](laws.rt) prove 41 application laws (input rejection, dot-segment exclusion, URL round-trip and injectivity, HTML anti-XSS escaping, secret non-disclosure, form submission, HTMX fragments, loading stream eligibility, CSRF, OAuth/OIDC callback and token claims, mail header/TLS/Bcc/size guards, pagination bounds and viewer access) directly against the generated OpenAPI constructors and [RWF decisions](../../native/rules.rt). [Journal policies](specs/policy.rt) and [RWF decisions](../../native/rules.rt) use `#![total]` by default. In modules that also query PostgreSQL or render HTML, `#[total]` marks individual decisions such as [choosing a follow action](components/social.rt). The [feed](components/feed.rt) requires a user ID to select the following feed. A guest requesting that filter sees the global feed.

## Tests

Run from the repository root. These tests write to the database. Use fresh disposable databases for independent runs.

- `bash tests/pagination.sh --prepare "$tmp"` followed by `bash tests/pagination.sh "$tmp"` verifies Journal (including all 41 laws in [laws.rt](laws.rt)). It then requires four changes to fail verification: allowing 201 characters in the title constructor violates the generated invariant, raising the page maximum to 214,748,365 breaks the offset proof, lowering `NewPassword.minLength` to 6 breaks `password_requires_eight_characters`, and dropping `ArticleSlug.not` breaks `article_slug_cannot_be_a_dot_segment`. Use an empty temporary directory with an absolute path, a prepared Rattle workspace and a local database with the Journal schema.
- `bash tests/policies.sh` verifies the [two decision functions](specs/policy.rt) against their [specification](specs/lib.antt) and rejects a change to each law. See the [proofs](proofs/lib.antt). This check needs the Rattle workspace only.
- `bash tests/native.sh` checks generation, HTTP responses, notifications, JSON and the starter offline. Its fast test binaries skip proofs and never serve requests.
- `./rwf generate --app examples/journal --out ../modules` followed by `bash tests/negative.sh ../modules` exercises invalid programs and URL encoding.
- `./rwf build --app examples/journal --out ../journal-app` followed by `(cd ../journal-app && bash ../rwf/tests/native_host.sh ./app)` replays HTTP against the verified executable when the checkout is named `rwf`.
- From a verified Journal build directory with a dedicated, idle fixture database, export `PGDATABASE` and run `bash ../rwf/tests/load.sh "$PWD/app"` then `bash ../rwf/tests/async.sh "$PWD/app"`. The first test briefly locks the articles table. The second opens 70 WebSockets and checks that they share one PostgreSQL listener.
- With a verified server running on a fresh fixture database, run `bash tests/native_browser.sh http://127.0.0.1:8000` in a second terminal.
- Run `bash tests/loading.sh http://127.0.0.1:8000` with the same disposable database environment and no other clients. It holds a PostgreSQL table lock to observe slow requests in Chromium, then rolls back.

The launcher uses Bazel targets with `proved = True`. The scope of those checks depends on the upstream Rattle libraries and compiler settings. No production security guarantee is implied.
