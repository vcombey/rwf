#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd -P)
tmp=$(mktemp -d)
trap 'rm -r "$tmp"' EXIT
export PGHOST=unreachable.invalid PGPORT=1 DATABASE_URL=unused
bash "$root/rwf" db check --app "$root/examples/journal" | grep -q '^Checked 2 SQL files'
touch "$tmp/openapi.yaml"
mkdir "$tmp/Migrations"
if bash "$root/rwf" db check --app "$tmp" >"$tmp/log" 2>&1; then exit 1; fi
grep -Fq 'Rename Migrations/ to migrations/' "$tmp/log"
mv "$tmp/Migrations" "$tmp/migrations"
touch "$tmp/Fixtures.sql"
if bash "$root/rwf" start --app "$tmp" >"$tmp/log" 2>&1; then exit 1; fi
grep -Fq 'Rename Fixtures.sql to fixtures.sql' "$tmp/log"
mv "$tmp/Fixtures.sql" "$tmp/fixtures.sql"
echo 'create table notes (id integer primary key);' >"$tmp/migrations/001.sql"
echo 'insert into notes values (1), (1);' >"$tmp/fixtures.sql"
if bash "$root/rwf" db check --app "$tmp" >"$tmp/log" 2>&1; then exit 1; fi
grep -q 'duplicate key' "$tmp/log"
cat >"$tmp/migrations/002.sql" <<'SQL'
-- Existing key-based triggers have the same names and events as the new triggers.
CREATE FUNCTION legacy_notify() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'legacy trigger still installed'; END $$;
CREATE TRIGGER rwf_rattle_changed AFTER INSERT OR UPDATE OR DELETE ON notes
    FOR EACH ROW EXECUTE FUNCTION legacy_notify();
CREATE TRIGGER rwf_rattle_truncated AFTER TRUNCATE ON notes
    FOR EACH STATEMENT EXECUTE FUNCTION legacy_notify();
SQL
cp "$root/src/refresh.sql" "$tmp/migrations/003.sql"
cp "$root/src/refresh.sql" "$tmp/migrations/004.sql"
cat >"$tmp/fixtures.sql" <<'SQL'
INSERT INTO notes VALUES (1);
UPDATE notes SET id = 2;
DELETE FROM notes;
TRUNCATE notes;
DO $$
BEGIN
    IF (SELECT array_agg(payload->>'op' ORDER BY id) FROM rwf_runtime.change_notifications)
        IS DISTINCT FROM ARRAY['insert','update','delete'] THEN
        RAISE EXCEPTION 'expected one change per row operation';
    END IF;
END $$;
SQL
bash "$root/rwf" db check --app "$tmp"
echo 'PASS disposable migrations and fixtures'
