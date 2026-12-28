#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd -P)
cli=$root/rwf
tmp=$(mktemp -d "${TMPDIR:-/tmp}/rwf-format-XXXXXXXX")
trap 'rm -r "$tmp"' EXIT
trap 'echo "Formatter test failed at line $LINENO" >&2; cat "$tmp/out" "$tmp/err" >&2' ERR
cd "$tmp"
shared=$tmp/rwf
ln -s "$cli" "$shared"
mkdir routes
echo 'openapi: 3.2.1' >openapi.yaml
awk '{printf "%s\r\n",$0}' >original <<'SAMPLE'
#![dialect(Rust)]
// html! { <unfinished> }
/* /* sql!(bad, "SELECT FROM") */ */
macro_rules! example { () => { html! { <p></p> } }; }
async fn example() {
    let literal = r##"html! { <b> } "sql!(bad,""##;
    let items = sql!(names as Name,"SELECT id,name FROM names WHERE name='café  🐈' AND id=$1", f(1,2)).await?;
    sql!("DELETE FROM names WHERE id={user.id} AND value='{not_a_binding}' RETURNING id").await?;
    sql!(as Person,r#"SELECT name AS "person.name" FROM people WHERE id={user.id}"#).await?;
    sql!(remove,"DELETE FROM names WHERE id=$1 RETURNING id", id).await?;
    html!{<ui-list title = {format!("{} > {}", 1, 0)}>for item in items {
        <a href={link(&item)} hx-boost={true}>{item.name}{"   "}</a>
        {if show { html!{<b>{"}"}</b>} } else { html! {} }}
    }</ui-list><br/>}
    html!{<Card {name} title = "News"><p>Bonjour {name} !</p><p>L'article de <em>{name}</em> et <em>Léa</em>.</p><Footer/></Card>}
    html!{<p>{"Bonjour "}{name}{" !"}</p><p>Bonjour{" "}{name} !</p>}
    html!{<footer class="flex flex-wrap gap-2 empty:hidden"><Tags items={a.tags} /></footer><p>Voir <Tags /> ici.</p>}
    html!{<p>
        Separate each tag with a comma.
    </p>}
}
SAMPLE
cp original routes/get.rt
for dir in generated vendor .cache node_modules dist build gen Gen; do
    mkdir -p "$dir"
    echo 'html! { <oops> }' >"$dir/broken.rt"
done
ln -s generated/broken.rt skip.rt
echo 'def oops():' >ignore.txt
expect() {
    local code=$1 status=0
    shift
    "$@" >"$tmp/out" 2>"$tmp/err" || status=$?
    if [[ $code != "$status" ]]; then
        cat "$tmp/out" "$tmp/err" >&2
        echo "Expected $code from $*, got $status" >&2
        exit 1
    fi
}
(cd routes && expect 1 "$shared" fmt --check)
grep -q get.rt out
expect 1 "$cli" fmt --check
grep -q routes/get.rt out
cmp original routes/get.rt
for broken in 'html! { <ui-button></ui-field> }' 'sql!(bad, "SELECT FROM")'; do
    echo "$broken" >routes/z.rt
    expect 2 "$cli" fmt
    grep -q 'z.rt' err
    cmp original routes/get.rt
done
echo 'html! {}' >routes/z.rt
(cd routes && expect 0 "$cli" format get.rt)
grep -q get.rt out
head -6 original >original-head
head -6 routes/get.rt | cmp original-head -
if grep -v $'\r$' routes/get.rt; then exit 1; fi
tr -d '\r' <routes/get.rt >normalized
sed -n '/<footer /,/<\/footer>/p' normalized >footer
diff -u - footer <<'EXPECTED'
      <footer class="flex flex-wrap gap-2 empty:hidden">
        <Tags items={a.tags} />
      </footer>
EXPECTED
while IFS= read -r text; do
    grep -Fq "$text" normalized || { cat normalized >&2; exit 1; }
done <<'EXPECTED'
sql!(names as Name, "
      SELECT id, name
name = 'café  🐈' AND id = $1
", f(1,2)).await?;
id = {user.id}
value = '{not_a_binding}'
sql!(as Person, r#"
sql!(remove, "
      DELETE FROM names
      <ui-list title={format!("{} > {}", 1, 0)}>
        for item in items {
          <a href={link(&item)} hx-boost={true}>
{"   "}
<b>{"}"}</b>
<br />
<Card {name} title="News">
<p>Bonjour {name} !</p>
<p>L'article de <em>{name}</em> et <em>Léa</em>.</p>
<p>Bonjour{" "}{name} !</p>
<p>Voir <Tags /> ici.</p>
<Footer />
EXPECTED
(cd routes && expect 0 "$shared" fmt --check)
expect 0 "$cli" fmt --check --app "$tmp"
expect 0 "$cli" fmt --check .
echo 'PASS Rattle HTML, PostgreSQL, idempotence, project discovery and batch errors'
