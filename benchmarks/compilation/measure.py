"""Runs only inside the disposable toolchain container."""

import gzip
import json
import os
import re
import shutil
import signal
import subprocess as sp
import sys
import time
from pathlib import Path

clock = time.monotonic
root = Path.cwd()
compiler = "/repo/tests/compile.sh"
mode, count, *sizes = sys.argv[1:]
if mode not in ("verified", "offline"):
    raise SystemExit("unknown measurement mode")
offline = mode == "offline"
compare_sql = os.environ.get("COMPARE_SQL") == "1"


def elapsed(start):
    return round(clock() - start, 4)


def emit(**data):
    print(json.dumps(data), flush=True)


def timed(command, cwd, limit=180, **kw):
    start = clock()
    sp.run(["timeout", str(limit), *command], cwd=cwd, check=True, **kw)
    return elapsed(start)


def build(pkg):
    trace = Path("/tmp/trace.gz")
    seconds = timed(
        [
            "bazel",
            "--host_jvm_args=-Xmx512m",
            "--host_jvm_args=-XX:ActiveProcessorCount=1",
            "build",
            "--jobs=1",
            "--nokeep_going",
            "--profile=" + str(trace),
            "//" + pkg.name + ":app",
        ],
        root,
        1200,
        stdout=sys.stderr,
    )
    actions = {}
    with gzip.open(trace) as f:
        for e in json.load(f)["traceEvents"]:
            name = e.get("name", "")
            if name.startswith("Rattle") and "dur" in e:
                actions[name] = actions.get(name, 0) + e["dur"]
    return root / "bazel-bin" / pkg.name / "app", seconds, actions


def feedback(proc, bad=False):
    """Count from the request until ok, or until the first error line."""
    signal.alarm(180)
    first = None
    for line in proc.stdout:
        msg = line.strip()
        if msg.startswith("error:") and first is None:
            first = (clock(), msg)
        if msg in ("ok", "failed"):
            signal.alarm(0)
            if bad and msg == "failed" and first and "expected `bool`, found `i32`" in first[1]:
                return first
            if msg == "ok" and not bad:
                return clock(), None
            raise RuntimeError(f"unexpected compiler result: {msg}, {first}")
        if not bad:
            print(line, end="", file=sys.stderr)
    raise RuntimeError(f"compiler exited {proc.wait()}")


def trigger(proc):
    proc.stdin.write("\n")
    proc.stdin.flush()


def replay(pkg, marker):
    start = clock()
    response = sp.check_output(
        ["./app", "--request"],
        cwd=pkg,
        timeout=15,
        input=b"GET /board1 HTTP/1.1\r\nHost: localhost\r\nContent-Length: 0\r\n\r\n",
    )
    if not all(s in response for s in (b"HTTP/1.1 200", marker.encode(), b"Ticket 1", b"Support")):
        raise RuntimeError(response[:500])
    return elapsed(start)


def sql_error(pkg, original, tool, case="sql_error"):
    sources = json.loads(original)
    path = "routes/board1/get.rt"
    sources[path] = sources[path].replace("SELECT t.title", "SELECT t.absent")
    (pkg / "source.json").write_text(json.dumps(sources, separators=(",", ":")))
    start = clock()
    with sp.Popen(
        ["timeout", "180", tool, "--incremental"],
        cwd=pkg,
        stderr=sp.PIPE,
        text=True,
        stdout=sp.DEVNULL,
    ) as proc:
        first = None
        for line in proc.stderr:
            if "sql!" in line and path in line and first is None:
                first = elapsed(start)
                diagnostic = line.strip()
        if proc.wait() in (0, 124) or first is None:
            raise RuntimeError("expected SQL diagnostic")
        emit(routes=n, case=case, first_s=first, diagnostic=diagnostic)


def alarm(*_):
    raise TimeoutError("compiler timeout")


def snapshot(pkg):
    return {
        f.name: f.read_bytes()
        for f in [pkg / "main.rt", pkg / "generated.rt", pkg / "sources.json", pkg / "openapi.json"]
    } | {
        name: (pkg / name).read_bytes() for name in json.loads((pkg / "sources.json").read_bytes())
    }


def incremental(tool, pkg):
    start = clock()
    result = sp.run(
        ["timeout", "180", tool, "--incremental"],
        cwd=pkg,
        stdout=sp.PIPE,
        text=True,
        check=True,
    )
    (pkg / ".rwf-next").replace(pkg / ".rwf-previous")
    duration = elapsed(start)
    report = re.search(r"([0-9]+) modules reused, ([0-9]+) distinct SQL", result.stdout)
    if not report:
        raise RuntimeError("missing incremental counters")
    if compare_sql and int(report[2]) != n:
        raise RuntimeError("expected one distinct SQL statement per route")
    return duration, int(report[1]), int(report[2])


def compare_full(source, key):
    before = root / ("old" + str(n))
    shutil.copyfile(source, before / "source.json")
    if compare_sql:
        baseline, hits, texts = incremental(old_generator, before)
        emit(**key, baseline_s=baseline, baseline_reused=hits, baseline_distinct_sql=texts)
        return snapshot(before)
    baseline = timed([old_generator], before, stdout=sys.stderr)
    reference = snapshot(before)
    complete = timed([generator], before, stdout=sys.stderr)
    if snapshot(before) != reference:
        raise RuntimeError("clean generation differs from baseline")
    emit(**key, baseline_s=baseline, full_s=complete)
    return reference


