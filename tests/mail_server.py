#!/usr/bin/env python3
"""Offline local SMTP (plain / STARTTLS / SMTPS) and Resend HTTPS mock server
for RWF mail client tests.

Uses only the Python standard library and the openssl CLI to generate an
ephemeral CA and server certificate for 127.0.0.1 / localhost. Never contacts
the network.
"""
import base64
import http.server
import json
import os
import socket
import ssl
import subprocess
import sys
import threading
import time


def run(cmd):
    subprocess.run(cmd, capture_output=True, check=True)


def generate_pki(workdir: str):
    ca_key = os.path.join(workdir, "ca.key")
    ca_crt = os.path.join(workdir, "ca.crt")
    srv_key = os.path.join(workdir, "srv.key")
    srv_csr = os.path.join(workdir, "srv.csr")
    srv_crt = os.path.join(workdir, "srv.crt")
    ext_cfg = os.path.join(workdir, "ext.cnf")

    run(["openssl", "genpkey", "-algorithm", "RSA", "-pkeyopt", "rsa_keygen_bits:2048", "-out", ca_key])
    run([
        "openssl", "req", "-x509", "-new", "-nodes", "-key", ca_key, "-sha256", "-days", "1",
        "-subj", "/CN=RWF Mail Test CA",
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
    return ca_crt, srv_crt, srv_key


class SharedState:
    def __init__(self, workdir: str):
        self.workdir = workdir
        self.lock = threading.Lock()
        self.counter = 0

    def control(self) -> dict:
        path = os.path.join(self.workdir, "control.json")
        if not os.path.exists(path):
            return {}
        try:
            with open(path, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            return {}

    def record(self, filename: str, item: dict):
        path = os.path.join(self.workdir, filename)
        with self.lock:
            with open(path, "a", encoding="utf-8") as f:
                f.write(json.dumps(item) + "\n")

    def next_id(self) -> int:
        with self.lock:
            self.counter += 1
            return self.counter


def read_line(conn) -> str:
    buf = bytearray()
    while True:
        ch = conn.recv(1)
        if not ch:
            break
        buf.extend(ch)
        if buf.endswith(b"\r\n"):
            break
    return buf.decode("utf-8", errors="replace").rstrip("\r\n")


def handle_smtp_client(conn, mode: str, ssl_ctx: ssl.SSLContext, state: SharedState):
    try:
        if mode == "smtps":
            conn = ssl_ctx.wrap_socket(conn, server_side=True)
        conn.settimeout(10.0)
        tls_active = mode == "smtps"
        conn.sendall(b"220 127.0.0.1 ESMTP RWFTest\r\n")

        mail_from = None
        rcpt_to = []
        auth_plain = None

        while True:
            line = read_line(conn)
            if not line:
                break
            upper = line.upper()
            if upper.startswith("EHLO ") or upper.startswith("HELO "):
                caps = ["250-127.0.0.1"]
                if mode == "starttls" and not tls_active:
                    caps.append("250-STARTTLS")
                caps.append("250 AUTH PLAIN")
                conn.sendall(("\r\n".join(caps) + "\r\n").encode("ascii"))
            elif upper == "STARTTLS" and mode == "starttls" and not tls_active:
                conn.sendall(b"220 Ready to start TLS\r\n")
                conn = ssl_ctx.wrap_socket(conn, server_side=True)
                conn.settimeout(10.0)
                tls_active = True
            elif upper.startswith("AUTH PLAIN"):
                parts = line.split(" ", 2)
                if len(parts) == 3 and parts[2]:
                    token = parts[2]
                else:
                    conn.sendall(b"334 \r\n")
                    token = read_line(conn)
                try:
                    decoded = base64.b64decode(token).decode("utf-8", errors="replace")
                    auth_plain = decoded
                except Exception:
                    auth_plain = token
                ctrl = state.control()
                if ctrl.get("smtp_reject_auth"):
                    conn.sendall(b"535 Authentication failed\r\n")
                else:
                    conn.sendall(b"235 Authentication successful\r\n")
            elif upper.startswith("MAIL FROM:"):
                if mode == "starttls" and not tls_active:
                    conn.sendall(b"530 Must issue a STARTTLS command first\r\n")
                    continue
                mail_from = line[10:].strip().strip("<>")
                rcpt_to = []
                conn.sendall(b"250 OK\r\n")
            elif upper.startswith("RCPT TO:"):
                ctrl = state.control()
                reject_code = ctrl.get("smtp_reject_rcpt")
                if reject_code:
                    conn.sendall(f"{reject_code} Mailbox unavailable\r\n".encode("ascii"))
                    continue
                rcpt_to.append(line[8:].strip().strip("<>"))
                conn.sendall(b"250 OK\r\n")
            elif upper == "DATA":
                conn.sendall(b"354 End data with <CR><LF>.<CR><LF>\r\n")
                lines = []
                while True:
                    dline = read_line(conn)
                    if dline == ".":
                        break
                    if dline.startswith(".."):
                        dline = dline[1:]
                    lines.append(dline)
                ctrl = state.control()
                delay_ms = int(ctrl.get("smtp_delay_ms", 0))
                if delay_ms > 0:
                    time.sleep(delay_ms / 1000.0)
                raw_mime = "\r\n".join(lines) + "\r\n"
                state.record("smtp_log.jsonl", {
                    "mode": mode,
                    "tls": tls_active,
                    "auth": auth_plain,
                    "mail_from": mail_from,
                    "rcpt_to": rcpt_to,
                    "mime": raw_mime,
                })
                conn.sendall(b"250 OK queued\r\n")
            elif upper == "RSET":
                mail_from = None
                rcpt_to = []
                conn.sendall(b"250 OK\r\n")
            elif upper == "QUIT":
                conn.sendall(b"221 Bye\r\n")
                break
            else:
                conn.sendall(b"502 Command not implemented\r\n")
    except Exception:
        pass
    finally:
        try:
            conn.close()
        except Exception:
            pass


def start_smtp_server(mode: str, ssl_ctx: ssl.SSLContext, state: SharedState) -> int:
    srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    srv.bind(("127.0.0.1", 0))
    srv.listen(32)
    port = srv.getsockname()[1]

    def accept_loop():
        while True:
            try:
                client, _ = srv.accept()
            except OSError:
                break
            threading.Thread(
                target=handle_smtp_client,
                args=(client, mode, ssl_ctx, state),
                daemon=True,
            ).start()

    threading.Thread(target=accept_loop, daemon=True).start()
    return port


def make_resend_handler(state: SharedState):
    class ResendHandler(http.server.BaseHTTPRequestHandler):
        def log_message(self, fmt, *args):
            pass

        def do_POST(self):
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length).decode("utf-8", errors="replace")
            auth = self.headers.get("Authorization", "")
            ctrl = state.control()
            delay_ms = int(ctrl.get("resend_delay_ms", 0))
            if delay_ms > 0:
                time.sleep(delay_ms / 1000.0)
            try:
                payload = json.loads(raw)
            except Exception:
                payload = {"raw": raw}
            state.record("resend_log.jsonl", {
                "path": self.path,
                "auth": auth,
                "body": payload,
            })
            expected_key = ctrl.get("resend_key")
            if expected_key and auth != f"Bearer {expected_key}":
                resp = json.dumps({"message": "Invalid API key"}).encode("utf-8")
                self.send_response(401)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(resp)))
                self.end_headers()
                self.wfile.write(resp)
                return
            status = int(ctrl.get("resend_status", 200))
            if status >= 400:
                resp = json.dumps({"message": ctrl.get("resend_error", "Validation failed")}).encode("utf-8")
            else:
                msg_id = f"re_test_{state.next_id()}"
                resp = json.dumps({"id": msg_id}).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(resp)))
            self.end_headers()
            self.wfile.write(resp)

    return ResendHandler


