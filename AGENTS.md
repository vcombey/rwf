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

## Verification

- Format check: `./rwf fmt --check examples/journal starter`
- Fast host checks: `bash tests/cli.sh`, `bash tests/db.sh`, `bash tests/formatting.sh`
- Runtime & contract checks (inside a Linux x86-64 Rattle environment): `bash tests/native.sh`, `bash tests/oauth.sh`, `bash tests/oidc.sh`, `bash tests/openapi.sh`
- Keep `examples/journal` routes, components, and models on `#![dialect(Rattle)]`, and keep host/compiler modules on `#![dialect(Rust)]`.
- Keep native C dependencies (`libcurl`, `libcrypto`) conditional on `oauth::` usage in [tools/stage.sh](tools/stage.sh) so apps without OAuth stay pure Rattle.
