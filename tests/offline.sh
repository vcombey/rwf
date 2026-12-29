#!/usr/bin/env bash
# Each case has a private cluster. No developer database or role is modified.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd -P)
tmp=$(mktemp -d)
trap 'rm -r "$tmp"' EXIT
mkdir "$tmp/migrations"
cp "$root/examples/journal"/{openapi.yaml,offline.rt,fixtures.sql} "$tmp/"
cp -R "$root/examples/journal/eager" "$tmp/"
cp "$root/examples/journal"/migrations/*.sql "$tmp/migrations/"
reject() {
    printf '%s\n' "$1" > "$tmp/migrations/999_test.sql"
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
reject 'ALTER VIEW offline.users SET (security_invoker=false);' 'requires security_invoker'
reject 'REVOKE SELECT ON offline.users FROM rwf_sync;' 'unsafe view'
users='CREATE OR REPLACE VIEW offline.users WITH (security_invoker=true) AS'
row='SELECT id, username, bio, image FROM public.users'
reject "$users SELECT id, upper(username) AS username, bio, image FROM public.users;" 'must project the original'
reject "$users $row UNION ALL SELECT id, username, image, bio FROM public.users;" 'must project the original'
reject "$users SELECT a.id, b.username, a.bio, a.image FROM users a, users b;" 'must project the original'
reject "$users SELECT id, username, bio, bio AS image FROM ($row) u;" 'must project the original'
reject "$users $row UNION ALL $row;" 'duplicate key'
reject "$users $row WHERE false;" 'violates foreign key constraint'
reject "$users SELECT id, username, bio, image, password_hash FROM public.users;" 'secret projection'
reject "DROP VIEW offline.users; $users SELECT username, bio, image FROM public.users;" 'must project its primary key'
reject 'DROP VIEW offline.users,offline.article_favorites; CREATE VIEW offline.article_favorites WITH (security_invoker=true) AS SELECT user_id FROM public.article_favorites;' 'must project its primary key'
reject 'DROP VIEW offline.users;' 'uncovered FK'
reject 'CREATE VIEW offline.unknown AS SELECT id FROM public.users;' 'requires matching public table'
echo "$users $row UNION $row;" >"$tmp/migrations/999_test.sql"
"$root/rwf" db check --app "$tmp"
# Eager views require no slices, pin budget, or foreign-key declarations.
sed -i '/^sync_budget!/,/^sync_function!(journal_tags/{ /^sync_function!/!d; }' "$tmp/offline.rt"
"$root/rwf" db check --app "$tmp"
echo 'sync_table!(users(id));' >>"$tmp/offline.rt"
reject '' 'use offline views instead of eager declarations'
sed -i '/^sync_table!/d' "$tmp/offline.rt"
echo 'async fn fetch() {}' >>"$tmp/eager/users.rt"
reject '' 'pure synchronous predicate'
rm "$tmp/eager/users.rt"
reject '' 'requires pub fn should_refresh'
echo 'PASS offline views, RLS, grants, projections, predicate contracts and replica constraints'
