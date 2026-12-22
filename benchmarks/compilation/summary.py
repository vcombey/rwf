"""Descriptive statistics only. Never pool replay with verified HTTP."""

import collections
import json
import statistics
import sys
from pathlib import Path


def summarize(path):
    groups = collections.defaultdict(list)
    with path.open() as f:
        header = json.loads(next(f))
        print(f"{path.name} · {header['mode']} · secondes")
        for line in f:
            data = json.loads(line)
            n = data.get("routes", 0)
            case = data.get("case", "setup")
            if "failure" in data:
                print(f"{n} routes — {data['failure']}")
            for name, duration in data.items():
                if name.endswith("_s"):
                    groups[(n, case, name)].append(duration)
    print(
        f"{'routes':>6} {'case':12} {'metric':18} {'N':>3} {'min':>10} {'median':>10} {'max':>10}"
    )
    for (n, case, name), xs in sorted(groups.items()):
        print(
            f"{n:6} {case:12} {name:18} {len(xs):3} {min(xs):10.4f} {statistics.median(xs):10.4f} {max(xs):10.4f}"
        )


if __name__ == "__main__":
    for file in sys.argv[1:] or sorted(Path(__file__).parent.glob("results*.jsonl")):
        summarize(Path(file))
