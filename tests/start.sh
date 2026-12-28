#!/usr/bin/env bash
# The compiler stand-in probes the real disposable cluster, then fails on
# purpose. No compiler, existing database or application socket required.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd -P)
tmp=$(mktemp -d)
trap 'rm -r "$tmp"' EXIT
cd "$tmp"
export PATH="$tmp:$PATH" RATTLE_ROOT=$tmp PGHOST=unreachable.invalid DATABASE_URL=unused
mkdir build
touch MODULE.bazel build/rattle
chmod +x build/rattle
cat >bazel <<'BAZEL'
#!/usr/bin/env bash
set -euo pipefail
[[ -z ${DATABASE_URL:-} && $PGHOST == 127.0.0.1 ]]
if [[ $PGPORT == 1 ]]; then
    touch no-db
else
    [[ $(psql -XAtc "select count(*) from articles") -gt 0 ]]
    [[ $(psql -XAtc "select rolsuper from pg_roles where rolname=current_user") == f ]]
    [[ $(psql -XAtc "select count(*) from pg_trigger where tgname='rwf_rattle_changed'") -gt 0 ]]
    [[ $(psql -XAtc "select count(*) from rwf_runtime.idempotency_keys") == 0 ]]
    [[ $(psql -XAtc "select pg_has_role(current_user, 'rwf_sync', 'MEMBER')") == t ]]
    echo "$PGPORT" >cluster
fi
exit 1
BAZEL
# Only probe the toolchain here. The fake compiler exits before compilation.
printf '#!/bin/sh\necho "%s"\n' "$tmp" >rustc
chmod +x bazel rustc
"$root/rwf" new demo --journal
if (cd demo/routes && "$root/rwf" start) >log 2>&1; then exit 1; fi
[[ -s cluster ]] || { cat log >&2; exit 1; }
if command -v pg_config >/dev/null; then export PATH="$PATH:$(pg_config --bindir)"; fi
if pg_isready -h 127.0.0.1 -p "$(cat cluster)" -q; then exit 1; fi
grep -q 'verification failed' log
"$root/rwf" new hello
if "$root/rwf" start --app hello >log 2>&1; then exit 1; fi
[[ -f no-db ]]
echo 'PASS start isolates Journal, loads fixtures and triggers, cleans up on failure and skips PostgreSQL for the starter'
