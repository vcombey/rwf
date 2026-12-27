#!/usr/bin/env bash
# Verify Journal and the full OpenAPI refinement suite, then independently
# weaken constructors and widen bounds to confirm each proof is active.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd -P)
if [[ ${1:-} == --prepare ]]; then
    bash "$root/tools/stage.sh" generator "$2/gen"
    app=$root/examples/journal
    bash "$root/tools/stage.sh" app "$2/app" "$app" "$app"
    jq '.components.schemas.PageNumber.maximum = 214748365' \
        "$2/app/openapi.input.json" >"$2/wide.json"
    jq '.components.schemas.NewPassword.minLength = 6' \
        "$2/app/openapi.input.json" >"$2/short_password.json"
    jq 'del(.components.schemas.ArticleSlug.not)' \
        "$2/app/openapi.input.json" >"$2/dot_slug.json"
    fixtures=$root/tests/openapi
    bash "$root/tools/stage.sh" app "$2/refinements" "$fixtures/requests" "$root/starter"
    jq -f "$fixtures/refinements.jq" "$fixtures/requests.json" >"$2/refinements/openapi.input.json"
    exit
fi
inputs=$1
shift
bazel_args=("$@")
cd "${RATTLE_ROOT:?Set RATTLE_ROOT to a prepared Rattle workspace}"
tmp=$(mktemp -d "$PWD/rwf_pagination_XXXXXXXX")
trap 'rm -r "$tmp"' EXIT
cp -R "$inputs/gen" "$inputs/app" "$inputs/refinements" "$tmp/"
pkg=${tmp##*/}
bazel build "//$pkg/gen:app" "${bazel_args[@]}"
generator=$PWD/bazel-bin/$pkg/gen/app
# Use the same checked replica plan as rwf build, including the selected routes.
node "$root/tools/offline/catalog.mjs" "$root/examples/journal" "$tmp/app"
generate() { (cd "$tmp/app" && "$generator"); }
generate
bazel build "//$pkg/app:app" "${bazel_args[@]}"
bash "$root/tests/negative.sh" "$tmp/app" --smoke
# Corrupt only the title constructor. The field invariant must still prevent
# construction of a value that the original schema would reject.
file="$tmp/app/generated.rt"
sed '/^impl ArticleFormTitle {$/,/^}$/s/if count > 200 /if count > 201 /' "$file" >"$tmp/bad"
grep -q 'if count > 201 ' "$tmp/bad"
mv "$tmp/bad" "$file"
if bazel build "//$pkg/app:app" "${bazel_args[@]}" >"$tmp/log" 2>&1 || ! grep -q 'ArticleFormTitle.*from_validated' "$tmp/log"; then
    tail -100 "$tmp/log" >&2
    exit 1
fi
echo 'PASS the generated maxLength invariant rejects a weakened title check'
cp "$inputs/wide.json" "$tmp/app/openapi.input.json"
generate
# 214748365 * 10 is the first offset above i32::MAX. The other page
# calculations still fit, so an unrelated compiler error cannot pass.
if bazel build "//$pkg/app:app" "${bazel_args[@]}" >"$tmp/log" 2>&1 || ! grep -q 'page_offset' "$tmp/log"; then
    tail -100 "$tmp/log" >&2
    exit 1
fi
echo 'PASS widening PageNumber.maximum invalidates the offset proof'
cp "$inputs/short_password.json" "$tmp/app/openapi.input.json"
generate
if bazel build "//$pkg/app:app" "${bazel_args[@]}" >"$tmp/log" 2>&1 || ! grep -q 'password_requires_eight_characters' "$tmp/log"; then
    tail -100 "$tmp/log" >&2
    exit 1
fi
echo 'PASS weakening NewPassword.minLength invalidates the password law proof'
cp "$inputs/dot_slug.json" "$tmp/app/openapi.input.json"
generate
if bazel build "//$pkg/app:app" "${bazel_args[@]}" >"$tmp/log" 2>&1 || ! grep -q 'article_slug_cannot_be_a_dot_segment' "$tmp/log"; then
    tail -100 "$tmp/log" >&2
    exit 1
fi
echo 'PASS dropping ArticleSlug dot-segment exclusion invalidates the slug law proof'

# Formally prove all 60+ generated refinement domains and downstream #[total]
# consumers (safe_div, total_cents, first_tag, uuid_hyphen, date_sep, etc.).
(cd "$tmp/refinements" && "$generator")
sed '/^fn main() { host::main(); }$/d' "$tmp/refinements/main.rt" >"$tmp/refinements/entry"
cat "$root/tests/openapi/refinements.rt" >>"$tmp/refinements/entry"
mv "$tmp/refinements/entry" "$tmp/refinements/main.rt"
bazel build "//$pkg/refinements:app" "${bazel_args[@]}"
"$PWD/bazel-bin/$pkg/refinements/app"
echo 'PASS Rattle formally proved all refinement domains and downstream total consumers'

# Falsify individual domain checks to confirm each ghost invariant is enforced.
cp "$tmp/refinements/generated.rt" "$tmp/refinements/generated.good.rt"
falsify() {
    local domain=$1 pattern=$2 replace=$3
    cp "$tmp/refinements/generated.good.rt" "$tmp/refinements/generated.rt"
    sed "/^impl $domain {\$/,/^}\$/s|$pattern|$replace|" "$tmp/refinements/generated.rt" >"$tmp/bad"
    if cmp -s "$tmp/bad" "$tmp/refinements/generated.rt"; then
        echo "Falsification rewrite did not match for $domain" >&2
        exit 1
    fi
    mv "$tmp/bad" "$tmp/refinements/generated.rt"
    if bazel build "//$pkg/refinements:app" "${bazel_args[@]}" >"$tmp/log" 2>&1 || ! grep -q "$domain.*from_validated" "$tmp/log"; then
        tail -100 "$tmp/log" >&2
        echo "Expected proof rejection after weakening $domain" >&2
        exit 1
    fi
    echo "PASS ghost invariant rejects weakened $domain check"
}
falsify ExcludedInts 'if value == 13 ' 'if false '
falsify NonEmptyTags 'if value.len() < 1 ' 'if false '
falsify Price 'if scaled > 99999999 ' 'if scaled > 100000000 '
falsify EmailField 'if !rwf_rules::is_email(value.as_str()) ' 'if false '
falsify Latin 'if !rwf_rules::bytes_in_ranges([^{]*' 'if false '
