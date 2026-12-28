# Shared by start and db check. Never silently skip an older project's SQL.
export LC_ALL=C
shopt -s nullglob
for path in "$app"/[Mm]igrations "$app"/[Ff]ixtures.sql; do
    case ${path##*/} in
        Migrations) echo 'Rename Migrations/ to migrations/.' >&2; exit 1 ;;
        Fixtures.sql) echo 'Rename Fixtures.sql to fixtures.sql.' >&2; exit 1 ;;
    esac
done
sql=("$app"/migrations/*.sql)
if [[ -f $app/fixtures.sql ]]; then sql+=("$app/fixtures.sql"); fi
