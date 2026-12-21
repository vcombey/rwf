"""Loopback server used exclusively after successful Bazel verification."""

import http.client
import shutil
import subprocess
import tempfile
import time
from pathlib import Path


class Server:
    def __init__(self):
        self.process = None
        self.port = "auto"
        self.directory = None

    def stop(self):
        if self.process is not None:
            self.process.terminate()
            self.process.wait(timeout=10)
            self.process = None
        if self.directory:
            self.directory.cleanup()
            self.directory = None

    def replace(self, binary, pkg, marker):
        start = time.monotonic()
        # Copy first, as the next build may replace Bazel outputs.
        directory = tempfile.TemporaryDirectory()
        dest = Path(directory.name)
        shutil.copy2(binary, dest / "app")
        shutil.copy2(pkg / "openapi.json", dest)
        self.stop()
        self.directory = directory
        ready = dest / ".port"
        self.process = subprocess.Popen(
            ["./app", "--serve", self.port, ".port"], cwd=dest, stdout=subprocess.DEVNULL
        )
        while not ready.exists() or not ready.stat().st_size:
            if self.process.poll() is not None or time.monotonic() - start > 15:
                raise RuntimeError("server did not start")
            time.sleep(0.01)
        self.port = ready.read_text().strip()
        http_start = time.monotonic()
        conn = http.client.HTTPConnection("127.0.0.1", int(self.port), timeout=10)
        try:
            conn.request("GET", "/board1")
            response = conn.getresponse()
            body = response.read()
            if response.status != 200 or not all(
                s in body for s in (marker.encode(), b"Ticket 1", b"Support")
            ):
                raise RuntimeError(f"unexpected HTTP response: {response.status} {body[:300]!r}")
            return round(http_start - start, 4), round(time.monotonic() - http_start, 4)
        finally:
            conn.close()
