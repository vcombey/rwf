"""Rejouer les variantes de Journal sur des copies isolées. Python 3 + PyYAML."""
import hashlib
import os
import runpy
import shutil
import subprocess
import sys
import tempfile
import traceback
from contextlib import contextmanager
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
BASE = "419d449cb78e380c81edf692bf4132280b99bd2e"
COMPILER = "f33002fbf311d44a0c1d4df229dbcbed5bdb06e401a992fb12f615fdc35747e0"
IMAGE = os.getenv("RATTLE_IMAGE", "rattle-candidate:0.1")
PG = os.getenv("POSTGRES_IMAGE", "postgres:17")


def run(*cmd, **kw):
    return subprocess.run(cmd, check=True, **kw)


@contextmanager
def container(*args):
    cid = run("docker", "run", "--pull=never", "--rm", "-d", *args,
              stdout=subprocess.PIPE, text=True).stdout.strip()
    try:
        yield cid
    finally:
        run("docker", "stop", cid, stdout=subprocess.DEVNULL)


def experiment(work, pg, rt, variant, db):
    print("Journal", variant, flush=True)
    src = work / db
    for folder in ("tools", "src", "native", "compiler", "host", "examples/journal"):
        shutil.copytree(work / "base" / folder, src / folder)
    if variant != "base":
        for name in variant.split("+"):
            patch = HERE / (name + ".patch")
            if patch.parent != HERE:
                raise ValueError(name)
            run("patch", "-s", "-p1", "-i", str(patch), cwd=src)
    app = src / "examples/journal"
    for kind, args in [("generator", []), ("app", [app, app])]:
        run("bash", src / "tools/stage.sh", kind, src / kind, *args)
    psql = ["docker", "exec", "-i", pg, "psql", "-Xq", "-v", "ON_ERROR_STOP=1", "-U", "postgres"]
    run(*psql, "-c", "CREATE DATABASE " + db)
    for sql in [*sorted((app / "Migrations").glob("*.sql")), app / "Fixtures.sql"]:
        run(*psql, db, input=sql.read_bytes())
    cmd = ["docker", "exec", "-i", "-e", "PGDATABASE=" + db, "-w", "/work/" + db, rt]
    key = hashlib.sha256()
    for path in sorted((src / "generator").rglob("*")):
        if path.is_file():
            key.update(path.read_bytes())
    binary = work / key.hexdigest()
    if not binary.exists():
        run(*cmd, "bash", "-ec", "cd generator && bash /work/compile.sh generator")
        shutil.copy(src / "generator/generator", binary)
    run(*cmd, "bash", "-ec", f"cd app && /work/{binary.name} && bash /work/compile.sh journal")

    runpy.run_path(str(HERE / "replay.py"))["check"](cmd, src, variant.split("+"))


def main(work):
    if not __debug__:
        raise SystemExit("Garder les assertions Python actives.")
    os.environ["RWF_ASSET_CACHE"] = str(work / "cache")
    os.environ["TMPDIR"] = str(work)
    os.environ["PATH"] = str(work) + os.pathsep + os.environ["PATH"]
    reader = work / "yaml2json"
    reader.write_text("#!" + sys.executable + "\nimport json, sys, yaml\njson.dump(yaml.safe_load(sys.stdin), sys.stdout)\n")
    reader.chmod(0o755)
    # Les patches décrivent le contrat de la révision examinée.
    base = work / "base"
    base.mkdir()
    archive = work / "base.tar"
    run("git", "-C", ROOT, "archive", "-o", archive, BASE, "tools", "src", "native",
        "compiler", "host", "examples/journal", "tests/compile.sh")
    run("tar", "-xf", archive, "-C", base)
    shutil.copy(base / "tests/compile.sh", work)
    with container("--network=none", "-e", "POSTGRES_HOST_AUTH_METHOD=trust",
                   PG, "-c", "listen_addresses=127.0.0.1") as pg, container(
            "--platform=linux/amd64", "--network=container:" + pg,
            "-v", str(work) + ":/work", "--user", f"{os.getuid()}:{os.getgid()}",
            "-e", "RATTLE_ROOT=/opt/rattle/rattle", "-e", "PGUSER=postgres",
            "-e", "PGPORT=5432", "-e", "PGHOST=127.0.0.1",
            "--entrypoint", "/bin/sleep", IMAGE, "infinity") as rt:
        run("docker", "exec", rt, "bash", "-ec",
            f'echo "{COMPILER}  /opt/rattle/rattle/build/rattle" | sha256sum -c -')
        run("docker", "exec", pg, "bash", "-ec",
            "for i in {1..60}; do pg_isready -h 127.0.0.1 -U postgres && exit 0; sleep 1; done; exit 1")
        failures = []
        for i, variant in enumerate(sys.argv[1:] or ["base"]):
            try:
                experiment(work, pg, rt, variant, "journal" + str(i))
            except Exception:
                failures.append(variant)
                traceback.print_exc()
        if failures:
            raise SystemExit("Échecs : " + ", ".join(failures))


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(dir=ROOT, prefix=".essais-") as tmp:
        main(Path(tmp))
