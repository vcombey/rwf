#!/usr/bin/env bash
# Prepare a private Bazel package. The verified generator interprets the contract.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd -P)
out=$2
mkdir -p "$out"
# Rattle expects the root module of each AnTT library to be named Lib.antt.
stage_policy() {
    local app=$1 file
    for file in specs/policy.rt specs/lib.antt proofs/lib.antt; do
        [[ -s $app/$file ]] || { echo "Missing application verification source $file" >&2; exit 1; }
    done
    cp "$app/specs/policy.rt" "$out/"
    mkdir -p "$out/specs" "$out/proofs"
    cp "$app/specs/lib.antt" "$out/specs/Lib.antt"
    cp "$app/proofs/lib.antt" "$out/proofs/Lib.antt"
}
case $1 in
    policy) stage_policy "$3"; exit ;;
    generator)
        cp "$root"/compiler/*.rt "$root"/src/{encoding,json,pattern}.rt "$out/"
        ;;
    app)
        app=$3
        contract=$4
        cp "$root"/{src,host}/*.rt "$root/host/modules.txt" "$out/"
        cp "$root/http-client/lib.rt" "$out/http_client.rt"
        # Paths and source text are data, never interpolated into jq programs.
        (
            cd "$app"
            # Bound argv and process startup. Only integer slots enter the jq
            # program. Both paths and complete file contents remain data.
            pack() {
                local file i=0 fields= args=()
                while IFS= read -r -d '' file; do
                    case ${file#./} in routes/*) ;; */*) mkdir -p "$out/${file%/*}" ;; esac
                    args+=(--arg "k$i" "${file#./}" --rawfile "v$i" "$file")
                    fields+="${fields:+,}(\$k$i):\$v$i"
                    i=$((i+1))
                    if (( i == 64 )); then
                        jq -nc "${args[@]}" "{$fields}"
                        i=0 fields= args=()
                    fi
                done
                if (( i )); then jq -nc "${args[@]}" "{$fields}"; fi
            }
            find . -type d ! -name . \( -name '.*' -o -name build -o -name generated -o -name gen -o -name Gen -o -name vendor -o -name node_modules -o -name dist -o -name static -o -name tests -o -name proofs -o -name specs \) -prune -o -type f -name '*.rt' -print0 |
            pack
        ) | jq -sc '(add // {}) | del(.["offline.rt"])' > "$out/source.json"
        if command -v yaml2json >/dev/null; then
            yaml2json <"$contract/openapi.yaml" >"$out/openapi.input.json"
        elif command -v yq >/dev/null; then
            yq eval -o=json '.' "$contract/openapi.yaml" >"$out/openapi.input.json"
        else
            echo 'Install yaml2json (Haskell yaml) or yq (Mike Farah v4).' >&2
            exit 1
        fi
        if [[ -f $contract/messages.mf2.json ]]; then
            cp "$contract/messages.mf2.json" "$out/messages.input.json"
        else
            echo '{"default":"en","locales":{"en":{}}}' >"$out/messages.input.json"
        fi
        ;;
    *) exit 2 ;;
esac
if [[ $1 == generator ]]; then
    cp "$root/native/postgres.rt" "$out/pg.rt"
else
    cp "$root/native/postgres.rt" "$out/postgres.rt"
fi
# Separate crate so totality is the default even when the caller uses IO.
mkdir -p "$out/rwf_host/specs" "$out/rwf_host/proofs" "$out/rwf_host/tactic/proofs"
cp "$root/native/rules.rt" "$out/rwf_host/rules.rt"
cp "$root/native/specs/Lib.antt" "$out/rwf_host/specs/Lib.antt"
cp "$root/native/proofs/Lib.antt" "$out/rwf_host/proofs/Lib.antt"
cp "$root/native/proofs/Invariants.antt" "$out/rwf_host/proofs/Invariants.antt"
bash "$root/tools/coil.sh" "$out"
cat > "$out/BUILD.bazel" <<'BUILD'
load("@rattle//bazel:rules.bzl", "rattle_binary", "rattle_library")
rattle_binary(name = "app", root = "main.rt", proved = True,
              const_eval = True,
              specs = [], proofs = ["//" + package_name() + "/rwf_host/tactic:proofs/Lib.antt"], srcs = glob(["**/*.rt"]), deps = ["//" + package_name() + "/rwf_host:rwf_rules", "//" + package_name() + "/coil_dep:coil", "@rattle//library/std"])
