#!/usr/bin/env bash
# Offline end-to-end test suite for RWF's stateless AEAD cookies (ChaCha20-Poly1305)
# and user-owned OpenAPI OAuth 2.0 / OIDC helper routes (Rattle + OpenSSL/libcurl).
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd -P)
tests=$root/tests
journal=$root/examples/journal
tmp=$(mktemp -d "${TMPDIR:-/tmp}/rwf-oauth-XXXXXXXX")
provider_pid=
cleanup() {
    if [[ -n $provider_pid ]]; then kill "$provider_pid" 2>/dev/null || :; wait "$provider_pid" 2>/dev/null || :; fi
    rm -rf "$tmp"
}
trap cleanup EXIT

mkdir -p "$tmp/mock"
python3 "$tests/oauth_provider.py" "$tmp/mock" &
provider_pid=$!
for ((i=0; i<100; i++)); do
    if [[ -s $tmp/mock/ready.json ]]; then break; fi
    kill -0 "$provider_pid" 2>/dev/null || { echo 'Mock HTTPS provider failed to start' >&2; exit 1; }
    sleep 0.05
done
[[ -s $tmp/mock/ready.json ]] || { echo 'Timed out waiting for mock HTTPS provider' >&2; exit 1; }

port=$(jq -r .port "$tmp/mock/ready.json")
ca=$(jq -r .ca "$tmp/mock/ready.json")
issuer="https://127.0.0.1:$port"
origin="https://journal.example.test"

# Build the RWF generator once.
bash "$root/tools/stage.sh" generator "$tmp/generator"
(cd "$tmp/generator" && bash "$tests/compile.sh" generator)
generator=$tmp/generator/generator

