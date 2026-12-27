#!/usr/bin/env bash
# Validate against a fresh private cluster, independent of the development database.
set -euo pipefail
app=$1
export LC_ALL=C
shopt -s nullglob
files=("$app"/Migrations/*.sql)
if [[ -f $app/Fixtures.sql ]]; then files+=("$app/Fixtures.sql"); fi
if (( ! ${#files[@]} )); then echo 'No migrations or fixtures to check.'; exit; fi
if command -v pg_config >/dev/null; then export PATH="$(pg_config --bindir):$PATH"; fi
for program in initdb pg_ctl psql; do
    command -v "$program" >/dev/null || { echo "Missing $program" >&2; exit 1; }
done
tmp=$(mktemp -d /tmp/rwf-db-XXXXXXXX)
cleanup() {
    if [[ -f $tmp/data/postmaster.pid ]]; then
        pg_ctl -D "$tmp/data" -m fast -w stop >/dev/null || return 1
    fi
    rm -r "$tmp"
}
trap cleanup EXIT
unset DATABASE_URL PGHOSTADDR PGSERVICE PGSERVICEFILE PGOPTIONS PGDATA PGPASSWORD
export PGHOST=$tmp PGDATABASE=postgres PGUSER=rwf_check PGPORT=5432
initdb -D "$tmp/data" --no-locale --encoding=UTF8 -U "$PGUSER" -A trust >"$tmp/init.log"
pg_ctl -D "$tmp/data" -l "$tmp/pg.log" -o "-k $tmp -c listen_addresses='' -c unix_socket_permissions=0700" -w start >/dev/null
args=()
for path in "${files[@]}"; do args+=(-f "$path"); done
psql -X -v ON_ERROR_STOP=1 -1 "${args[@]}" >/dev/null
if [[ -f $app/offline.rt ]]; then node "$(dirname "$0")/offline/catalog.mjs" "$app"; fi
echo "Checked ${#files[@]} SQL files in a disposable PostgreSQL cluster."
