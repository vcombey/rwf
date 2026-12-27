#!/usr/bin/env bash
# Each case has a private cluster. No developer database or role is modified.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd -P)
tmp=$(mktemp -d)
trap 'rm -r "$tmp"' EXIT
mkdir "$tmp/Migrations"
cp "$root/examples/journal"/{openapi.yaml,offline.rt} "$tmp/"
cp "$root/examples/journal"/Migrations/*.sql "$tmp/Migrations/"
reject() {
    printf '%s\n' "$1" > "$tmp/Migrations/999_test.sql"
    if "$root/rwf" db check --app "$tmp" >"$tmp/log" 2>&1 || ! grep -Fq "$2" "$tmp/log"; then
        cat "$tmp/log" >&2
        exit 1
    fi
}
reject 'ALTER TABLE users DISABLE ROW LEVEL SECURITY;' 'requires RLS'
reject 'DROP POLICY own_follows ON follows;' 'requires RLS'
reject 'ALTER ROLE rwf_sync BYPASSRLS;' 'requires RLS'
reject 'GRANT SELECT(email) ON users TO rwf_sync;' 'requires exactly GRANT'
reject 'GRANT SELECT ON articles TO rwf_sync;' 'requires exactly GRANT'
reject 'REVOKE SELECT (body) ON articles FROM rwf_sync;' 'requires exactly GRANT'
sed -i 's/pins = 20/pins = 0/' "$tmp/offline.rt"
reject '' 'unexpected input'
sed -i 's/pins = 0/pins = 20/' "$tmp/offline.rt"
sed -i '/follow_fk!(articles.author_id/d' "$tmp/offline.rt"
reject '' 'uncovered FK articles.author_id'
sed -i 's/users(id, username/users(id, password_hash, username/' "$tmp/offline.rt"
reject '' 'secret projection'
echo 'PASS offline RLS, grants, secret columns and FK coverage'