BUILD

# A project can ship a core-free policy library with checked specifications.
# Stage every member or fail, so partial checkouts cannot silently lose proofs.
if [[ $1 == app && ( -e $3/specs || -e $3/proofs ) ]]; then
    for path in policy.rt policy; do
        if [[ -e $3/$path ]]; then
            echo "$path conflicts with the verification library specs/policy.rt" >&2
            exit 1
        fi
    done
    stage_policy "$app"
    cat > "$out/BUILD.bazel" <<'BUILD'
load("@rattle//bazel:rules.bzl", "rattle_binary", "rattle_library")
rattle_library(name = "policy", root = "policy.rt", srcs = ["policy.rt"], uses_core = False)
rattle_binary(name = "app", root = "main.rt", proved = True, const_eval = True,
              specs = [], proofs = ["//" + package_name() + "/rwf_host/tactic:proofs/Lib.antt"], srcs = glob(["**/*.rt"], exclude = ["policy.rt"]),
              deps = ["//" + package_name() + "/rwf_host:rwf_rules", "//" + package_name() + "/coil_dep:coil", ":policy", "@rattle//library/std"])
BUILD
fi

# Ask AnTT to discharge the host's thread-local drop obligations.
cat >"$out/rwf_host/BUILD.bazel" <<'BUILD'
load("@rattle//bazel:rules.bzl", "rattle_library")
rattle_library(name = "rwf_rules", root = "rules.rt", srcs = ["rules.rt"],
               visibility = ["//visibility:public"])
BUILD
cat >"$out/rwf_host/tactic/BUILD.bazel" <<'BUILD'
exports_files(["proofs/Lib.antt"])
BUILD
echo 'pub from Rattle.core.specs.Lemmas.Auto use auto as default_tactic' >"$out/rwf_host/tactic/proofs/Lib.antt"

# Separate packages keep Coil's proof tactic and the app's policy independent.
cat >"$out/coil_dep/BUILD.bazel" <<'BUILD'
load("@rattle//bazel:rules.bzl", "rattle_library")
rattle_library(name = "coil", visibility = ["//visibility:public"], deps = ["@rattle//library/std"])
BUILD