# Helper: execute one HTTP/1.1 request against a binary via --request.
req_status= req_location= req_session= req_oauth= req_oauth_cleared= req_body= req_headers=
http_req() {
    local bin=$1 method=$2 path=$3 cookie=${4:-} body=${5:-}
    shift $(( $# < 5 ? $# : 5 ))
    local len
    len=$(printf %s "$body" | wc -c)
    {
        printf '%s %s HTTP/1.1\r\n' "$method" "$path"
        local has_host=0
        for h in "$@"; do
            case $h in Host:*|host:*) has_host=1 ;; esac
            printf '%s\r\n' "$h"
        done
        if (( ! has_host )); then printf 'Host: journal.example.test\r\n'; fi
        if [[ -n $cookie ]]; then printf 'Cookie: %s\r\n' "$cookie"; fi
        if [[ -n $body ]]; then printf 'Content-Type: application/x-www-form-urlencoded\r\n'; fi
        printf 'Content-Length: %d\r\n\r\n%s' "$len" "$body"
    } | "$bin" --request >"$tmp/resp"
    LC_ALL=C sed -n $'/^\r$/q;s/\r$//;p' "$tmp/resp" >"$tmp/resp.headers"
    local start
    start=$(awk '{n+=length($0)+2} END {print n+3}' "$tmp/resp.headers")
    tail -c "+$start" "$tmp/resp" >"$tmp/resp.body"
    req_headers=$(cat "$tmp/resp.headers")
    req_body=$(cat "$tmp/resp.body")
    req_status=$(awk 'NR==1 {print $2}' "$tmp/resp.headers")
    req_location=$(sed -n 's/^Location: //p' "$tmp/resp.headers")
    req_session=$(sed -n 's/^Set-Cookie: \(rwf_session=[^;]*\).*/\1/p' "$tmp/resp.headers" | tail -1)
    req_oauth=$(sed -n 's/^Set-Cookie: \(rwf_oauth=[^;]*\).*/\1/p' "$tmp/resp.headers" | tail -1)
    if grep -q '^Set-Cookie: rwf_oauth=; .*Max-Age=0' "$tmp/resp.headers"; then req_oauth_cleared=1; else req_oauth_cleared=0; fi
}

check_https_session() {
    local attrs required
    attrs=$(sed -n 's/^Set-Cookie: rwf_session=[^;]*; //p' "$tmp/resp.headers")
    for required in HttpOnly SameSite=Lax Max-Age=2592000 Secure; do
        [[ "; $attrs;" == *"; $required;"* ]] || {
            echo "Missing HTTPS session cookie attribute $required" >&2
            exit 1
        }
    done
}

csrf_from_body() {
    sed -n 's/.*name="_csrf" value="\([^"]*\)".*/\1/p' "$tmp/resp.body" | head -1
}

set_mock() {
    printf '%s\n' "$1" >"$tmp/mock/mock.json"
}

token_calls() {
    jq -r .token_calls "$tmp/mock/stats.json"
}

qparam() {
    python3 -c 'import sys, urllib.parse as u; q=u.parse_qs(u.urlsplit(sys.argv[1]).query); print(q.get(sys.argv[2],[""])[0])' "$1" "$2"
}

export RWF_SESSION_KEY="test-session-secret-key-for-oauth-suite"

# 1. Test unmodified Journal: OpenAPI routes (/auth/google, /auth/microsoft), button gating, CSRF, Host/Origin,
#    Microsoft tenant UUID validation, and stateless AEAD cookie tamper/key rejection.
bash "$root/tools/stage.sh" app "$tmp/journal_app" "$journal" "$journal"
(cd "$tmp/journal_app" && "$generator" && bash "$tests/compile.sh" journal)
jbin=$tmp/journal_app/journal

(
    unset RWF_ORIGIN RWF_OAUTH_ORIGIN RWF_GOOGLE_ID RWF_GOOGLE_SECRET RWF_MICROSOFT_ID RWF_MICROSOFT_SECRET RWF_MICROSOFT_TENANT
    http_req "$jbin" GET /login
    [[ $req_status == 200 && -n $req_session ]]
    [[ $req_body != *'action="/auth/google"'* ]]
    [[ $req_body != *'action="/auth/microsoft"'* ]]
    csrf=$(csrf_from_body)
    anon=$req_session
    # Tampered AEAD session cookie must be rejected on CSRF-protected POST.
    http_req "$jbin" POST /auth/google "${anon}X" "_csrf=$csrf"
    [[ $req_status == 403 ]]
    # Cookie encrypted with a different key must be rejected.
    RWF_SESSION_KEY="different-key" http_req "$jbin" POST /auth/google "$anon" "_csrf=$csrf"
    [[ $req_status == 403 ]]
    # Valid session cookie, but Google provider unconfigured -> 400.
    http_req "$jbin" POST /auth/google "$anon" "_csrf=$csrf"
    [[ $req_status == 400 ]]
    RWF_ORIGIN=$origin http_req "$jbin" GET /login
    check_https_session
)
(
    export RWF_OAUTH_ORIGIN=$origin RWF_GOOGLE_ID=journal RWF_GOOGLE_SECRET=fixture-secret
    export RWF_MICROSOFT_ID=journal RWF_MICROSOFT_SECRET=fixture-secret RWF_MICROSOFT_TENANT=common
    http_req "$jbin" GET /login
    [[ $req_status == 200 ]]
    check_https_session
    grep -Fq 'action="/auth/google"' "$tmp/resp.body"
    [[ $req_body != *'action="/auth/microsoft"'* ]]
    csrf=$(csrf_from_body)
    anon=$req_session
    http_req "$jbin" POST /auth/google "$anon" '_csrf=bad'
    [[ $req_status == 403 ]]
    http_req "$jbin" POST /auth/google "$anon" "_csrf=$csrf" 'Host: evil.example.test'
    [[ $req_status == 403 ]]
    http_req "$jbin" POST /auth/google "$anon" "_csrf=$csrf" 'Origin: https://evil.example.test'
    [[ $req_status == 403 ]]
    http_req "$jbin" POST /auth/google "$anon" "_csrf=$csrf" 'HX-Request: true'
    [[ $req_status == 400 ]]
    export RWF_MICROSOFT_TENANT=00000000-0000-4000-8000-000000000001
    http_req "$jbin" GET /login
    grep -Fq 'action="/auth/microsoft"' "$tmp/resp.body"
)
echo 'PASS unmodified Journal OpenAPI OAuth routes, AEAD cookie tamper/key checks, CSRF, Host/Origin and Microsoft tenant validation'

# 2. Build a Journal copy with user-defined OpenAPI routes pointing at our local HTTPS mock provider.
cp -R "$journal" "$tmp/test_src"
python3 - "$tmp/test_src/openapi.yaml" <<'PY'
import sys, yaml
path = sys.argv[1]
with open(path) as f:
    doc = yaml.safe_load(f)
start_resp = doc['paths']['/auth/google']['post']['responses']
cb_resp = doc['paths']['/auth/google/callback']['get']['responses']
empty_body = {'$ref': '#/components/requestBodies/EmptyForm'}
routes = [
    ('local', 'Local', False),
    ('scoped', 'Scoped', False),
    ('post-iss', 'PostIss', False),
    ('delegate-oidc', 'DelegateOidc', True),
    ('delegate-oauth', 'DelegateOauth', True),
]
for slug, name, signed in routes:
    sec = [{'Session': []}] if signed else None
    p = {'operationId': f'start{name}', 'tags': ['Account'], 'summary': f'Start {name}', 'responses': start_resp, 'requestBody': empty_body}
    g = {'operationId': f'callback{name}', 'tags': ['Account'], 'summary': f'Callback {name}', 'responses': cb_resp}
    if sec:
        p['security'] = sec
        g['security'] = sec
    doc['paths'][f'/auth/{slug}'] = {'post': p}
    doc['paths'][f'/auth/{slug}/callback'] = {'get': g}
with open(path, 'w') as f:
    yaml.safe_dump(doc, f, sort_keys=False)
PY

write_login_pair() {
    local slug=$1 name=$2 prov_expr=$3 expect_access=$4
    mkdir -p "$tmp/test_src/routes/auth/$slug/callback"
    cat >"$tmp/test_src/routes/auth/$slug/post.rt" <<RATTLE
#![dialect(Rust)]
use crate::rwf::*;
use crate::generated::*;

pub async fn action(_ctx: Context, _input: EmptyForm) -> Action<Start${name}Response> {
    match oauth::begin($prov_expr, url!(/auth/$slug/callback)).await {
        Ok(redirect) => Ok(Start${name}Response::Status303(redirect)),
        Err(OAuthError::Forbidden) => Ok(Start${name}Response::Status403(String::new())),
        Err(OAuthError::BadRequest) => Ok(Start${name}Response::Status400(String::new())),
    }
}
RATTLE
    cat >"$tmp/test_src/routes/auth/$slug/callback/get.rt" <<RATTLE
#![dialect(Rust)]
use crate::rwf::*;
use crate::generated::*;

pub async fn action(_ctx: Context) -> Action<Callback${name}Response> {
    match oauth::login($prov_expr, url!(/auth/$slug/callback)).await {
        Ok((identity, access)) => {
            if $expect_access {
                let a = access.expect("expected delegated access");
                assert_eq!(a.token, "fixture-access");
                assert_eq!(a.scopes, "files.read");
            } else {
                assert!(access.is_none(), "login alone must not expose access token");
            }
            Ok(Callback${name}Response::Status303(crate::auth::sign_in_identity(identity).await?))
        }
        Err(OAuthError::Forbidden) => Ok(Callback${name}Response::Status403(String::new())),
        Err(OAuthError::BadRequest) => Ok(Callback${name}Response::Status400(String::new())),
    }
}
RATTLE
}

write_delegate_pair() {
    local slug=$1 name=$2 prov_expr=$3 offline=$4
    mkdir -p "$tmp/test_src/routes/auth/$slug/callback"
    cat >"$tmp/test_src/routes/auth/$slug/post.rt" <<RATTLE
#![dialect(Rust)]
use crate::rwf::*;
use crate::generated::*;

pub async fn action(_user: SignedIn, _input: EmptyForm) -> Action<Start${name}Response> {
    match oauth::begin($prov_expr, url!(/auth/$slug/callback)).await {
        Ok(redirect) => Ok(Start${name}Response::Status303(redirect)),
        Err(OAuthError::Forbidden) => Ok(Start${name}Response::Status403(String::new())),
        Err(OAuthError::BadRequest) => Ok(Start${name}Response::Status400(String::new())),
    }
}
RATTLE
    cat >"$tmp/test_src/routes/auth/$slug/callback/get.rt" <<RATTLE
#![dialect(Rust)]
use crate::rwf::*;
use crate::generated::*;

pub async fn action(_user: SignedIn) -> Action<Callback${name}Response> {
    match oauth::delegate($prov_expr, url!(/auth/$slug/callback)).await {
        Ok(access) => {
            assert_eq!(access.token, "fixture-access");
            assert_eq!(access.scopes, "files.read");
            if $offline {
                assert_eq!(access.expires_in, Some(60));
                assert_eq!(access.renewal.as_deref(), Some("fixture-renewal"));
            } else {
                assert!(access.renewal.is_none());
            }
            Ok(Callback${name}Response::Status303(Redirect::To(url!(/settings).page())))
        }
        Err(OAuthError::Forbidden) => Ok(Callback${name}Response::Status403(String::new())),
        Err(OAuthError::BadRequest) => Ok(Callback${name}Response::Status400(String::new())),
    }
}
RATTLE
}

write_login_pair local Local "Provider::oidc(\"local\", \"$issuer\")" false
write_login_pair scoped Scoped "Provider::oidc(\"scoped\", \"$issuer\").with_scopes(\"files.read\")" true
write_login_pair post-iss PostIss "Provider::oidc(\"post_iss\", \"$issuer/post\")" false
write_delegate_pair delegate-oidc DelegateOidc "Provider::oidc(\"delegate_oidc\", \"$issuer\").delegate(\"files.read\").offline()" true
write_delegate_pair delegate-oauth DelegateOauth "Provider::oauth(\"delegate_oauth\", \"$issuer/oauth2\", \"files.read\")" false

bash "$root/tools/stage.sh" app "$tmp/test_app" "$tmp/test_src" "$tmp/test_src"
(cd "$tmp/test_app" && "$generator" && bash "$tests/compile.sh" app)
tbin=$tmp/test_app/app

# Link simulated external identities for Camille in this disposable test database.
psql -X -v ON_ERROR_STOP=1 -c "
  DELETE FROM journal_logins WHERE subject = 'reader-42';
  INSERT INTO journal_logins (issuer, subject, user_id)
  SELECT '$issuer', 'reader-42', id FROM users WHERE username = 'camille';
  INSERT INTO journal_logins (issuer, subject, user_id)
  SELECT '$issuer/post', 'reader-42', id FROM users WHERE username = 'camille';
" >/dev/null

export RWF_OAUTH_ORIGIN=$origin
export RWF_LOCAL_ID=journal RWF_LOCAL_SECRET=fixture-secret
export RWF_SCOPED_ID=journal RWF_SCOPED_SECRET=fixture-secret
export RWF_POST_ISS_ID=journal RWF_POST_ISS_SECRET=fixture-secret
export RWF_DELEGATE_OIDC_ID=journal RWF_DELEGATE_OIDC_SECRET=fixture-secret
export RWF_DELEGATE_OAUTH_ID=journal RWF_DELEGATE_OAUTH_SECRET=fixture-secret
export SSL_CERT_FILE=$ca

# Verify untrusted TLS certificate is rejected without SSL_CERT_FILE.
set_mock '{}'
http_req "$tbin" GET /login
anon=$req_session csrf=$(csrf_from_body)
SSL_CERT_FILE=/dev/null http_req "$tbin" POST /auth/local "$anon" "_csrf=$csrf"
[[ $req_status == 400 ]]
echo 'PASS untrusted TLS certificate rejected by libcurl/OpenSSL'

# Start OIDC login flow and verify redirect parameters, headers and encrypted rwf_oauth cookie.
http_req "$tbin" POST /auth/local "$anon" "_csrf=$csrf"
[[ $req_status == 303 && -n $req_oauth ]]
grep -q '^Cache-Control: no-store' "$tmp/resp.headers"
grep -q '^Referrer-Policy: no-referrer' "$tmp/resp.headers"
grep -q '^Set-Cookie: rwf_oauth=.*; HttpOnly; SameSite=Lax; Max-Age=300; Secure' "$tmp/resp.headers"
loc=$req_location
oauth_cookie=$req_oauth
state=$(qparam "$loc" state)
nonce=$(qparam "$loc" nonce)
challenge=$(qparam "$loc" code_challenge)
[[ $(qparam "$loc" response_type) == code ]]
[[ $(qparam "$loc" client_id) == journal ]]
[[ $(qparam "$loc" redirect_uri) == "$origin/auth/local/callback" ]]
[[ $(qparam "$loc" code_challenge_method) == S256 ]]
[[ $(qparam "$loc" scope) == openid ]]
[[ -n $state && -n $nonce && -n $challenge ]]
[[ -z $(qparam "$loc" code_verifier) && -z $(qparam "$loc" client_secret) ]]
# Cookie is ChaCha20-Poly1305 encrypted: plaintext state/nonce must never appear inside it.
[[ $oauth_cookie != *"$state"* && $oauth_cookie != *"$nonce"* ]]

set_mock "$(jq -nc --arg n "$nonce" --arg c "$challenge" '{expected_nonce:$n, expected_challenge:$c, include_at_hash:true}')"
calls_before=$(token_calls)

# Wrong session, missing/tampered oauth cookie, wrong callback route, wrong state, duplicate query param -> 400 & 0 token calls.
http_req "$tbin" GET /login
other_anon=$req_session
http_req "$tbin" GET "/auth/local/callback?code=one-use&state=$state" "$other_anon; $oauth_cookie"
[[ $req_status == 400 ]]
http_req "$tbin" GET "/auth/local/callback?code=one-use&state=$state" "$anon"
[[ $req_status == 400 ]]
http_req "$tbin" GET "/auth/local/callback?code=one-use&state=$state" "$anon; ${oauth_cookie}X"
[[ $req_status == 400 ]]
http_req "$tbin" GET "/auth/scoped/callback?code=one-use&state=$state" "$anon; $oauth_cookie"
[[ $req_status == 400 ]]
http_req "$tbin" GET "/auth/local/callback?code=one-use&state=wrong" "$anon; $oauth_cookie"
[[ $req_status == 400 ]]
http_req "$tbin" GET "/auth/local/callback?code=one-use&state=$state&%63ode=extra" "$anon; $oauth_cookie"
[[ $req_status == 400 ]]
[[ $(token_calls) == "$calls_before" ]]

# Valid callback signs in Camille, rotates rwf_session (+ Secure), and clears rwf_oauth (Max-Age=0).
http_req "$tbin" GET "/auth/local/callback?code=one-use&state=$state" "$anon; $oauth_cookie"
[[ $req_status == 303 && $req_location == / && $req_oauth_cleared == 1 ]]
check_https_session
[[ -n $req_session && $req_session != "$anon" ]]
[[ $(token_calls) == $((calls_before + 1)) ]]
signed_cookie=$req_session

# Replaying with the newly rotated session cookie fails (session_csrf changed + already signed in -> 403).
http_req "$tbin" GET "/auth/local/callback?code=one-use&state=$state" "$signed_cookie; $oauth_cookie"
[[ $req_status == 403 ]]
# Anonymous cookie cannot access /settings; rotated session belongs to Camille.
http_req "$tbin" GET /settings "$anon"
[[ $req_status == 303 ]]
http_req "$tbin" GET /settings "$signed_cookie"
[[ $req_status == 200 ]]
grep -Fq 'camille@example.test' "$tmp/resp.body"
echo 'PASS OIDC login via user-owned OpenAPI routes, AEAD cookie binding, PKCE S256, at_hash and session rotation'

start_attempt() {
    local slug=$1 cookie=${2:-} csrf_val=${3:-}
    if [[ -z $cookie ]]; then
        http_req "$tbin" GET /login
        cookie=$req_session
        csrf_val=$(csrf_from_body)
    fi
    http_req "$tbin" POST "/auth/$slug" "$cookie" "_csrf=$csrf_val"
    [[ $req_status == 303 && -n $req_oauth ]]
    printf '%s|%s|%s|%s|%s|%s\n' "$cookie" "$req_oauth" "$(qparam "$req_location" state)" "$(qparam "$req_location" nonce)" "$(qparam "$req_location" code_challenge)" "$req_location"
}

# Error, wrong iss, and forbidden query params reject, clear rwf_oauth, and make 0 token calls.
for suffix in '&iss=https://wrong.example.test' '&error=access_denied' '&id_token=bad' '&access_token=bad' '&refresh_token=bad'; do
    set_mock '{}'
    IFS='|' read -r c oc st nc ch loc <<<"$(start_attempt local)"
    before=$(token_calls)
    http_req "$tbin" GET "/auth/local/callback?code=one-use&state=$st$suffix" "$c; $oc"
    [[ $req_status == 400 && $req_oauth_cleared == 1 ]]
    [[ $(token_calls) == "$before" ]]
done
echo 'PASS error, iss and forbidden callback params clear rwf_oauth with 0 token calls'

# client_secret_post + authorization_response_iss_parameter_supported=true.
set_mock '{}'
IFS='|' read -r c oc st nc ch loc <<<"$(start_attempt post-iss)"
set_mock "$(jq -nc --arg n "$nc" --arg c "$ch" '{expected_nonce:$n, expected_challenge:$c}')"
http_req "$tbin" GET "/auth/post-iss/callback?code=one-use&state=$st" "$c; $oc"
[[ $req_status == 400 && $req_oauth_cleared == 1 ]]
IFS='|' read -r c oc st nc ch loc <<<"$(start_attempt post-iss)"
set_mock "$(jq -nc --arg n "$nc" --arg c "$ch" '{expected_nonce:$n, expected_challenge:$c}')"
iss_enc=$(python3 -c 'import sys, urllib.parse as u; print(u.quote(sys.argv[1], safe=""))' "$issuer/post")
http_req "$tbin" GET "/auth/post-iss/callback?code=one-use&state=$st&iss=$iss_enc" "$c; $oc"
[[ $req_status == 303 && $req_location == / && $req_oauth_cleared == 1 ]]
echo 'PASS client_secret_post and RFC 9207 iss enforcement'

# Bad discovery metadata, redirects, bad Content-Type, and oversized responses are rejected before redirect.
for cfg in \
    '{"metadata":{"issuer":"https://other.example.test"}}' \
    '{"metadata":{"token_endpoint":"http://127.0.0.1/token"}}' \
    '{"metadata":{"authorization_endpoint":"javascript:alert(1)"}}' \
    '{"metadata":{"jwks_uri":"http://127.0.0.1/keys"}}' \
    '{"redirect_discovery":true}' \
    '{"bad_content_type":true}' \
    '{"oversized_discovery":true}'; do
    set_mock "$cfg"
    http_req "$tbin" GET /login
    http_req "$tbin" POST /auth/local "$req_session" "_csrf=$(csrf_from_body)"
    [[ $req_status == 400 ]]
done
echo 'PASS bad metadata, insecure endpoints, redirects, non-JSON and oversized responses rejected'

# Invalid signatures, wrong signing key, missing/malformed ID Token and wrong claims rejected.
now=$(date +%s)
for bad in \
    '{"bad_signature":true}' \
    '{"wrong_signing_key":true}' \
    '{"tokens":{"id_token":null}}' \
    '{"tokens":{"id_token":"not-a-jwt"}}' \
    '{"jwt_header":{"alg":"none"}}' \
    '{"jwt_header":{"crit":["exp"]}}' \
    '{"jwt_header":{"jku":"https://evil.example/keys"}}' \
    '{"claims":{"iss":"https://other.example.test"}}' \
    '{"claims":{"aud":"other-client"}}' \
    '{"claims":{"aud":["journal","other"],"azp":"journal"}}' \
    '{"claims":{"azp":"other-client"}}' \
    '{"claims":{"nonce":"wrong-nonce"}}' \
    '{"claims":{"sub":""}}' \
    '{"claims":{"exp":1}}' \
    '{"claims":{"iat":1}}' \
    "{\"claims\":{\"iat\":$((now + 600))}}" \
    "{\"claims\":{\"nbf\":$((now + 600))}}" \
    '{"claims":{"at_hash":"AAAAAAAAAAAAAAAAAAAAAA"}}'; do
    set_mock '{}'
    IFS='|' read -r c oc st nc ch loc <<<"$(start_attempt local)"
    set_mock "$(jq -nc --arg n "$nc" --arg c "$ch" --argjson b "$bad" '{expected_nonce:$n, expected_challenge:$c} + $b')"
    http_req "$tbin" GET "/auth/local/callback?code=one-use&state=$st" "$c; $oc"
    [[ $req_status == 400 ]] || { echo "Expected 400 for $bad, got $req_status" >&2; exit 1; }
done
echo 'PASS invalid signatures, headers, missing ID token and wrong claims rejected'

# Unknown subject redirects to /login without signing in.
set_mock '{}'
IFS='|' read -r c oc st nc ch loc <<<"$(start_attempt local)"
set_mock "$(jq -nc --arg n "$nc" --arg c "$ch" '{expected_nonce:$n, expected_challenge:$c, claims:{sub:"stranger-99"}}')"
http_req "$tbin" GET "/auth/local/callback?code=one-use&state=$st" "$c; $oc"
[[ $req_status == 303 && $req_location == /login && -z $req_session && $req_oauth_cleared == 1 ]]
echo 'PASS unknown subject denied without session rotation'

# Combined OIDC login + delegated scopes.
set_mock '{}'
IFS='|' read -r c oc st nc ch loc <<<"$(start_attempt scoped)"
[[ $(qparam "$loc" scope) == 'openid files.read' ]]
set_mock "$(jq -nc --arg n "$nc" --arg c "$ch" '{expected_nonce:$n, expected_challenge:$c}')"
http_req "$tbin" GET "/auth/scoped/callback?code=one-use&state=$st" "$c; $oc"
[[ $req_status == 303 && $req_location == / && -n $req_session ]]
camille_cookie=$req_session
http_req "$tbin" GET /settings "$camille_cookie"
[[ $req_status == 200 ]]
camille_csrf=$(sed -n 's/.*name="rwf-csrf" content="\([^"]*\)".*/\1/p' "$tmp/resp.body" | head -1)
echo 'PASS combined OIDC login + delegated scopes'

# Delegation routes require a signed-in session (anonymous POST redirected to /login via OpenAPI SignedIn).
http_req "$tbin" GET /login
http_req "$tbin" POST /auth/delegate-oidc "$req_session" "_csrf=$(csrf_from_body)"
[[ $req_status == 303 && $req_location == /login ]]

# OIDC offline delegation requests offline_access + prompt=consent and delivers refresh token.
set_mock '{}'
IFS='|' read -r c oc st nc ch loc <<<"$(start_attempt delegate-oidc "$camille_cookie" "$camille_csrf")"
[[ $(qparam "$loc" scope) == 'files.read offline_access' ]]
[[ $(qparam "$loc" prompt) == consent ]]
[[ -z $(qparam "$loc" nonce) ]]
set_mock "$(jq -nc --arg c "$ch" '{expected_challenge:$c, tokens:{refresh_token:"fixture-renewal", expires_in:60}}')"
http_req "$tbin" GET "/auth/delegate-oidc/callback?code=one-use&state=$st" "$camille_cookie; $oc"
[[ $req_status == 303 && $req_location == /settings && -z $req_session && $req_oauth_cleared == 1 ]]

# RFC 8414 OAuth2-only delegation and scope reduction rejection.
set_mock '{}'
IFS='|' read -r c oc st nc ch loc <<<"$(start_attempt delegate-oauth "$camille_cookie" "$camille_csrf")"
[[ $(qparam "$loc" scope) == files.read ]]
set_mock "$(jq -nc --arg c "$ch" '{expected_challenge:$c}')"
http_req "$tbin" GET "/auth/delegate-oauth/callback?code=one-use&state=$st" "$camille_cookie; $oc"
[[ $req_status == 303 && $req_location == /settings && $req_oauth_cleared == 1 ]]

for bad_scope in '"other"' '""'; do
    set_mock '{}'
    IFS='|' read -r c oc st nc ch loc <<<"$(start_attempt delegate-oauth "$camille_cookie" "$camille_csrf")"
    set_mock "$(jq -nc --arg c "$ch" --argjson s "$bad_scope" '{expected_challenge:$c, tokens:{scope:$s}}')"
    http_req "$tbin" GET "/auth/delegate-oauth/callback?code=one-use&state=$st" "$camille_cookie; $oc"
    [[ $req_status == 400 ]]
done
echo 'PASS OIDC and RFC 8414 delegation and scope reduction rejection'

# 3. Direct Rattle test for oauth::renew (preservation, rotation, scope check, non-offline rejection)
#    and AEAD cookie expiry/cross-purpose isolation.
cat >>"$tmp/test_app/federation.rt" <<RATTLE

pub async fn test_renew_and_cookies() {
    // Cross-purpose AEAD AAD isolation: an rwf_session cookie cannot open as rwf_oauth.
    let (_, sess_hdr) = host::session_cookie_header("user-1", false, 3600);
    let sess_tok = sess_hdr.split(';').next().unwrap().strip_prefix("rwf_session=").unwrap();
    assert!(host::open_cookie(OAUTH_AAD, sess_tok).is_none());
    // Expired rwf_session cookie is rejected.
    let (_, exp_hdr) = host::session_cookie_header("user-1", false, -1);
    let exp_tok = exp_hdr.split(';').next().unwrap().strip_prefix("rwf_session=").unwrap();
    assert!(host::session(exp_tok).is_none());

    let offline_p = || Provider::oidc("delegate_oidc", "$issuer").delegate("files.read").offline();
    let online_p = || Provider::oauth("delegate_oauth", "$issuer/oauth2", "files.read");
    // Non-offline provider must reject renewal.
    assert!(renew(online_p(), "fixture-renewal").await.is_none());
    // Provider omits refresh_token: preserve previous renewal token.
    std::fs::write("$tmp/mock/mock.json", b"{}").unwrap();
    let kept = renew(offline_p(), "fixture-renewal").await.expect("renewal keeping token");
    assert_eq!(kept.token, "renewed-token");
    assert_eq!(kept.scopes, "files.read");
    assert_eq!(kept.renewal.as_deref(), Some("fixture-renewal"));
    // Provider rotates refresh_token: return new renewal token.
    std::fs::write("$tmp/mock/mock.json", b"{\"tokens\":{\"refresh_token\":\"rotated-renewal\",\"expires_in\":120}}").unwrap();
    let rotated = renew(offline_p(), "fixture-renewal").await.expect("renewal rotating token");
    assert_eq!(rotated.token, "renewed-token");
    assert_eq!(rotated.expires_in, Some(120));
    assert_eq!(rotated.renewal.as_deref(), Some("rotated-renewal"));
    // Provider reduces scope on refresh: reject.
    std::fs::write("$tmp/mock/mock.json", b"{\"tokens\":{\"scope\":\"other\"}}").unwrap();
    assert!(renew(offline_p(), "fixture-renewal").await.is_none());
    println!("PASS AEAD AAD/expiry isolation and oauth::renew preservation, rotation, scope check");
}
RATTLE
(
    cd "$tmp/test_app"
    sed 's/host::main();/http::run(federation::test_renew_and_cookies());/' main.rt >entry.rt
    mv entry.rt main.rt
    bash "$tests/compile.sh" renew_test
    ./renew_test
)
echo 'PASS all offline stateless-cookie and user-owned OpenAPI OAuth tests'
