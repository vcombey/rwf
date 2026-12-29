#!/usr/bin/env bash
set -euo pipefail

PGDATA="${PGDATA:-/var/lib/rwf-pgdata}"
PG_BIN=$(dirname "$(find /usr/lib/postgresql -maxdepth 3 -name initdb | head -n 1)")
PORT="${PORT:-8080}"

export PGHOST=127.0.0.1
export PGPORT=5432
export PGUSER=journal
export PGDATABASE=journal
export RWF_WORKERS="${RWF_WORKERS:-1}"
export RWF_ORIGIN="${RWF_ORIGIN:-${RENDER_EXTERNAL_URL:-}}"
if [[ -z ${RWF_SESSION_KEY:-} ]]; then
    export RWF_SESSION_KEY=$(openssl rand -hex 32)
fi

mkdir -p "$PGDATA" /tmp/nginx-body /tmp/nginx-proxy /tmp/nginx-fastcgi /tmp/nginx-uwsgi /tmp/nginx-scgi
chown -R postgres:postgres "$PGDATA"
chmod 700 "$PGDATA"

if [[ ! -f $PGDATA/PG_VERSION ]]; then
    su -s /bin/bash postgres -c "'$PG_BIN/initdb' -D '$PGDATA' -U journal --auth=trust --encoding=UTF8 --no-locale" >/dev/null
fi

su -s /bin/bash postgres -c "'$PG_BIN/pg_ctl' -D '$PGDATA' -l /tmp/postgres.log -o \"-h 127.0.0.1 -p 5432 -k /tmp -c shared_buffers=32MB -c work_mem=2MB -c maintenance_work_mem=16MB -c max_connections=20 -c synchronous_commit=off\" -w start" >/dev/null

if ! psql -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname = 'journal'" | grep -q 1; then
    psql -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE journal OWNER journal;" >/dev/null
fi

if ! psql -tAc "SELECT to_regclass('public.users')" | grep -q users; then
    psql -X -v ON_ERROR_STOP=1 -1 \
        -f /opt/rwf/sql/000_journal_schema.sql \
        -f /opt/rwf/sql/fixtures.sql >/dev/null
fi
if ! psql -tAc "SELECT to_regprocedure('public.journal_slug(text,uuid)')" | grep -q journal_slug; then
    psql -X -v ON_ERROR_STOP=1 -1 -f /opt/rwf/sql/001_offline.sql >/dev/null
fi
if ! psql -tAc "SELECT to_regclass('offline.articles')" | grep -q articles; then
    psql -X -v ON_ERROR_STOP=1 -1 -f /opt/rwf/sql/002_eager.sql >/dev/null
fi
psql -X -v ON_ERROR_STOP=1 -1 -f /opt/rwf/sql/refresh.sql -f /opt/rwf/sql/offline.sql >/dev/null

reset_pid=
app_pid=
cleanup() {
    if [[ -n $reset_pid ]]; then kill "$reset_pid" 2>/dev/null || :; fi
    if [[ -n $app_pid ]]; then kill "$app_pid" 2>/dev/null || :; wait "$app_pid" 2>/dev/null || :; fi
    su -s /bin/bash postgres -c "'$PG_BIN/pg_ctl' -D '$PGDATA' -m fast -w stop" >/dev/null 2>&1 || :
}
trap cleanup EXIT INT TERM

if [[ ${RWF_DEMO_RESET_HOURS:-0} =~ ^[1-9][0-9]*$ ]]; then
    reset_seconds=$(( RWF_DEMO_RESET_HOURS * 3600 ))
    (
        while true; do
            sleep "$reset_seconds"
            {
                echo "TRUNCATE users, articles, article_comments, article_favorites, follows, journal_logins, rwf_runtime.idempotency_keys RESTART IDENTITY CASCADE;"
                cat /opt/rwf/sql/fixtures.sql
            } | psql -X -v ON_ERROR_STOP=1 -1 >/dev/null 2>&1 || true
        done
    ) &
    reset_pid=$!
fi

rm -f /tmp/rwf.port
(cd /opt/rwf/app && exec ./app --serve 8000 /tmp/rwf.port) &
app_pid=$!

for _ in $(seq 1 100); do
    if [[ -s /tmp/rwf.port ]]; then break; fi
    if ! kill -0 "$app_pid" 2>/dev/null; then
        echo "RWF Journal failed to start" >&2
        exit 1
    fi
    sleep 0.1
done
[[ -s /tmp/rwf.port ]] || { echo "Timed out waiting for RWF Journal" >&2; exit 1; }

export PORT
envsubst '${PORT}' </opt/rwf/nginx.conf.template >/tmp/nginx.conf
nginx -c /tmp/nginx.conf -g 'daemon off;' &
nginx_pid=$!
wait -n "$app_pid" "$nginx_pid"
