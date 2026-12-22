#!/usr/bin/env python3
"""Offline local HTTPS OAuth 2.0 / OIDC mock provider for RWF tests.

Uses only the Python standard library and the openssl CLI to generate an
ephemeral CA certificate, a server certificate for 127.0.0.1, and an RSA-2048
signing key for real RS256 ID Tokens. Never contacts the network.
"""
import base64
import hashlib
import http.server
import json
import os
import ssl
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse


def b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def run(cmd, input_bytes=None):
    res = subprocess.run(cmd, input=input_bytes, capture_output=True, check=True)
    return res.stdout


def extract_rsa_jwk(key_path: str, kid: str) -> dict:
    # Parse modulus (n) and public exponent (e) from `openssl rsa -pubout -text -noout`.
    text = run(["openssl", "pkey", "-in", key_path, "-text", "-noout"]).decode("ascii")
    lines = text.splitlines()
    mod_hex = []
    in_mod = False
    exp = None
    for line in lines:
        s = line.strip()
        if s.startswith("modulus:"):
            in_mod = True
            continue
        if in_mod:
            if s.startswith("publicExponent:"):
                in_mod = False
                exp = int(s.split()[1])
            else:
                mod_hex.append(s.replace(":", ""))
        elif s.startswith("publicExponent:"):
            exp = int(s.split()[1])
    n_bytes = bytes.fromhex("".join(mod_hex))
    while len(n_bytes) > 1 and n_bytes[0] == 0:
        n_bytes = n_bytes[1:]
    e_bytes = exp.to_bytes((exp.bit_length() + 7) // 8, "big")
    return {
        "kty": "RSA",
        "kid": kid,
        "alg": "RS256",
        "use": "sig",
        "n": b64url(n_bytes),
        "e": b64url(e_bytes),
    }


def sign_rs256(key_path: str, header: dict, claims: dict) -> str:
    h = b64url(json.dumps(header, separators=(",", ":")).encode("utf-8"))
    p = b64url(json.dumps(claims, separators=(",", ":")).encode("utf-8"))
    signing_input = f"{h}.{p}".encode("ascii")
    sig = run(["openssl", "dgst", "-sha256", "-sign", key_path], input_bytes=signing_input)
    return f"{h}.{p}.{b64url(sig)}"


def generate_pki(workdir: str):
    ca_key = os.path.join(workdir, "ca.key")
    ca_crt = os.path.join(workdir, "ca.crt")
    srv_key = os.path.join(workdir, "srv.key")
    srv_csr = os.path.join(workdir, "srv.csr")
    srv_crt = os.path.join(workdir, "srv.crt")
    ext_cfg = os.path.join(workdir, "ext.cnf")
    jwt_key = os.path.join(workdir, "jwt.key")
    other_jwt_key = os.path.join(workdir, "other_jwt.key")

    run(["openssl", "genpkey", "-algorithm", "RSA", "-pkeyopt", "rsa_keygen_bits:2048", "-out", ca_key])
    run([
        "openssl", "req", "-x509", "-new", "-nodes", "-key", ca_key, "-sha256", "-days", "1",
        "-subj", "/CN=RWF Test CA",
        "-addext", "basicConstraints=critical,CA:TRUE",
        "-addext", "keyUsage=critical,keyCertSign,cRLSign",
        "-out", ca_crt,
    ])
    run(["openssl", "genpkey", "-algorithm", "RSA", "-pkeyopt", "rsa_keygen_bits:2048", "-out", srv_key])
    run(["openssl", "req", "-new", "-key", srv_key, "-subj", "/CN=127.0.0.1", "-out", srv_csr])
    with open(ext_cfg, "w", encoding="ascii") as f:
        f.write(
            "basicConstraints=CA:FALSE\n"
            "keyUsage=digitalSignature,keyEncipherment\n"
            "extendedKeyUsage=serverAuth\n"
            "subjectAltName=IP:127.0.0.1,DNS:localhost\n"
        )
    run([
        "openssl", "x509", "-req", "-in", srv_csr, "-CA", ca_crt, "-CAkey", ca_key,
        "-CAcreateserial", "-out", srv_crt, "-days", "1", "-sha256", "-extfile", ext_cfg,
    ])
    run(["openssl", "genpkey", "-algorithm", "RSA", "-pkeyopt", "rsa_keygen_bits:2048", "-out", jwt_key])
    run(["openssl", "genpkey", "-algorithm", "RSA", "-pkeyopt", "rsa_keygen_bits:2048", "-out", other_jwt_key])
    return ca_crt, srv_crt, srv_key, jwt_key, other_jwt_key


def main():
    workdir = sys.argv[1]
    ca_crt, srv_crt, srv_key, jwt_key, other_jwt_key = generate_pki(workdir)
    jwk = extract_rsa_jwk(jwt_key, "test-key")
    other_jwk = extract_rsa_jwk(other_jwt_key, "other-key")
    config_path = os.path.join(workdir, "mock.json")
    stats_path = os.path.join(workdir, "stats.json")
    lock = threading.Lock()
    stats = {"token_calls": 0, "last_form": {}, "last_auth": "", "last_path": ""}

    def save_stats():
        tmp = stats_path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(stats, f)
        os.replace(tmp, stats_path)

    save_stats()

    def load_config():
        if not os.path.exists(config_path):
            return {}
        with open(config_path, "r", encoding="utf-8") as f:
            return json.load(f)

    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, fmt, *args):
            pass

        def send_json(self, code: int, payload, content_type="application/json"):
            body = json.dumps(payload).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            cfg = load_config()
            base = f"https://127.0.0.1:{self.server.server_port}"
            path = urllib.parse.urlsplit(self.path).path

            if cfg.get("redirect_discovery") and "/.well-known/" in path:
                self.send_response(302)
                self.send_header("Location", base + "/elsewhere")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return

            if cfg.get("bad_content_type") and "/.well-known/" in path:
                body = b'{"issuer":"' + base.encode() + b'"}'
                self.send_response(200)
                self.send_header("Content-Type", "text/plain")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return

            if cfg.get("oversized_discovery") and "/.well-known/" in path:
                body = b'{"pad":"' + (b"a" * (1048576 + 100)) + b'"}'
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return

            if path == "/.well-known/openid-configuration":
                issuer = base
                meta = {
                    "issuer": issuer,
                    "authorization_endpoint": f"{issuer}/authorize",
                    "token_endpoint": f"{issuer}/token",
                    "jwks_uri": f"{issuer}/keys",
                    "token_endpoint_auth_methods_supported": ["client_secret_basic"],
                    "id_token_signing_alg_values_supported": ["RS256"],
                }
                meta.update(cfg.get("metadata", {}))
                self.send_json(200, meta)
                return

            if path == "/post/.well-known/openid-configuration":
                issuer = f"{base}/post"
                meta = {
                    "issuer": issuer,
                    "authorization_endpoint": f"{issuer}/authorize",
                    "token_endpoint": f"{issuer}/token",
                    "jwks_uri": f"{issuer}/keys",
                    "token_endpoint_auth_methods_supported": ["client_secret_post"],
                    "authorization_response_iss_parameter_supported": True,
                    "id_token_signing_alg_values_supported": ["RS256"],
                }
                meta.update(cfg.get("metadata", {}))
                self.send_json(200, meta)
                return

            if path == "/.well-known/oauth-authorization-server/oauth2":
                issuer = f"{base}/oauth2"
                meta = {
                    "issuer": issuer,
                    "authorization_endpoint": f"{issuer}/authorize",
                    "token_endpoint": f"{issuer}/token",
                    "token_endpoint_auth_methods_supported": ["client_secret_basic"],
                }
                meta.update(cfg.get("metadata", {}))
                self.send_json(200, meta)
                return

            if path in ("/keys", "/post/keys"):
                keys = cfg.get("jwks_override")
                if keys is None:
                    keys = {"keys": [jwk]}
                self.send_json(200, keys, content_type="application/jwk-set+json; charset=utf-8")
                return

            self.send_json(404, {"error": "not_found"})

        def do_POST(self):
            cfg = load_config()
            base = f"https://127.0.0.1:{self.server.server_port}"
            path = urllib.parse.urlsplit(self.path).path
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length).decode("utf-8")
            form = {k: v[0] for k, v in urllib.parse.parse_qs(raw, keep_blank_values=True).items()}
            auth = self.headers.get("Authorization", "")

            with lock:
                stats["token_calls"] += 1
                stats["last_form"] = form
                stats["last_auth"] = auth
                stats["last_path"] = path
                save_stats()

            if path not in ("/token", "/post/token", "/oauth2/token"):
                self.send_json(404, {"error": "not_found"})
                return

            expected_id = cfg.get("client_id", "journal")
            expected_secret = cfg.get("client_secret", "fixture-secret")
            if path == "/post/token":
                if form.get("client_id") != expected_id or form.get("client_secret") != expected_secret:
                    self.send_json(401, {"error": "invalid_client"})
                    return
            else:
                expected_auth = "Basic " + base64.b64encode(
                    f"{urllib.parse.quote(expected_id, safe='-_.~')}:{urllib.parse.quote(expected_secret, safe='-_.~')}".encode("ascii")
                ).decode("ascii")
                if auth != expected_auth:
                    self.send_json(401, {"error": "invalid_client"})
                    return

            if form.get("grant_type") == "refresh_token":
                if form.get("refresh_token") != cfg.get("expected_refresh", "fixture-renewal"):
                    self.send_json(400, {"error": "invalid_grant"})
                    return
                resp = {"token_type": "Bearer", "access_token": "renewed-token"}
                resp.update(cfg.get("tokens", {}))
                self.send_json(200, resp)
                return

            if form.get("grant_type") != "authorization_code":
                self.send_json(400, {"error": "unsupported_grant_type"})
                return

            expected_challenge = cfg.get("expected_challenge")
            if expected_challenge:
                actual_challenge = b64url(hashlib.sha256(form.get("code_verifier", "").encode("ascii")).digest())
                if actual_challenge != expected_challenge:
                    self.send_json(400, {"error": "invalid_grant"})
                    return

            issuer = base if path == "/token" else (f"{base}/post" if path == "/post/token" else f"{base}/oauth2")
            now = int(time.time())
            access_token = cfg.get("tokens", {}).get("access_token", "fixture-access")
            claims = {
                "iss": issuer,
                "aud": expected_id,
                "sub": "reader-42",
                "nonce": cfg.get("expected_nonce", ""),
                "exp": now + 60,
                "iat": now,
            }
            if cfg.get("include_at_hash"):
                claims["at_hash"] = b64url(hashlib.sha256(access_token.encode("ascii")).digest()[:16])
            claims.update(cfg.get("claims", {}))
            header = {"alg": "RS256", "kid": "test-key", "typ": "JWT"}
            header.update(cfg.get("jwt_header", {}))

            signing_key = other_jwt_key if cfg.get("wrong_signing_key") else jwt_key
            id_token = sign_rs256(signing_key, header, claims)
            if cfg.get("bad_signature"):
                parts = id_token.split(".")
                id_token = parts[0] + "." + parts[1] + "." + ("A" * len(parts[2]))

            resp = {
                "token_type": "Bearer",
                "access_token": access_token,
            }
            if path != "/oauth2/token":
                resp["id_token"] = id_token
            for k, v in cfg.get("tokens", {}).items():
                if v is None:
                    resp.pop(k, None)
                else:
                    resp[k] = v
            self.send_json(200, resp)

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.minimum_version = ssl.TLSVersion.TLSv1_2
    ctx.load_cert_chain(certfile=srv_crt, keyfile=srv_key)
    server.socket = ctx.wrap_socket(server.socket, server_side=True)

    info = {
        "port": server.server_port,
        "ca": ca_crt,
        "jwk": jwk,
        "other_jwk": other_jwk,
        "jwt_key": jwt_key,
        "other_jwt_key": other_jwt_key,
    }
    with open(os.path.join(workdir, "ready.json"), "w", encoding="utf-8") as f:
        json.dump(info, f)
    server.serve_forever()


if __name__ == "__main__":
    main()
