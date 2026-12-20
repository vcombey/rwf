#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd -P)
tmp=$(mktemp -d)
trap 'rm -r "$tmp"' EXIT
export PGHOST=unreachable.invalid PGPORT=1 DATABASE_URL=unused
bash "$root/rwf" db check --app "$root/examples/journal"
mkdir "$tmp/Migrations"
touch "$tmp/openapi.yaml"
echo 'create table notes (id integer primary key);' >"$tmp/Migrations/001.sql"
echo 'insert into notes values (1), (1);' >"$tmp/Fixtures.sql"
if bash "$root/rwf" db check --app "$tmp" >"$tmp/log" 2>&1; then exit 1; fi
grep -q 'duplicate key' "$tmp/log"
echo 'insert into notes values (1);' >"$tmp/Fixtures.sql"
bash "$root/rwf" db check --app "$tmp"
echo 'PASS disposable migrations and fixtures'
