"""Scale, repeatability and invariant report for 400-500 guests. Calls no AWS service.

    python -m tools.scale_report                          # seeded synthetic weddings
    python -m tools.scale_report --csv guests.csv         # also the web app's sample CSV (needs Node)
    python -m tools.scale_report --repeats 10

Every run goes through ``app.handler`` like the workflow does, in a fresh Python process with a different hash seed,
and the last one also gets the guests, tables and constraints in shuffled order. The report says whether all runs gave
the same answer, what the independent checker found, and the runtime on this machine (not a Lambda measurement).
Output is Markdown on stdout. ``SCALE_REPORT.md`` records a run of it.
"""

from __future__ import annotations

import argparse
import copy
import hashlib
import json
import os
import platform
import random
import shutil
import statistics
import subprocess
import sys
import tempfile
from collections import Counter
from pathlib import Path
from typing import Any

from tools import verify_workflow as verify

OPTIMIZER = Path(__file__).resolve().parents[1]


def describe(request: dict[str, Any]) -> dict[str, Any]:
    """What is in a request, so that a result can be read against it."""
    guests = request["guests"]
    active = [g for g in guests if g["status"] == "active"]
    families = Counter(g["familyGroupId"] for g in guests)
    tables = request["venue"]["tables"]
    return {
        "guests": len(guests),
        "cancelled": len(guests) - len(active),
        "families": len(families),
        "largest family": max(families.values(), default=0),
        "elderly / child": f"{sum(g['ageGroup'] == 'elderly' for g in active)} / "
        f"{sum(g['ageGroup'] == 'child' for g in active)}",
        "VIP": sum(bool(g.get("isVip")) for g in active),
        "wheelchair": sum(bool(g.get("accessibility", {}).get("wheelchairAccess")) for g in active),
        "diets": ", ".join(f"{k} {v}" for k, v in sorted(Counter(g.get("dietaryPreference") for g in active).items())),
        "guardian links": sum("guardianGuestId" in g for g in active),
        "must-not-sit pairs": sum(len(g.get("mustNotSitWithGuestIds", [])) for g in active),
        "tables / seats": f"{len(tables)} / {sum(t['capacity'] for t in tables)}",
        "venue objects": ", ".join(sorted({o["type"] for o in request["venue"]["objects"]})),
        "rules (must / prefer / low)": " / ".join(
            str(sum(c["priority"] == p and c["status"] == "active" for c in request["constraints"]))
            for p in ("must", "prefer", "low")
        ),
    }


def canonical(result: dict[str, Any]) -> str:
    """The result without its timestamp, as one comparable string."""
    return json.dumps({k: v for k, v in result.items() if k != "generatedAt"}, sort_keys=True)


def shuffled(request: dict[str, Any], seed: int = 1) -> dict[str, Any]:
    again = copy.deepcopy(request)
    rng = random.Random(seed)
    for items in (again["guests"], again["venue"]["tables"], again["venue"]["objects"], again["constraints"]):
        rng.shuffle(items)
    rng.shuffle(again["existingAssignments"])
    return again


def _run_once(request: dict[str, Any], hash_seed: int) -> tuple[dict[str, Any], float]:
    with tempfile.TemporaryDirectory() as folder:
        source, target = Path(folder) / "request.json", Path(folder) / "answer.json"
        source.write_text(json.dumps(request), encoding="utf-8")
        subprocess.run(
            [sys.executable, "-m", "tools.scale_report", "--one", str(source), str(target)],
            cwd=OPTIMIZER,
            env={**os.environ, "PYTHONHASHSEED": str(hash_seed)},
            check=True,
            capture_output=True,
        )
        answer = json.loads(target.read_text(encoding="utf-8"))
    return answer["result"], answer["ms"]


def measure(request: dict[str, Any], repeats: int) -> dict[str, Any]:
    """``repeats`` runs of one request (at least 2; the last one shuffled) and what they showed."""
    runs = [_run_once(request, seed) for seed in range(1, repeats)]
    runs.append(_run_once(shuffled(request), repeats))
    result = runs[0][0]
    times = [ms for _, ms in runs]
    active = {g["id"] for g in request["guests"] if g["status"] == "active"}
    per_table = Counter(a["tableId"] for a in result["assignments"])
    seats = {t["id"]: t["capacity"] for t in request["venue"]["tables"]}
    return {
        "runs": repeats,
        "identical": len({canonical(r) for r, _ in runs}) == 1,
        "answer": hashlib.sha256(canonical(result).encode("utf-8")).hexdigest()[:12],
        "problems": verify.find_problems(request, result),
        "status": result["status"],
        "active": len(active),
        "seated": len(result["assignments"]),
        "unseated": len(active - {a["guestId"] for a in result["assignments"]}),
        "tables used": len(per_table),
        "over capacity": sum(count > seats[table] for table, count in per_table.items()),
        "locked in": sum(a["locked"] for a in request["existingAssignments"]),
        "violations": Counter((v["severity"], v["code"]) for v in result["violations"]),
        "median ms": statistics.median(times),
        "min ms": min(times),
        "max ms": max(times),
    }


