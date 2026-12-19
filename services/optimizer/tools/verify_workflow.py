"""Check the optimizer the way the deployed workflow uses it, without AWS.

Each case is serialized like the Node API writes its snapshot, served by a fake S3, and sent to ``app.handler`` as an
``OptimizationExecutionInput``. The answer is validated against the canonical result schema and checked against the
seating rules by code that does not reuse the solver.

    python -m tools.verify_workflow                       # synthetic 400, 450, 500, re-optimization, infeasible
    python -m tools.verify_workflow --csv guests.csv      # also a guest CSV imported by the web app's own code (Node)
    python -m tools.verify_workflow --check REQ RESULT    # check one saved pair, for example a real execution output
    python -m tools.verify_workflow --prepare BUCKET      # files for one real execution (--guests N, default 450)

With Node installed, the pairs are also checked with the Node API's own validation functions.
"""

from __future__ import annotations

import argparse
import copy
import hashlib
import io
import json
import shutil
import subprocess
import sys
import time
import uuid
from collections import Counter
from pathlib import Path
from typing import Any

from app import handler as lambda_handler
from app.core.contracts import validate_result
from tools.synthetic import make_request

OPTIMIZER = Path(__file__).resolve().parents[1]
OUT = OPTIMIZER / "dist" / "verification"
NODE_SCRIPT = OPTIMIZER / "tools" / "node_contract.mjs"
BUCKET = "synthetic-bucket"
STATE_LIMIT = 256 * 1024


class _Context:
    def __init__(self, request_id: str) -> None:
        self.aws_request_id = request_id


class _FakeS3:
    def __init__(self, body: bytes) -> None:
        self.body = body
        self.calls: list[dict[str, Any]] = []

    def get_object(self, **kwargs: Any) -> dict[str, Any]:
        self.calls.append(kwargs)
        return {"Body": io.BytesIO(self.body), "ContentLength": len(self.body)}