# Only applications using oauth:: or mail:: need native C dependencies.
if [[ $1 == app ]]; then
    cc_deps=()
    axioms=()
    cc_rules=()
    if jq -e 'any(.[]; test("\\boauth::"))' "$out/source.json" >/dev/null; then
        cp "$root/native/oauth_crypto.c" "$root/native/oauth_native.rt" "$out/"
        printf '%s\n' 'pub mod federation;' 'mod oidc;' 'mod oauth_native;' >>"$out/modules.txt"
        printf '\npub use crate::federation as oauth;\npub use crate::federation::{Provider, Identity, Access, OAuthError};\n' >>"$out/rwf.rt"
        cc_deps+=(":oauth_crypto")
        axioms+=("app::oauth_native::*")
        cc_rules+=('cc_library(name = "oauth_crypto", srcs = ["oauth_crypto.c"], linkopts = ["-lcurl", "-lcrypto", "-pthread"])')
    else
        rm -f "$out/federation.rt" "$out/oidc.rt"
    fi
    if jq -e 'any(.[]; test("\\bmail::"))' "$out/source.json" >/dev/null; then
        cp "$root/native/mail_native.c" "$root/native/mail_native.rt" "$out/"
        printf '%s\n' 'pub mod mailer;' 'mod mail_types;' 'mod mail_mime;' 'mod mail_native;' >>"$out/modules.txt"
        printf '\npub use crate::mailer as mail;\npub use crate::mailer::{Address, Attachment, Mail, MailError, RenderedMail, Sent};\n' >>"$out/rwf.rt"
        cc_deps+=(":mail_native")
        axioms+=("app::mail_native::*")
        cc_rules+=('cc_library(name = "mail_native", srcs = ["mail_native.c"], linkopts = ["-lcurl", "-pthread"])')
    else
        rm -f "$out/mailer.rt" "$out/mail_mime.rt" "$out/mail_types.rt"
    fi
    if (( ${#cc_deps[@]} > 0 )); then
        cc_deps_str=$(printf '"%s", ' "${cc_deps[@]}")
        cc_deps_str=${cc_deps_str%, }
        axioms_str=$(printf '"%s", ' "${axioms[@]}")
        axioms_str=${axioms_str%, }
        {
            echo 'load("@rules_cc//cc:cc_library.bzl", "cc_library")'
            sed "/^rattle_binary(name = \"app\"/a\\
              cc_deps = [${cc_deps_str}], foreign_stack = 524288, axioms = [${axioms_str}],
" "$out/BUILD.bazel"
            printf '%s\n' "${cc_rules[@]}"
        } >"$out/BUILD.native"
        mv "$out/BUILD.native" "$out/BUILD.bazel"
    fi
fi

if [[ $1 == app && -f $3/offline.rt ]]; then
    # Keep each theorem within AnTT's evaluation budget. Verify the driver
    # and shared codecs independently, including in Journal with OAuth + mail.
    cat > "$out/rwf_support.rt" <<'SUPPORT'
#![dialect(Rust)]
pub mod encoding;
pub mod json;
pub mod pattern;
pub mod crypto;
pub mod wire;
pub mod http_client;
mod coil_transport;
SUPPORT
    if [[ -f $out/mail_types.rt ]]; then
        # The MIME encoder and its validated inputs need no runtime or C FFI.
        printf '%s\n' 'pub mod mail_types;' 'pub mod mail_mime;' >> "$out/rwf_support.rt"
        sed -i -e 's/^mod mail_types;$/use rwf_support::{mail_types, mail_mime};/' \
            -e '/^mod mail_mime;$/d' "$out/modules.txt"
    fi
    sed -i -e 's/^mod encoding;$/use rwf_support::{encoding, json, pattern, crypto, wire, http_client};/' \
        -e '/^mod wire;$/d' -e '/^mod http_client;$/d' -e '/^mod coil_transport;$/d' \
        -e '/^mod json;$/d' -e '/^mod pattern;$/d' -e '/^mod crypto;$/d' "$out/modules.txt"
    sed -i 's/pub(crate) fn sha256/pub fn sha256/' "$out/crypto.rt"
    sed -i 's/^mod postgres;$/use rwf_postgres as postgres;/' "$out/modules.txt"
    sed -i 's/pub(crate) async fn checked_inner/pub async fn checked_inner/' "$out/postgres.rt"
    sed -i '/ deps = /s/deps = \[/deps = [":rwf_postgres", ":rwf_support", /' "$out/BUILD.bazel"
    cat >> "$out/BUILD.bazel" <<'BUILD'
rattle_library(name = "rwf_support", root = "rwf_support.rt", specs = [], proofs = [],
    srcs = ["rwf_support.rt", "encoding.rt", "json.rt", "pattern.rt", "crypto.rt", "wire.rt", "http_client.rt", "coil_transport.rt"] +
           glob(["mail_types.rt", "mail_mime.rt"], allow_empty = True),
    deps = ["//" + package_name() + "/rwf_host:rwf_rules", "//" + package_name() + "/coil_dep:coil", "@rattle//library/std"])
rattle_library(name = "rwf_postgres", root = "postgres.rt", srcs = ["postgres.rt"], specs = [], proofs = [],
    deps = ["//" + package_name() + "/rwf_host:rwf_rules", "//" + package_name() + "/coil_dep:coil", "@rattle//library/std"])
BUILD
fi
