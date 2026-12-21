"""Run from the checkout with python3 -B. Everything writable is disposable."""

import argparse
import json
import os
import subprocess as sp
import tempfile
import time
from pathlib import Path

from fixture import ROOT, fixture


def run(*args, **kwargs):
    return sp.run(args, check=True, **kwargs)


def stage(work, sizes, compare, distinct):
    os.environ["RWF_ASSET_CACHE"] = str(work / "cache")
    # Our fixture emits JSON, a YAML subset. Avoid a dependency on yq.
    converter = work / "yaml2json"
    converter.write_text("#!/bin/sh\nexec jq -c .\n")
    converter.chmod(0o755)
    os.environ["PATH"] = str(work) + ":" + os.environ["PATH"]
    script = ROOT / "tools/stage.sh"
    run("bash", script, "generator", work / "gen")
    if compare:
        before = work / "before"
        before.mkdir()
        archive = run(
            "git",
            "-C",
            ROOT,
            "archive",
            "419d449cb78e380c81edf692bf4132280b99bd2e",
            "compiler",
            "native",
            "tools",
            "src",
            "host",
            stdout=sp.PIPE,
        )
        run("tar", "-xf", "-", "-C", before, input=archive.stdout)
        run("bash", before / "tools/stage.sh", "generator", work / "old")
    for n in sizes:
        app, pkg = work / f"app{n}", work / f"pkg{n}"
        fixture(app, n, distinct)
        if compare:
            old = work / f"old{n}"
            start = time.monotonic()
            run("bash", before / "tools/stage.sh", "app", old, app, app)
            print(
                json.dumps({"routes": n, "baseline_stage_s": round(time.monotonic() - start, 4)}),
                flush=True,
            )
        start = time.monotonic()
        run("bash", script, "app", pkg, app, app)
        print(
            json.dumps({"routes": n, "stage_host_s": round(time.monotonic() - start, 4)}),
            flush=True,
        )

        if compare and json.loads((old / "source.json").read_bytes()) != json.loads(
            (pkg / "source.json").read_bytes()
        ):
            raise RuntimeError("staged sources differ")


def main(work):
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--offline",
        action="store_true",
        help="Only run isolated tests without a listener or verdict",
    )
    parser.add_argument("--memory-mib", type=int, default=2800, help="compiler container RAM limit")
    parser.add_argument(
        "--compare",
        action="store_true",
        help="also measure the original generator and check byte parity",
    )
    parser.add_argument("--generation-only", action="store_true")
    parser.add_argument("--distinct", action="store_true", help="vary the SQL predicate per route")
    parser.add_argument("--rounds", type=int, default=3)
    parser.add_argument("sizes", type=int, nargs="+")
    args = parser.parse_args()
    if not (1 <= args.rounds <= 30 and all(1 <= n <= 3000 for n in args.sizes)):
        parser.error("expected 1..30 rounds and 1..3000 routes")
    if args.memory_mib < 512:
        parser.error("expected a compiler memory limit of at least 512 MiB")
    sizes = sorted(set(args.sizes))
    if len(sizes) > 3:
        parser.error("at most three sizes per container")
    mode = "offline" if args.offline else "verified"
    print(
        json.dumps(
            {
                "mode": mode,
                "rounds": args.rounds,
                "sizes": sizes,
                "memory_mib": args.memory_mib,
                "distinct": args.distinct,
                "compare": args.compare,
                "generation_only": args.generation_only,
            }
        ),
        flush=True,
    )
    if (args.compare or args.generation_only) and not args.offline:
        parser.error("comparison and generation-only are offline tests")
    stage(work, sizes, args.compare, args.distinct)
    app = work / f"app{max(sizes)}"
    pg = run(
        "docker",
        "run",
        "--pull=never",
        "-d",
        "--rm",
        "--platform",
        "linux/amd64",
        "--cpus=0.5",
        "--memory=384m",
        "--network",
        "none" if args.offline else "bridge",
        "--tmpfs",
        "/var/lib/postgresql/data:size=128m",
        "-e",
        "POSTGRES_HOST_AUTH_METHOD=trust",
        "postgres:17-alpine",
        "-c",
        "listen_addresses=127.0.0.1",
        "-c",
        "shared_buffers=32MB",
        stdout=sp.PIPE,
        text=True,
    ).stdout.strip()
    try:
        for _ in range(60):
            if (
                sp.run(
                    ["docker", "exec", pg, "pg_isready", "-h", "127.0.0.1", "-U", "postgres"],
                    check=False,
                    stdout=sp.DEVNULL,
                ).returncode
                == 0
            ):
                break
            time.sleep(0.5)
        else:
            raise TimeoutError("postgres")
        sql = (app / "Migrations/001.sql").read_bytes() + (app / "Fixtures.sql").read_bytes()
        run(
            "docker",
            "exec",
            "-i",
            pg,
            "psql",
            "-Xq",
            "-1",
            "-v",
            "ON_ERROR_STOP=1",
            "-U",
            "postgres",
            input=sql,
        )
        run(
            "docker",
            "run",
            "--rm",
            "--pull=never",
            "--platform",
            "linux/amd64",
            "--network",
            "container:" + pg,
            "--cpus=1",
            f"--memory={args.memory_mib}m",
            f"--memory-swap={args.memory_mib}m",
            "--pids-limit=384",
            "-v",
            f"{work}:/input:ro",
            "-v",
            f"{ROOT}:/repo:ro",
            "-w",
            "/opt/rattle/rattle",
            "-e",
            "PGHOST=127.0.0.1",
            "-e",
            "PGUSER=postgres",
            "-e",
            "PGDATABASE=postgres",
            "-e",
            "PGPORT=5432",
            "-e",
            "RWF_WORKERS=1",
            "-e",
            f"GENERATION_ONLY={int(args.generation_only)}",
            "-e",
            "RATTLE_ROOT=/opt/rattle/rattle",
            "--entrypoint",
            "timeout",
            os.environ.get("RATTLE_IMAGE", "rattle-candidate:0.1"),
            "3600",
            "python3",
            "-uB",
            "/repo/benchmarks/compilation/measure.py",
            mode,
            str(args.rounds),
            *map(str, sizes),
        )
    finally:
        run("docker", "stop", pg, stdout=sp.DEVNULL)


if __name__ == "__main__":
    try:
        with tempfile.TemporaryDirectory() as tmp:
            main(Path(tmp).resolve())
    except sp.CalledProcessError as err:
        raise SystemExit(
            f"{err.cmd[0]} failed (exit {err.returncode}), see diagnostics and JSONL"
        ) from err
