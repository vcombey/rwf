# Stateless encrypted cookies and explicit OpenAPI OAuth helpers

RWF stores local sessions in stateless AEAD cookies (`rwf_session`) encrypted and authenticated with ChaCha20-Poly1305 (`coil::cipher`), modeled after IHP's `clientsession`. This removes the `rwf_sessions` table and avoids database writes on anonymous `GET` requests or per-request session queries. The key comes from `RWF_SESSION_KEY` (or a local `.rwf_session_key` file in development).

OAuth 2.0 and OpenID Connect endpoints are declared explicitly by the application in its `openapi.yaml` and implemented as ordinary route files — RWF never reserves hidden `/_rwf/oauth/*` routes or forces a magic module. The framework provides typed `oauth::*` helpers (`oauth::configured`, `oauth::begin`, `oauth::login`, `oauth::delegate`, `oauth::renew`) that store in-flight PKCE/state/nonce material in a short-lived ChaCha20-Poly1305 cookie (`rwf_oauth`) bound to the session CSRF token and exact callback path.

Because Coil's TLS client does not yet verify server certificates and Rattle's standard library does not implement RSA signature verification, applications calling `oauth::*` link a narrow C boundary (`native/oauth_crypto.c`) to libcurl (OpenSSL backend) for HTTPS and OpenSSL 3 for RS256 verification, recorded in `app.verdict.axioms`. Applications that do not call `oauth::*` link no C dependencies.

A verified subject identifies someone at one issuer. Journal accepts only explicit local bindings in `journal_logins` to that `(issuer, subject)` pair, because matching email alone could transfer ownership of existing articles.
