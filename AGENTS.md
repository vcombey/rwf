# RWF Repository Guidelines

## Bilingual Guide Maintenance

Update the bilingual guide whenever you add a feature, change developer-facing behavior, or modify `examples/journal` setup:

- Update [site/guide.json](site/guide.json) in **both** English (`[0]`) and French (`[1]`), keeping `slug` values aligned and any `file` + `lines` excerpts pointing to real code.
- Update [site/agent.md](site/agent.md) when installation prerequisites, project setup, migrations, or default conventions change.
- Update [README.md](README.md) and [GLOSSARY.md](GLOSSARY.md) when introducing new concepts or terms.
- Stage any new tracked files under `examples/journal` (`git add`) before verifying the site, because [site/build.sh](site/build.sh) indexes `examples/journal` via `git ls-files`.
- Verify the site build into a fresh temporary directory before finishing:
  ```sh
  tmp=$(mktemp -d)
  bash site/build.sh "$tmp/dist" && bash site/check.sh "$tmp/dist"
  rm -r "$tmp"
  ```

## Browser diagnostics

For HTML apps running under `rwf dev`, read [RWF DevTools](docs/devtools.md).
Inspect `window.rwfDevtools.snapshot()` or capture the JSON console stream
before navigation. Check `rwf.route.response.source` to distinguish local
rendering from a server response. Follow `trace_id` through queued writes,
`sync_id` through reconciliation and `request_id` into server logs.
Use `RWF_TRACE=1` with `tests/offline-browser.mjs` to capture a JSONL trace.
Start with `window.rwfDevtools.health()`, `explainLastAction()` and
`explainSync()` on the same object. For a missing GET, use
`await window.rwfDevtools.explainRoute(path)` and inspect the rule counts
from `database()`. Avoid including SQL results in reports. Optional MCP
and Playwright setup is documented in [RWF DevTools](docs/devtools.md).

## Verification

- Format check: `./rwf fmt --check examples/journal starter`
- Fast host checks: `bash tests/cli.sh`, `bash tests/db.sh`, `bash tests/formatting.sh`
- Runtime & contract checks (inside a Linux x86-64 Rattle environment): `bash tests/native.sh`, `bash tests/oauth.sh`, `bash tests/oidc.sh`, `bash tests/mail.sh`, `bash tests/openapi.sh`
- Keep `examples/journal` routes, components, and models on `#![dialect(Rattle)]`, and keep host/compiler modules on `#![dialect(Rust)]`.
- Keep native C dependencies (`libcurl`, `libcrypto`) conditional on `oauth::` and `mail::` usage in [tools/stage.sh](tools/stage.sh) so apps without OAuth or mail stay pure Rattle.

<!-- posthog:setup:start -->
## PostHog

This folder sends data to PostHog project 845842 on https://us.posthog.com, set in `posthog.json`. Start PostHog tasks with these commands:

- Adding tracking for a new feature: `hog skills read instrument-product-analytics`
- Feature flags and experiments: `hog skills read instrument-feature-flags`, `hog skills read instrument-experiments`
- Debugging errors (error tracking): `hog skills read instrument-error-tracking`
- Logs, metrics, and tracing (APM): `hog skills read instrument-logs`, `hog skills read instrument-metrics`, `hog skills read instrument-tracing`
- Querying data from other tools (data warehouse): `hog skills read instrument-data-warehouse`
- Tracking how agents use an MCP server (MCP analytics): `hog skills read instrument-mcp-analytics`
- Checking metrics or answering product questions: pass the HogQL on stdin, as in `hog query run - < query.sql` (see `hog skills search query data` for how to write HogQL)
- Sending PostHog's browser requests through the app's own domain (reverse proxy): `hog skills read instrument-reverse-proxy`
- Anything else: `hog skills search <keywords>`
<!-- posthog:setup:end -->