def main():
    workdir = sys.argv[1]
    os.makedirs(workdir, exist_ok=True)
    ca_crt, srv_crt, srv_key = generate_pki(workdir)

    ssl_ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ssl_ctx.minimum_version = ssl.TLSVersion.TLSv1_2
    ssl_ctx.load_cert_chain(certfile=srv_crt, keyfile=srv_key)

    state = SharedState(workdir)
    smtp_plain_port = start_smtp_server("plain", ssl_ctx, state)
    smtp_starttls_port = start_smtp_server("starttls", ssl_ctx, state)
    smtps_port = start_smtp_server("smtps", ssl_ctx, state)

    class QuietThreadingHTTPServer(http.server.ThreadingHTTPServer):
        def handle_error(self, request, client_address):
            pass

    resend_srv = QuietThreadingHTTPServer(("127.0.0.1", 0), make_resend_handler(state))
    resend_srv.socket = ssl_ctx.wrap_socket(resend_srv.socket, server_side=True)
    resend_port = resend_srv.server_address[1]
    threading.Thread(target=resend_srv.serve_forever, daemon=True).start()

    ready_path = os.path.join(workdir, "ready.json")
    tmp_ready = ready_path + ".tmp"
    with open(tmp_ready, "w", encoding="ascii") as f:
        json.dump({
            "ca": ca_crt,
            "smtp_plain_port": smtp_plain_port,
            "smtp_starttls_port": smtp_starttls_port,
            "smtps_port": smtps_port,
            "resend_port": resend_port,
        }, f)
    os.replace(tmp_ready, ready_path)

    try:
        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
