"""Time the optimizer on seeded synthetic weddings (this machine only; not an AWS or Lambda measurement).

    python tools/benchmark.py [runs]

For each size it prints: request size, schema validation time, optimize time (median and worst of ``runs``) and the
quality numbers. Output is reproducible except for the timings themselves.
"""

from __future__ import annotations

import json
import statistics
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.core.contracts import validate_request, validate_result  # noqa: E402
from app.core.optimizer import optimize  # noqa: E402
from app.core.semantics import validate_request_semantics  # noqa: E402
from tools.synthetic import make_request  # noqa: E402


def main(runs: int) -> None:
    print(f"{'guests':>6} {'tables':>6} {'req KiB':>8} {'valid s':>8} {'opt med s':>10} {'opt max s':>10}  status  quality")
    for count in (400, 450, 500):
        request = make_request(7, count)
        size = len(json.dumps(request)) / 1024
        start = time.perf_counter()
        validate_request(request)
        validate_request_semantics(request)
        validation = time.perf_counter() - start
        times, result = [], None
        for _ in range(runs):
            start = time.perf_counter()
            result = optimize(request)
            times.append(time.perf_counter() - start)
        validate_result(result)
        quality = result["metrics"].get("softPreferenceSatisfaction", {})
        brief = " ".join(f"{k[:6]}={v:.2f}" for k, v in quality.items())
        print(
            f"{count:>6} {len(request['venue']['tables']):>6} {size:>8.0f} {validation:>8.2f} "
            f"{statistics.median(times):>10.3f} {max(times):>10.3f}  {result['status']:<9} {brief}"
        )


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 5)