def serialize(request: dict[str, Any]) -> bytes:
    """Compact JSON, like ``JSON.stringify`` in the Node API."""
    return json.dumps(request, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


def execution_input(request: dict[str, Any], body: bytes, bucket: str = BUCKET) -> dict[str, Any]:
    event_id, run_id = request["eventId"], request["optimizationRunId"]
    return {
        "schemaVersion": "1.0",
        "optimizationRunId": run_id,
        "eventId": event_id,
        "snapshot": {
            "bucket": bucket,
            "key": f"events/{event_id}/snapshots/{run_id}.json",
            "versionId": "v1",
            "sha256": hashlib.sha256(body).hexdigest(),
        },
    }


def invoke_like_workflow(request: dict[str, Any]) -> tuple[dict[str, Any], float]:
    body = serialize(request)
    fake = _FakeS3(body)
    original = lambda_handler._get_s3_client
    lambda_handler._get_s3_client = lambda: fake
    try:
        started = time.perf_counter()
        result = lambda_handler.handler(execution_input(request, body), _Context("verify-run"))
        elapsed = (time.perf_counter() - started) * 1000
    finally:
        lambda_handler._get_s3_client = original
    assert len(fake.calls) == 1 and fake.calls[0]["VersionId"] == "v1"
    return result, elapsed


def _subjects(constraint: dict[str, Any], active: dict[str, dict[str, Any]]) -> list[set[str]]:
    """The active guests behind each subject id of a constraint."""
    field = {"family_group": "familyGroupId", "relationship_group": "relationshipToCouple"}.get(constraint["subjectType"])
    if field is None:
        return [{subject} & set(active) for subject in constraint["subjectIds"]]
    return [{g for g, guest in active.items() if guest.get(field) == subject} for subject in constraint["subjectIds"]]


def find_problems(request: dict[str, Any], result: dict[str, Any]) -> list[str]:
    """Everything wrong with ``result`` as an answer to ``request``. An empty list means it passed."""
    problems: list[str] = []
    try:
        validate_result(result)
    except Exception as error:  # noqa: BLE001 - reported, not raised
        return [f"result schema: {error}"]
    for key in ("eventId", "optimizationRunId"):
        if result[key] != request[key]:
            problems.append(f"{key} differs from the request")

    guests = {g["id"]: g for g in request["guests"]}
    active = {g: guest for g, guest in guests.items() if guest["status"] == "active"}
    tables = {t["id"]: t for t in request["venue"]["tables"]}
    seat: dict[str, str] = {}
    chairs: set[str] = set()
    for item in result["assignments"]:
        guest_id, table_id = item["guestId"], item["tableId"]
        if guest_id not in active:
            problems.append(f"{guest_id} is seated but not an active guest")
        if guest_id in seat:
            problems.append(f"{guest_id} is seated twice")
        seat[guest_id] = table_id
        if table_id not in tables:
            problems.append(f"unknown table {table_id}")
            continue
        chair = item.get("chairId")
        if chair is not None:
            if chair in chairs or chair not in {c["id"] for c in tables[table_id]["chairs"]}:
                problems.append(f"chair {chair} is used twice or is not at its table")
            chairs.add(chair)
    for table_id, count in Counter(seat.values()).items():
        if table_id in tables and count > tables[table_id]["capacity"]:
            problems.append(f"table {tables[table_id]['label']} holds {count} of {tables[table_id]['capacity']}")

    errors = [v for v in result["violations"] if v["severity"] == "error"]
    reported = {g for v in errors for g in v.get("affectedGuestIds", [])}
    unseated = set(active) - set(seat)
    if unseated - reported:
        problems.append(f"{len(unseated - reported)} unseated guest(s) not named in any error violation")
    if result.get("metrics", {}).get("unassignedCount") != len(unseated):
        problems.append("metrics.unassignedCount does not match the assignments")
    if result["status"] != ("infeasible" if unseated or errors else "completed"):
        problems.append(f"status {result['status']} does not fit {len(unseated)} unseated and {len(errors)} errors")

    returned = {a["guestId"]: a for a in result["assignments"]}
    released = {g for v in result["violations"] if v["code"] == "LOCKED_OVER_CAPACITY" for g in v["affectedGuestIds"]}
    for old in request["existingAssignments"]:
        guest_id, table = old["guestId"], tables.get(old["tableId"])
        if guest_id not in active or table is None or guest_id in released:
            continue
        chair_locked = any(c["id"] == old.get("chairId") and c["locked"] for c in table["chairs"])
        if not (old["locked"] or table["locked"] or chair_locked):
            continue
        new = returned.get(guest_id, {})
        if any(new.get(k) != old.get(k) for k in ("tableId", "chairId", "locked", "source")):
            problems.append(f"locked assignment of {guest_id} changed")

    named = {v.get("constraintId") for v in errors}
    for constraint in request["constraints"]:
        if constraint["priority"] != "must" or constraint["status"] != "active" or constraint["id"] in named:
            continue
        groups = [group for group in _subjects(constraint, active) if group]
        if constraint["type"] == "keep_together":
            members = set().union(*groups) if groups else set()
            if len(members) > 1 and (len({seat.get(g) for g in members}) > 1 or members - set(seat)):
                problems.append(f"must keep_together broken without a violation: {constraint['id']}")
        elif constraint["type"] == "keep_apart":
            holders = Counter(t for group in groups for t in {seat[g] for g in group if g in seat})
            if any(count > 1 for count in holders.values()):
                problems.append(f"must keep_apart broken without a violation: {constraint['id']}")
    pair_reports = {tuple(sorted(v["affectedGuestIds"])) for v in errors if v["code"] == "MUST_NOT_SIT_WITH_VIOLATED"}
    for guest_id, guest in active.items():
        for other in guest.get("mustNotSitWithGuestIds", []):
            if guest_id in seat and seat.get(guest_id) == seat.get(other) and tuple(sorted((guest_id, other))) not in pair_reports:
                problems.append(f"must-not-sit pair shares a table without a violation: {guest_id}")

    size = len(serialize(result))
    if size > STATE_LIMIT:
        problems.append(f"result is {size} bytes, over the {STATE_LIMIT} byte Step Functions state limit")
    return problems


def reoptimization(request: dict[str, Any], result: dict[str, Any]) -> dict[str, Any]:
    """A second run over a first proposal: manual locks, a locked table, locked chairs and cancellations."""
    again = copy.deepcopy(request)
    again["optimizationRunId"] = request["optimizationRunId"][:-12] + "0000000000ee"
    existing = copy.deepcopy(result["assignments"])
    tables = {t["id"]: t for t in again["venue"]["tables"]}
    free = {t: [c["id"] for c in table["chairs"]] for t, table in tables.items()}
    for index, item in enumerate(existing):
        if index % 7 == 0:  # manual lock, with a chair every other time (when the venue has chairs)
            item.update(locked=True, source="manual")
            if index % 14 == 0 and free[item["tableId"]]:
                item["chairId"] = free[item["tableId"]].pop()
    tables[existing[1]["tableId"]]["locked"] = True
    cancelled = {existing[i]["guestId"] for i in (0, 9, 23, 41) if i < len(existing)}
    for guest in again["guests"]:
        if guest["id"] in cancelled:
            guest["status"] = "cancelled"
    again["existingAssignments"] = existing
    return again


def synthetic_cases() -> list[tuple[str, dict[str, Any]]]:
    cases = [(f"synthetic-{n}", make_request(7, n)) for n in (400, 450, 500)]
    short = make_request(7, 500)
    short["optimizationRunId"] = short["optimizationRunId"][:-12] + "0000000000ff"
    short["venue"]["tables"] = short["venue"]["tables"][:40]
    return [*cases, ("infeasible-500", short)]


def prepare(bucket: str, guests: int = 450, out: Path = OUT) -> int:
    """Write the snapshot to upload and the execution input to start the workflow with. Calls no AWS service."""
    out.mkdir(parents=True, exist_ok=True)
    request = make_request(7, guests)
    request["optimizationRunId"] = str(uuid.uuid4())  # a new key, so an earlier snapshot is never overwritten
    body = serialize(request)
    envelope = execution_input(request, body, bucket)
    del envelope["snapshot"]["versionId"]  # S3 assigns it on upload; the loader works without it
    (out / f"aws-{guests}.snapshot.json").write_bytes(body)
    (out / f"aws-{guests}.input.json").write_text(json.dumps(envelope, indent=2), encoding="utf-8")
    print(f"1. upload  {out / f'aws-{guests}.snapshot.json'}\n   to      s3://{bucket}/{envelope['snapshot']['key']}")
    print(f"2. start the state machine with {out / f'aws-{guests}.input.json'}")
    print(f"3. save the execution output, then: --check <snapshot> <output>\n   sha256 {envelope['snapshot']['sha256']}")
    return 0


def _node(*args: str) -> subprocess.CompletedProcess:
    command = ["node", "--experimental-transform-types", "--no-warnings", str(NODE_SCRIPT), *args]
    return subprocess.run(command, capture_output=True, text=True, encoding="utf-8", cwd=OPTIMIZER)


def run(csv: Path | None, out: Path = OUT) -> int:
    shutil.rmtree(out, ignore_errors=True)
    out.mkdir(parents=True)
    node = shutil.which("node")
    cases = synthetic_cases()
    failed = 0
    if csv:
        if not node:
            print("--csv needs Node", file=sys.stderr)
            return 2
        built = _node("build", str(csv.resolve()), str(out / "web-csv.request.json"))
        if built.returncode:
            print(built.stdout + built.stderr, file=sys.stderr)
            return 1
        print(built.stdout.strip())
        cases.append(("web-csv", json.loads((out / "web-csv.request.json").read_text(encoding="utf-8"))))

    print(f"{'case':22} {'guests':>6} {'seated':>6} {'status':>11} {'request':>9} {'result':>9} {'ms':>6}  check")
    queue = list(cases)
    while queue:
        name, request = queue.pop(0)
        result, elapsed = invoke_like_workflow(request)
        (out / f"{name}.request.json").write_bytes(serialize(request))
        (out / f"{name}.result.json").write_bytes(serialize(result))
        problems = find_problems(request, result)
        failed += bool(problems)
        print(
            f"{name:22} {len(request['guests']):6} {len(result['assignments']):6} {result['status']:>11} "
            f"{len(serialize(request)) / 1024:7.1f}Ki {len(serialize(result)) / 1024:7.1f}Ki {elapsed:6.0f}  "
            f"{'PASS' if not problems else 'FAIL'}"
        )
        for problem in problems[:5]:
            print(f"    - {problem}")
        if name in ("synthetic-450", "web-csv") and result["assignments"]:
            queue.insert(0, (f"{name}-reoptimize", reoptimization(request, result)))

    if node:
        checked = _node("check", str(out))
        print(checked.stdout.strip() + checked.stderr.strip())
        failed += bool(checked.returncode)
    else:
        print("Node not found: the Node API's own checks were skipped.")
    print("ALL CHECKS PASSED" if not failed else "SOME CHECKS FAILED")
    return 1 if failed else 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--csv", type=Path, help="synthetic guest CSV to import with the web app's code")
    parser.add_argument("--check", nargs=2, type=Path, metavar=("REQUEST", "RESULT"))
    parser.add_argument("--prepare", metavar="BUCKET", help="write the files for one real workflow execution")
    parser.add_argument("--guests", type=int, default=450, help="guest count for --prepare")
    args = parser.parse_args(argv)
    if args.prepare:
        return prepare(args.prepare, args.guests)
    if args.check:
        request, result = (json.loads(p.read_text(encoding="utf-8")) for p in args.check)
        result = result.get("result", result)  # a Step Functions output may wrap it
        problems = find_problems(request, result)
        for problem in problems:
            print(f"- {problem}")
        print("PASS" if not problems else f"FAIL: {len(problems)} problem(s)")
        return 1 if problems else 0
    return run(args.csv)


if __name__ == "__main__":
    sys.exit(main())
