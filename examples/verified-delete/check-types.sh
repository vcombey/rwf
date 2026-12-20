#!/bin/sh
# Isolated comparison only. Never serve the unproved executable.
set -eu
cd "$(dirname "$0")"
tmp=$(mktemp -d "${TMPDIR:-/tmp}/rwf-types-XXXXXXXX")
trap 'find "$tmp" -type f -delete; rmdir "$tmp"' EXIT
cp src/*.rt "$tmp/"
tests=$(cd ../../tests && pwd -P)
build() {
    (cd "$tmp" && bash "$tests/compile.sh" journal)
}
reject() {
    sed "$2" src/routes.rt > "$tmp/routes.rt"
    if build > "$tmp/out" 2>&1 || ! grep -q "$3" "$tmp/out"; then
        cat "$tmp/out"
        echo "Unexpected result for $1" >&2
        exit 1
    fi
    echo "PASS rejected $1"
    head -5 "$tmp/out"
}
build
if [ "${1-}" = --postgres ]; then
    bash test.sh "$tmp/journal"
fi
reject 'comments outside HTML' '/^    let post = sql!/i\
    let _ = db.comments("SELECT body FROM article_comments", slug);
' comments
reject 'wrong SQL parameter' 's/delete_comment(comment, user, slug)/delete_comment(slug, user, comment)/' CommentId
reject 'HTML returned regardless of format' '/^    let post = sql!/i\
    return Some(super::rwf::Html(String::new()));
' Html
reject 'mismatched HTML tags' 's|</h1>|</h2>|' 'matching_html_tag'
reject 'raw string in a typed link' 's|article_url(slug)|"raw"|' Link
reject 'string in a Boolean attribute' 's|hx-boost={true}|hx-boost={"true"}|' bool
reject 'unconditional HTTP success' '/^    sql!(db, delete_comment/i\
    return 204u16;
' DeleteResponse
reject 'invented row count' '/^    sql!(db, delete_comment/i\
    return DeleteResponse(1);
' 'expected a value'
# Positive control for the terse diagnostic above. If the field is made public
# the exact same attempt to construct a response should compile.
sed 's/pub struct DeleteResponse(u32)/pub struct DeleteResponse(pub u32)/' src/rwf.rt > "$tmp/rwf.rt"
build
echo "PASS public constructor allows the invented row count"
