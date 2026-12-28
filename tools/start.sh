#!/usr/bin/env bash
# A local preview owns its database. rwf dev remains the explicit database path.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd -P)
app=$1 port=$2
export RWF_PREVIEW=1
source "$root/tools/sql-files.sh"

# Watch the server's first listening announcement on the host, including
# when the server runs in a container. Keep forwarding logs while waiting.
preview_output() {
    local line url opener=xdg-open
    local ready='^RWF (http://127[.]0[.]0[.]1:[0-9]{1,5})[[:space:]]'
    while IFS= read -r line; do
        printf '%s\n' "$line"
        [[ $line =~ $ready ]] || continue
        url=${BASH_REMATCH[1]}
        if [[ $(uname -s) == Darwin ]]; then opener=open; fi
        if command -v "$opener" >/dev/null; then
            echo 'RWF · Press Enter to open in your default browser.'
            (
                while IFS= read -r input; do
                    [[ -z $input ]] || continue
                    "$opener" "$url" </dev/null >/dev/null 2>&1 ||
                        echo "RWF · Could not open your browser. Visit $url" >&2
                done
            ) <&3 &
            reader=$!
            trap 'kill "$reader" 2>/dev/null || :' EXIT
        fi
        cat
        break
    done
}
if [[ -t 0 && -t 1 ]]; then
    exec 3<&0
    exec > >(preview_output) 3<&-
fi

native_ready() {
    [[ $(uname -sm) == 'Linux x86_64' ]] || return 1
    if [[ -z ${RATTLE_ROOT:-} ]]; then
        local compiler
        compiler=$(command -v rattle) || return 1
        compiler=$(readlink -f "$compiler") || return 1
        export RATTLE_ROOT=${compiler%/build/rattle}
    fi
    [[ -x $RATTLE_ROOT/build/rattle && -f $RATTLE_ROOT/MODULE.bazel && -w $RATTLE_ROOT ]] || return 1
    command -v yaml2json >/dev/null || command -v yq >/dev/null || return 1
    local program
    for program in bazel jq curl openssl; do command -v "$program" >/dev/null || return 1; done
    if [[ -f $app/offline.rt ]]; then
        node -e 'process.exit(Number(process.versions.node.split(".")[0]) < 20 ? 1 : 0)' 2>/dev/null || return 1
        local wasm
        wasm=$(rustc --print target-libdir --target wasm32-unknown-unknown 2>/dev/null) || return 1
        [[ -d $wasm ]] || return 1
    fi
    if (( ${#sql[@]} )); then
        if command -v pg_config >/dev/null; then export PATH="$PATH:$(pg_config --bindir)"; fi
        for program in initdb pg_ctl psql; do command -v "$program" >/dev/null || return 1; done
    fi
}
if ! native_ready; then
    if [[ ${RWF_CONTAINER:-} == 1 ]]; then echo 'Incomplete Rattle container toolchain' >&2; exit 1; fi
    exec bash "$root/tools/container.sh" "$app" "$port"
fi

unset DATABASE_URL PGHOSTADDR PGSERVICE PGSERVICEFILE PGOPTIONS PGDATA PGPASSWORD PGSSLMODE PGREQUIREAUTH
export PGHOST=127.0.0.1 PGDATABASE=rwf PGUSER=rwf PGPORT=1
echo 'RWF · The first build can take several minutes. Press Ctrl+C to stop.'
if (( ! ${#sql[@]} )); then exec "$root/rwf" dev --app "$app" --port "$port"; fi

echo 'RWF · Temporary PostgreSQL database. Changes last until you stop the server.'
tmp=$(mktemp -d /tmp/rwf-pg-XXXXXXXX)
server=
cleanup() {
    if [[ -n $server ]]; then kill "$server" 2>/dev/null || :; wait "$server" || :; fi
    if [[ -f $tmp/data/postmaster.pid ]]; then
        pg_ctl -D "$tmp/data" -m fast -w stop >/dev/null || return 1
    fi
    rm -r "$tmp"
}
trap cleanup EXIT
trap 'exit 0' INT TERM
# Only the private Unix socket can administer this cluster. The Rattle driver
# needs passwordless loopback access, limited to a per-run application role.
PGUSER=rwf_$(openssl rand -hex 12)
initdb -D "$tmp/data" --no-locale --encoding=UTF8 -U postgres --auth-local=trust --auth-host=reject >/dev/null
printf 'local all all trust\nhost rwf %s 127.0.0.1/32 trust\n' "$PGUSER" >"$tmp/data/pg_hba.conf"
for attempt in {1..5}; do
    PGPORT=$((20000 + RANDOM))
    [[ $PGPORT != "$port" ]] || continue
    if pg_ctl -D "$tmp/data" -l "$tmp/log" -o "-h 127.0.0.1 -p $PGPORT -k $tmp" -w start >/dev/null; then break; fi
done
[[ -f $tmp/data/postmaster.pid ]] || { cat "$tmp/log" >&2; exit 1; }
psql -X -h "$tmp" -U postgres -d postgres -v ON_ERROR_STOP=1 \
    -c "CREATE ROLE $PGUSER LOGIN" -c "CREATE DATABASE rwf OWNER $PGUSER" >/dev/null
sql+=("$root/src/refresh.sql")
if [[ -f $app/offline.rt ]]; then
    # Provision the replica role privately. The app role never gets CREATEROLE.
    psql -X -h "$tmp" -U postgres -v ON_ERROR_STOP=1 \
        -c "CREATE ROLE rwf_sync NOLOGIN NOSUPERUSER NOBYPASSRLS" \
        -c "GRANT rwf_sync TO $PGUSER WITH ADMIN OPTION" >/dev/null
    sql+=("$root/src/offline.sql")
fi
args=()
for file in "${sql[@]}"; do args+=(-f "$file"); done
psql -X -h "$tmp" -v ON_ERROR_STOP=1 -1 "${args[@]}" >/dev/null
"$root/rwf" dev --app "$app" --port "$port" &
server=$!
wait "$server"
