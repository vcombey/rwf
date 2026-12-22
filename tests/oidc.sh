#!/usr/bin/env bash
# Offline Rattle model. No application, database, network or provider configuration.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd -P)
tmp=$(mktemp -d "${TMPDIR:-/tmp}/rwf-oidc-XXXXXXXX")
trap 'rm -r "$tmp"' EXIT
cp "$root"/tests/oidc/*.rt "$tmp/"
# Exercise the host's private SHA-256 without exporting it from the runtime.
cp "$root/host/crypto.rt" "$tmp/crypto.rt"
cat >>"$tmp/crypto.rt" <<'RATTLE'

pub fn s256(verifier: &str) -> String {
    base64(&sha256(verifier.as_bytes())).trim_end_matches('=')
        .replace('+', "-").replace('/', "_")
}
RATTLE
cd "$tmp"
bash "$root/tests/compile.sh" oidc_test
./oidc_test