def measure(pkg, rows):
    source = pkg / "source.json"
    route = pkg / "route_board1.rt"
    original = source.read_text()
    proc = None
    server = None if offline else Server()
    try:
        for i, (kind, marker) in enumerate(rows):
            if kind == "edit":
                source.write_text(original.replace("Board 1 v0", marker))
            key = {"routes": n, "case": kind, "iteration": i}

            # Alternate the order of whole rounds to reduce load/order bias.
            first = (i + 1) // 2 % 2 == 0
            if compare and first:
                reference = compare_full(source, key)
            start = clock()
            try:
                duration, reused, distinct = incremental(generator, pkg)
            except sp.CalledProcessError as err:
                emit(
                    routes=n,
                    case=kind,
                    iteration=i,
                    generation_failed_s=elapsed(start),
                    exit=err.returncode,
                )
                raise
            if marker not in route.read_text():
                raise RuntimeError("stale generated view")
            code = (pkg / "generated.rt").read_bytes()
            if code.count(b"crate::postgres::Cardinality::Many") != n:
                raise RuntimeError("wrong statement count")
            emit(
                **key,
                generation_s=duration,
                generated_bytes=len(code),
                reused=reused,
                distinct_sql=distinct,
            )
            if os.environ.get("GENERATION_ONLY") == "1":
                pass
            elif offline:
                begin = clock()
                if proc is None:
                    proc = sp.Popen(
                        ["bash", compiler, "app", "main.rt", "--threads", "1", "--incremental"],
                        cwd=pkg,
                        stdin=sp.PIPE,
                        stdout=sp.PIPE,
                        stderr=sp.STDOUT,
                        text=True,
                    )
                else:
                    trigger(proc)
                try:
                    end, _ = feedback(proc)
                except (TimeoutError, RuntimeError):
                    emit(**key, compile_failed_s=elapsed(begin))
                    raise
                emit(
                    **key,
                    incremental_s=round(end - begin, 4),
                    replay_s=replay(pkg, marker),
                    to_replay_s=elapsed(start),
                )
            else:
                binary, seconds, actions = build(pkg)
                restart, http = server.replace(binary, pkg, marker)
                emit(
                    **key,
                    bazel_s=seconds,
                    actions_us=actions,
                    restart_s=restart,
                    http_s=http,
                    to_http_s=elapsed(start),
                )
            if compare:
                if not first:
                    reference = compare_full(source, key)
                if reference != snapshot(pkg):
                    raise RuntimeError("incremental generation differs from baseline")
                emit(**key, byte_parity=True)
        if proc is not None:
            good = route.read_text()
            for _ in range(int(count)):
                route.write_text(good.replace("let board =", "let board: bool ="))
                start = clock()
                trigger(proc)
                end, diagnostic = feedback(proc, bad=True)
                emit(
                    routes=n,
                    case="type_error",
                    first_s=round(end - start, 4),
                    diagnostic=diagnostic,
                )
                route.write_text(good)
                start = clock()
                trigger(proc)
                feedback(proc)
                emit(
                    routes=n,
                    case="repair",
                    incremental_s=elapsed(start),
                    replay_s=replay(pkg, marker),
                )
    finally:
        signal.alarm(0)
        if proc is not None:
            proc.stdin.close()
            if proc.poll() is None:
                proc.terminate()
            proc.wait(timeout=10)
        if server:
            server.stop()


signal.signal(signal.SIGALRM, alarm)
sp.run(["sha256sum", "-c", "../binaries.sha256"], check=True, stdout=sys.stderr)
gen = shutil.copytree("/input/gen", root / "benchgen")
if offline:
    seconds = timed(["bash", compiler, "generator", "main.rt", "--threads", "1"], gen)
    generator, actions = gen / "generator", {}
else:
    from verified import Server

    generator, seconds, actions = build(gen)
emit(generator_build_s=seconds, actions_us=actions, rev=os.environ["RATTLE_REV"])
compare = offline and Path("/input/old").exists()
if compare:
    old = shutil.copytree("/input/old", root / "old")
    timed(["bash", compiler, "generator", "main.rt", "--threads", "1"], old)
    old_generator = old / "generator"
failed = False
for size in sizes:
    n = int(size)
    pkg = shutil.copytree("/input/pkg" + size, root / ("bench" + size))
    if compare:
        shutil.copytree("/input/old" + size, root / ("old" + size))
    rows = [("cold", "Board 1 v0")]
    for j in range(int(count)):
        rows.extend([("unchanged", rows[-1][1]), ("edit", f"Board 1 v{j + 1}")])
    try:
        measure(pkg, rows)
        if compare:
            # Even a perfect cache hit must fail if SQL cannot be checked.
            fail = sp.run(
                [generator, "--incremental"],
                cwd=pkg,
                timeout=30,
                check=False,
                env={**os.environ, "PGPORT": "1"},
                capture_output=True,
                text=True,
            )
            if fail.returncode == 0 or "SQL requires PostgreSQL" not in fail.stderr:
                raise RuntimeError(f"expected a database diagnostic on warm cache: {fail.stderr}")
            emit(routes=n, offline_database_rejected=True)
    except (RuntimeError, sp.SubprocessError, TimeoutError) as err:
        emit(routes=n, failure=str(err))
        failed = True
    # An SQL rejection is measurable even when the application compiler fails.
    try:
        original = (Path("/input/pkg" + size) / "source.json").read_text()
        if compare_sql:
            sql_error(root / ("old" + size), original, old_generator, "baseline_sql_error")
        sql_error(pkg, original, generator)
    except (RuntimeError, sp.SubprocessError, TimeoutError) as err:
        emit(routes=n, case="sql_error", failure=str(err))
        failed = True
    emit(
        routes=n,
        cgroup_peak=int(Path("/sys/fs/cgroup/memory.peak").read_text()),
        memory_events=dict(
            line.split() for line in Path("/sys/fs/cgroup/memory.events").read_text().splitlines()
        ),
    )
sys.exit(int(failed))
