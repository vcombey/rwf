"""Loopback smoke test. Use only a verified Bazel binary."""
import http.client
import os
import socket
import struct
from contextlib import closing
import pathlib
import subprocess
import sys
import tempfile
import time

with tempfile.TemporaryDirectory() as work:
    ready = pathlib.Path(work) / "port"
    app = subprocess.Popen([sys.argv[1], "--serve", "0", str(ready)], cwd=work,
                           env=dict(os.environ, RWF_WORKERS="1"))
    try:
        for _ in range(300):
            if ready.exists() and ready.read_text().strip():
                break
            assert app.poll() is None
            time.sleep(.02)
        port = int(ready.read_text())

        def fetch(method="GET", **headers):
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
            conn.request(method, "/events", headers=headers)
            return conn.getresponse()

        head = fetch("HEAD")
        assert head.status == 200 and head.read() == b""
        assert fetch(Accept="application/json").status == 406
        assert fetch(**{"HX-Request": "true"}).status == 406
        response = fetch(Accept="text/event-stream")
        assert response.status == 200 and response.chunked
        assert response.getheader("Content-Type") == "text/event-stream"
        assert response.getheader("Content-Length") is None
        assert response.getheader("Cache-Control") == "no-cache"
        assert response.read(13) == b"data: hello\n\n"
        assert response.read() == b""
        with socket.create_server(("127.0.0.1", 19114)) as upstream:
            upstream.settimeout(5)
            for truncate in [False, True]:
                with closing(http.client.HTTPConnection("127.0.0.1", port, timeout=5)) as conn:
                    conn.request("GET", "/relay")
                    relay = conn.getresponse()
                    assert relay.status == 200
                    with upstream.accept()[0] as peer:
                        peer.settimeout(5)
                        request = b""
                        while b"\r\n\r\n" not in request:
                            data = peer.recv(1024)
                            assert data
                            request += data
                        assert request.startswith(b"GET / HTTP/1.1\r\n")
                        peer.sendall(b"HTTP/1.1 200 OK\r\nContent-Length: 4\r\n\r\na\x00")
                        # Do not let the provider finish until the browser has seen the prefix.
                        assert relay.read(2) == b"a\x00"
                        if not truncate:
                            peer.sendall(b"bc")
                            assert relay.read() == b"bc"
                    if truncate:
                        try:
                            relay.read()
                        except http.client.IncompleteRead:
                            pass
                        else:
                            raise AssertionError("truncation reported as success")

            # An aborted reader must release the upstream when writing fails.
            with socket.create_connection(("127.0.0.1", port), timeout=5) as browser:
                browser.sendall(b"GET /relay HTTP/1.1\r\nHost: localhost\r\n\r\n")
                with upstream.accept()[0] as peer:
                    peer.settimeout(5)
                    assert peer.recv(1024)
                    peer.sendall(b"HTTP/1.1 200 OK\r\nContent-Length: 100000000\r\n\r\n")
                    browser.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack("ii", 1, 0))
                    browser.close()
                    try:
                        peer.sendall(b"x" * 32768)
                        assert peer.recv(1) == b""
                    except (BrokenPipeError, ConnectionResetError):
                        pass
        print("PASS streaming HTTP")
    finally:
        app.terminate()
        app.wait(timeout=5)