def web_cases(csv: Path) -> list[tuple[str, dict[str, Any]]]:
    """The request the web app builds from a guest CSV, and a second run over its answer."""
    if not shutil.which("node"):
        raise SystemExit("--csv needs Node: the CSV is read by the web app's own code")
    with tempfile.TemporaryDirectory() as folder:
        out = Path(folder) / "web-csv.request.json"
        done = verify._node("build", str(csv.resolve()), str(out))
        if done.returncode:
            raise SystemExit(f"the web app's code rejected the CSV:\n{done.stdout}{done.stderr}")
        request = json.loads(out.read_text(encoding="utf-8"))
    first, _ = verify.invoke_like_workflow(request)
    return [("web-csv", request), ("web-csv-reoptimize", verify.reoptimization(request, first))]


def all_cases(csv: Path | None) -> list[tuple[str, dict[str, Any]]]:
    cases = verify.synthetic_cases()
    base = dict(cases)["synthetic-450"]
    first, _ = verify.invoke_like_workflow(base)
    cases.insert(2, ("synthetic-450-reoptimize", verify.reoptimization(base, first)))
    return cases + (web_cases(csv) if csv else [])


def markdown(cases: list[tuple[str, dict[str, Any]]], reports: dict[str, dict[str, Any]]) -> str:
    def table(header: list[str], rows: list[list[Any]]) -> str:
        lines = [header, ["---"] * len(header), *rows]
        return "\n".join("| " + " | ".join(str(cell) for cell in line) + " |" for line in lines)

    names = [name for name, _ in cases]
    facts = {name: describe(request) for name, request in cases}
    violations = sorted({key for name in names for key in reports[name]["violations"]})
    parts = [
        f"Machine: {platform.system()} {platform.machine()}, {os.cpu_count()} logical CPUs, "
        f"Python {platform.python_version()}.",
        "### Data\n\n"
        + table(["", *names], [[key, *(facts[n][key] for n in names)] for key in facts[names[0]]]),
        "### Results\n\n"
        + table(
            ["case", "status", "active", "seated", "unseated", "tables used", "over capacity", "locked in", "checker"],
            [
                [n, *(reports[n][k] for k in ("status", "active", "seated", "unseated", "tables used",
                                              "over capacity", "locked in")),
                 "PASS" if not reports[n]["problems"] else f"FAIL: {reports[n]['problems'][0]}"]
                for n in names
            ],
        ),
        "### Violations reported\n\n"
        + table(
            ["severity and code", *names],
            [[f"{severity} {code}", *(reports[n]["violations"].get((severity, code), 0) for n in names)]
             for severity, code in violations],
        ),
        "### Repeatability and runtime\n\n"
        + table(
            ["case", "runs", "same answer", "answer id", "median ms", "min ms", "max ms"],
            [
                [n, reports[n]["runs"], "yes" if reports[n]["identical"] else "NO", reports[n]["answer"],
                 *(f"{reports[n][k]:.0f}" for k in ("median ms", "min ms", "max ms"))]
                for n in names
            ],
        ),
    ]
    return "\n\n".join(parts) + "\n"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=(__doc__ or "").split("\n")[0])
    parser.add_argument("--csv", type=Path, help="also a guest CSV, built into a request by the web app's code")
    parser.add_argument("--repeats", type=int, default=5, help="runs per case (default 5, at least 2)")
    parser.add_argument("--one", nargs=2, type=Path, metavar=("REQUEST", "ANSWER"), help=argparse.SUPPRESS)
    args = parser.parse_args(argv)
    if args.one:
        request = json.loads(args.one[0].read_text(encoding="utf-8"))
        result, elapsed = verify.invoke_like_workflow(request)
        args.one[1].write_text(json.dumps({"result": result, "ms": elapsed}), encoding="utf-8")
        return 0
    if args.repeats < 2:
        parser.error("--repeats must be at least 2, or nothing is compared")
    cases = all_cases(args.csv)
    reports = {name: measure(request, args.repeats) for name, request in cases}
    print(markdown(cases, reports))
    return 0 if all(r["identical"] and not r["problems"] for r in reports.values()) else 1


if __name__ == "__main__":
    sys.exit(main())
