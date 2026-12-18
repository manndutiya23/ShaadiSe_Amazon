"""Invoke the deployed optimizer Lambda with a synthetic request and show its CloudWatch log lines.

Dry run by default: it prints what it would send and makes no AWS call. ``--run`` invokes the function.

Needs only the standard library and boto3 (preinstalled in AWS CloudShell), so this file and one event file are enough:

    python invoke_lambda.py --event optimization-request.valid.json          # dry run
    python invoke_lambda.py --event optimization-request.valid.json --run    # real invocation

It only calls ``lambda:InvokeFunction`` (log lines come back with the response). ``--cloudwatch`` also needs
``logs:FilterLogEvents``; ``--check-code ZIP`` also needs ``lambda:GetFunctionConfiguration``. It changes nothing in AWS.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import re
import sys
import time
from pathlib import Path
from typing import Any

REGION = "ap-south-1"
FUNCTION = "shaadise-optimizer"
SYNC_PAYLOAD_LIMIT = 6 * 1024 * 1024
DEFAULT_EVENT = Path(__file__).resolve().parents[1] / "tests" / "fixtures" / "optimization-request.valid.json"
RESULT_KEYS = ("schemaVersion", "optimizationRunId", "eventId", "status", "assignments", "violations", "explanations")
BAD_EVENT = {"eventId": "not-a-valid-request"}

Check = tuple[str, bool, str]


def load_event(path: Path) -> tuple[dict[str, Any], bytes]:
    event = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(event, dict) or "optimizationRunId" not in event or "guests" not in event:
        raise ValueError(f"{path} is not an OptimizationRequest (needs optimizationRunId and guests)")
    payload = json.dumps(event, separators=(",", ":")).encode("utf-8")
    if len(payload) > SYNC_PAYLOAD_LIMIT:
        raise ValueError(f"payload is {len(payload)} bytes; a synchronous invoke allows {SYNC_PAYLOAD_LIMIT}")
    return event, payload


def zip_code_sha256(path: Path) -> str:
    """The value Lambda shows as Code SHA-256 for this zip."""
    return base64.b64encode(hashlib.sha256(path.read_bytes()).digest()).decode("ascii")


def invoke(lambda_client: Any, function: str, payload: bytes) -> dict[str, Any]:
    response = lambda_client.invoke(
        FunctionName=function, InvocationType="RequestResponse", LogType="Tail", Payload=payload
    )
    raw = response["Payload"].read()
    return {
        "status": response["StatusCode"],
        "function_error": response.get("FunctionError"),
        "body": json.loads(raw) if raw else None,
        "log": base64.b64decode(response.get("LogResult", "")).decode("utf-8", "replace"),
        "request_id": response["ResponseMetadata"]["RequestId"],
    }


def log_line(log: str) -> str:
    return next((line for line in log.splitlines() if "event=optimize" in line), "")


def _log_check(outcome: str, answer: dict[str, Any]) -> Check:
    line = log_line(answer["log"])
    ok = f"outcome={outcome} " in line and f"requestId={answer['request_id']} " in line
    return (f"log line says outcome={outcome} with this request id", ok, "" if ok else (line or "no optimizer line"))


def check_result(event: dict[str, Any], answer: dict[str, Any]) -> list[Check]:
    body = answer["body"] if isinstance(answer["body"], dict) else {}
    missing = [key for key in RESULT_KEYS if key not in body]
    return [
        ("invoke returned 200", answer["status"] == 200, str(answer["status"])),
        ("no function error", not answer["function_error"], str(body.get("errorType", answer["function_error"] or ""))),
        ("body is an OptimizationResult", not missing, f"missing {missing}" if missing else ""),
        (
            "result belongs to this run and event",
            body.get("optimizationRunId") == event["optimizationRunId"] and body.get("eventId") == event.get("eventId"),
            "",
        ),
        ("status is completed or infeasible", body.get("status") in ("completed", "infeasible"), str(body.get("status"))),
        _log_check("completed", answer),
    ]


def check_rejection(answer: dict[str, Any]) -> list[Check]:
    body = answer["body"] if isinstance(answer["body"], dict) else {}
    return [
        (
            "bad request is a function error",
            bool(answer["function_error"]) and body.get("errorType") == "InvalidOptimizationRequest",
            str(body.get("errorType")),
        ),
        _log_check("rejected", answer),
    ]


def cloudwatch_lines(
    logs_client: Any, function: str, request_id: str, since_ms: int, wait_seconds: float = 60, sleep=time.sleep
) -> list[str]:
    """Lines of one invocation from CloudWatch Logs. Ingestion lags, so poll until the REPORT line is there."""
    query = {"logGroupName": f"/aws/lambda/{function}", "startTime": since_ms, "filterPattern": f'"{request_id}"'}
    waited = 0.0
    while True:
        lines: list[str] = []
        token: str | None = None
        while True:
            page = logs_client.filter_log_events(**query, **({"nextToken": token} if token else {}))
            lines += [event["message"].rstrip() for event in page.get("events", [])]
            token = page.get("nextToken")
            if not token:
                break
        if any(line.startswith("REPORT ") for line in lines) or waited >= wait_seconds:
            return lines
        sleep(5)
        waited += 5


def aws_clients(region: str, profile: str | None) -> tuple[Any, Any]:
    try:
        import boto3
        from botocore.config import Config
    except ImportError:
        raise SystemExit("boto3 is needed for --run. Use AWS CloudShell, or install boto3 and configure credentials.")
    session = boto3.Session(profile_name=profile, region_name=region)
    # One run means one invocation: no automatic retries.
    once = Config(retries={"max_attempts": 0}, read_timeout=60)
    return session.client("lambda", config=once), session.client("logs")


def report(title: str, answer: dict[str, Any], checks: list[Check]) -> bool:
    print(f"\n== {title} (request id {answer['request_id']})")
    for name, ok, detail in checks:
        print(f"  {'PASS' if ok else 'FAIL'}  {name}" + (f": {detail}" if detail and not ok else ""))
    print("  log tail returned by the invoke:")
    for line in answer["log"].splitlines():
        if re.match(r"(START|END|REPORT|INIT_START) |.*event=optimize", line):
            print(f"    {line.strip()}")
    return all(ok for _, ok, _ in checks)


def main(argv: list[str] | None = None, clients=aws_clients) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--run", action="store_true", help="really invoke the function (default: dry run)")
    parser.add_argument("--event", type=Path, default=DEFAULT_EVENT, help="OptimizationRequest JSON (synthetic only)")
    parser.add_argument("--function-name", default=FUNCTION)
    parser.add_argument("--region", default=REGION)
    parser.add_argument("--profile")
    parser.add_argument("--also-invalid", action="store_true", help="second invocation with a bad request")
    parser.add_argument("--cloudwatch", action="store_true", help="also read the lines back from CloudWatch Logs")
    parser.add_argument("--check-code", type=Path, metavar="ZIP", help="compare the deployed code with this zip first")
    args = parser.parse_args(argv)

    try:
        event, payload = load_event(args.event)
    except (OSError, ValueError) as error:
        print(f"event file problem: {error}", file=sys.stderr)
        return 2

    print(f"function : {args.function_name} ({args.region})")
    print(f"event    : {args.event.name}, {len(payload)} bytes, {len(event['guests'])} guests, sha256 {hashlib.sha256(payload).hexdigest()}")
    print(f"calls    : {2 if args.also_invalid else 1} synchronous invocation(s)")
    if not args.run:
        print("\nDRY RUN: nothing was sent to AWS. Add --run to invoke.")
        return 0

    lambda_client, logs_client = clients(args.region, args.profile)
    passed = True
    if args.check_code:
        deployed = lambda_client.get_function_configuration(FunctionName=args.function_name)["CodeSha256"]
        local = zip_code_sha256(args.check_code)
        print(f"\n  {'PASS' if deployed == local else 'FAIL'}  deployed code is {args.check_code.name}: {deployed}")
        passed = deployed == local

    cases = [("valid request", payload, lambda a: check_result(event, a))]
    if args.also_invalid:
        cases.append(("invalid request", json.dumps(BAD_EVENT).encode(), check_rejection))

    for title, body, check in cases:
        started_ms = int(time.time() * 1000) - 60_000  # allow some clock difference
        answer = invoke(lambda_client, args.function_name, body)
        passed &= report(title, answer, check(answer))
        if args.cloudwatch:
            lines = cloudwatch_lines(logs_client, args.function_name, answer["request_id"], started_ms)
            found = any(line.startswith("REPORT ") for line in lines)
            print(f"  {'PASS' if found else 'FAIL'}  found in CloudWatch Logs /aws/lambda/{args.function_name}:")
            for line in lines:
                print(f"    {line}")
            passed &= found

    print(f"\n{'ALL CHECKS PASSED' if passed else 'SOME CHECKS FAILED'}")
    return 0 if passed else 1


if __name__ == "__main__":
    sys.exit(main())
