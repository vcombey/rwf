"""Exercise the installed CLI with a terminal, a fake container and no GUI."""
import os
from pathlib import Path
import pty
import select
import subprocess
import tempfile
import time


def stub(path, body):
    path.write_text("#!/bin/sh\nset -eu\n" + body)
    path.chmod(0o755)


with tempfile.TemporaryDirectory() as folder:
    tmp = Path(folder)
    (tmp / "openapi.yaml").touch()
    env = dict(os.environ, PATH=folder + ":" + os.environ["PATH"], RATTLE_ROOT=folder)
    stub(tmp / "docker", """
[ "$1" = run ] || exit 0
echo 'RWF http://127.0.0.1:8123 (1 Coil workers)'
echo 'still running'
if [ -t 0 ]; then
    while [ ! -s opened ]; do sleep 0.05; done
fi
""")
    for opener in ["open", "xdg-open"]:
        stub(tmp / opener, 'echo "$0 $1" >> opened\n')
    cmd = ["rwf", "start", "--port", "8123"]
    headless = subprocess.run(cmd, input=b"\n", capture_output=True, check=True,
                              cwd=tmp, env=env, timeout=10)
    assert b"Press Enter" not in headless.stdout and not (tmp / "opened").exists()

    master, slave = pty.openpty()
    app = subprocess.Popen(cmd, cwd=tmp, env=env, stdin=slave, stdout=slave)
    os.close(slave)
    try:
        log = b""
        deadline = time.monotonic() + 10
        while b"still running" not in log:
            assert select.select([master], [], [], max(0, deadline - time.monotonic()))[0], log
            log += os.read(master, 4096)
        assert log.count(b"Press Enter") == 1 and not (tmp / "opened").exists(), log
        os.write(master, b"\n")
        assert app.wait(timeout=5) == 0
        opener = tmp / ("open" if os.uname().sysname == "Darwin" else "xdg-open")
        assert (tmp / "opened").read_text() == f"{opener} http://127.0.0.1:8123\n"
    finally:
        if app.poll() is None:
            app.kill()
            app.wait()
        os.close(master)
print("PASS Enter opens the host browser only in a terminal and leaves logs flowing")
