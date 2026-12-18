#!/usr/bin/env python
"""Smoke-test the built Lambda zip inside the AWS Lambda Runtime Interface Emulator (RIE). Local only: no AWS account.

    python scripts/smoke_lambda_rie.py [--zip dist/optimizer-lambda-x86_64.zip] [--guests 450] [--memory 1024]

Builds ONE throw-away image on top of ``public.ecr.aws/lambda/python:3.14`` (the base image bundles the emulator) that
holds the unzipped package at ``/var/task``, runs it with a read-only root filesystem, invokes ``app.handler.handler``
through the Lambda invoke API, checks the answers, reads the container log (what CloudWatch would hold), then removes
the container and image it created. Exit code 0 only if every check passed.

What this proves: the packaged zip imports and runs on the Lambda Python 3.14 runtime image, returns schema-valid results,
gives the same plan as the local code, writes nothing to disk, and logs the Lambda request id.
What it does not prove: anything about real AWS (IAM, VPC, API Gateway, cold-start time, real memory use, CloudWatch).
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
import uuid
import zipfile
from pathlib import Path

OPTIMIZER_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(OPTIMIZER_DIR))

from app.core.contracts import validate_result  # noqa: E402
from app.core.optimizer import optimize  # noqa: E402
from tests.events import http_api_event, rest_api_event  # noqa: E402
from tools.synthetic import make_request  # noqa: E402

IMAGE = "public.ecr.aws/lambda/python:3.14"
PLATFORM = "linux/amd64"
HANDLER = "app.handler.handler"
DEFAULT_ZIP = OPTIMIZER_DIR / "dist" / "optimizer-lambda-x86_64.zip"
FIXTURE = OPTIMIZER_DIR / "tests" / "fixtures" / "optimization-request.valid.json"


def docker(*args: str) -> str:
    return subprocess.run(["docker", *args], check=True, text=True, capture_output=True).stdout


def request_id_consistency(logs: str) -> tuple[int, int, int]:
    """(optimizer log lines, lines whose requestId differs from their invocation's START id, invocations) in a container log."""
    starts = re.findall(r"START RequestId: (\S+)", logs)
    counted = mismatched = 0
    for text in re.split(r"(?=START RequestId: )", logs):
        match = re.match(r"START RequestId: (\S+)", text)
        if not match:
            continue  # text before the first START belongs to no invocation
        for found in re.findall(r"event=optimize [^\n]*?requestId=(\S+)", text):
            counted += 1
            mismatched += found != match.group(1)
    return counted, mismatched, len(starts)


def strip_time(result: dict) -> dict:
    return {k: v for k, v in result.items() if k != "generatedAt"}


class Emulator:
    """One RIE container. ``close()`` removes only the container and image this object created."""

    def __init__(self, memory_mb: int, context: Path) -> None:
        self.name = f"shaadise-rie-{uuid.uuid4().hex[:8]}"
        self.image = f"{self.name}:local"
        (context / "Dockerfile").write_text(f"FROM {IMAGE}\nCOPY package/ /var/task/\n", encoding="utf-8", newline="\n")
        docker("build", "--quiet", "--platform", PLATFORM, "-t", self.image, str(context))
        docker(
            "run", "-d", "--platform", PLATFORM, "--name", self.name,
            "--memory", f"{memory_mb}m", "--memory-swap", f"{memory_mb}m",
            "--read-only", "--tmpfs", "/tmp:rw,size=512m",
            "-e", f"AWS_LAMBDA_FUNCTION_MEMORY_SIZE={memory_mb}", "-e", "AWS_LAMBDA_FUNCTION_NAME=shaadise-optimizer-local",
            "-p", "127.0.0.1::8080",
            self.image, HANDLER,
        )
        mapping = docker("port", self.name, "8080/tcp").strip().splitlines()[0]
        self.url = f"http://127.0.0.1:{mapping.rsplit(':', 1)[1]}/2015-03-31/functions/function/invocations"

    def invoke(self, event) -> tuple[dict, bool, float]:
        """Returns (decoded response, function_error, milliseconds). A raise is reported as a function error: real Lambda
        adds the header ``X-Amz-Function-Error``; the emulator does not, so the body (``errorType``) is checked too."""
        data = json.dumps(event).encode()
        deadline = time.time() + 30
        while True:
            started = time.perf_counter()
            try:
                request = urllib.request.Request(self.url, data=data, method="POST")
                with urllib.request.urlopen(request, timeout=120) as response:
                    body = response.read()
                    parsed = json.loads(body)
                    failed = response.headers.get("X-Amz-Function-Error") is not None or (
                        isinstance(parsed, dict) and "errorType" in parsed and "errorMessage" in parsed
                    )
                break
            except (urllib.error.URLError, ConnectionError):
                if time.time() > deadline:
                    raise
                time.sleep(0.5)
        return parsed, failed, (time.perf_counter() - started) * 1000

    def logs(self) -> str:
        done = subprocess.run(["docker", "logs", self.name], text=True, capture_output=True)
        return done.stdout + done.stderr

    def peak_memory_mib(self) -> str:
        done = subprocess.run(
            ["docker", "exec", self.name, "cat", "/sys/fs/cgroup/memory.peak"], text=True, capture_output=True
        )
        return f"{int(done.stdout.strip()) / 1048576:.0f} MiB" if done.returncode == 0 and done.stdout.strip().isdigit() else "n/a"

    def fs_changes(self) -> list[str]:
        return [line for line in docker("diff", self.name).splitlines() if line.strip()]

    def close(self) -> None:
        subprocess.run(["docker", "rm", "-f", self.name], capture_output=True, text=True)
        subprocess.run(["docker", "rmi", self.image], capture_output=True, text=True)


def run(zip_path: Path, guests: int, memory_mb: int) -> int:
    try:
        docker("version", "--format", "{{.Server.Version}}")
    except (OSError, subprocess.CalledProcessError):
        print("Docker is not running. Start Docker Desktop and try again.")
        return 2
    if not zip_path.exists():
        print(f"{zip_path} not found. Build it first: python scripts/build_lambda_zip.py build")
        return 2

    docker("pull", "--platform", PLATFORM, IMAGE)
    request = json.loads(FIXTURE.read_text(encoding="utf-8"))
    big = make_request(7, guests)
    broken = {k: v for k, v in request.items() if k != "venueId"}
    failures = 0
    emulator: Emulator | None = None

    with tempfile.TemporaryDirectory() as tmp:
        with zipfile.ZipFile(zip_path) as archive:
            archive.extractall(Path(tmp) / "package")
        try:
            emulator = Emulator(memory_mb, Path(tmp))
            print(f"container {emulator.name}  image {IMAGE}  handler {HANDLER}  memory {memory_mb} MiB  read-only root fs")

            def check(name: str, ok: bool, detail: str) -> None:
                nonlocal failures
                failures += not ok
                print(f"{'PASS' if ok else 'FAIL'}  {name:<40} {detail}")

            # 1 cold start through an HTTP-style event
            body, failed, ms = emulator.invoke(http_api_event("GET", "/health"))
            check("HTTP API v2  GET /health (cold)", not failed and body["statusCode"] == 200, f"{body.get('statusCode')} first call {ms:.0f} ms")

            # 2 raw request, compared with the local code
            body, failed, ms = emulator.invoke(request)
            local = optimize(request)
            same = not failed and strip_time(body) == strip_time(local)
            valid = False
            if not failed:
                validate_result(body)
                valid = True
            check("raw OptimizationRequest", valid and same, f"status={body.get('status')} same plan as local code: {same} ({ms:.0f} ms)")

            # 3 raw request, many guests
            body, failed, ms = emulator.invoke(big)
            ok = not failed and body.get("status") == "completed"
            if ok:
                validate_result(body)
            size = len(json.dumps(body))
            check(f"raw {guests}-guest request", ok and strip_time(body) == strip_time(optimize(big)),
                  f"status={body.get('status')} assigned={body.get('metrics', {}).get('assignedCount')} response {size / 1024:.0f} KiB ({ms:.0f} ms)")

            # 4 and 5 gateway shapes
            for label, event in (("HTTP API v2  POST /v1/optimize", http_api_event("POST", "/v1/optimize", request)),
                                 ("REST API v1  POST /v1/optimize", rest_api_event("POST", "/v1/optimize", request))):
                body, failed, ms = emulator.invoke(event)
                parsed = json.loads(body["body"]) if not failed else {}
                if not failed and body["statusCode"] == 200:
                    validate_result(parsed)
                check(label, not failed and body["statusCode"] == 200 and parsed.get("status") == "completed",
                      f"HTTP {body.get('statusCode')} ({ms:.0f} ms)")

            # 6 and 7 gateway errors
            body, failed, _ = emulator.invoke(http_api_event("POST", "/v1/optimize", broken))
            parsed = json.loads(body["body"]) if not failed else {}
            check("HTTP invalid body -> 400 envelope", not failed and body["statusCode"] == 400 and parsed["error"]["code"] == "VALIDATION_ERROR", f"{body.get('statusCode')} {parsed.get('error', {}).get('code')}")
            body, failed, _ = emulator.invoke(http_api_event("GET", "/nope"))
            parsed = json.loads(body["body"]) if not failed else {}
            check("HTTP unknown route -> 404 envelope", not failed and body["statusCode"] == 404 and parsed["error"]["code"] == "NOT_FOUND", f"{body.get('statusCode')} {parsed.get('error', {}).get('code')}")

            # 8 and 9 raw errors: Lambda reports a raise as a function error with the exception name
            body, failed, _ = emulator.invoke(broken)
            check("raw invalid request -> function error", failed and body.get("errorType") == "InvalidOptimizationRequest",
                  f"errorType={body.get('errorType')} message={str(body.get('errorMessage'))[:60]}")
            body, failed, _ = emulator.invoke([1, 2, 3])
            check("raw event not an object -> function error", failed and body.get("errorType") == "InvalidOptimizationRequest", f"errorType={body.get('errorType')}")

            # 10 nothing written
            changes = emulator.fs_changes()
            check("no file written (read-only root fs)", not changes, f"container changes: {len(changes)}")

            logs = emulator.logs()
            peak = emulator.peak_memory_mib()
        finally:
            if emulator:
                emulator.close()

    # log checks: every optimizer log line sits inside a START/END block and carries that block's request id
    counted, mismatched, invocations = request_id_consistency(logs)
    # calls that reach the pipeline log once: raw, big, two POSTs, invalid HTTP body, invalid raw request
    check("log lines carry the Lambda request id", counted == 6 and mismatched == 0 and invocations == 9,
          f"{counted} optimizer log lines in {invocations} invocations, mismatched ids: {mismatched}")
    forbidden = [g["id"] for g in request["guests"] if g["id"] in logs]
    check("no guest ids in the log", not forbidden, f"found {len(forbidden)}")

    out = zip_path.parent / "rie-smoke.log"
    out.write_text(logs, encoding="utf-8", newline="\n")
    print(f"container peak memory (cgroup, emulator on this laptop, not Lambda): {peak}")
    print(f"container log saved to {out}")
    sample = [l for l in logs.splitlines() if "event=optimize" in l][:2] + [l for l in logs.splitlines() if l.startswith("REPORT")][:2]
    for line in sample:
        print("  log>", line[:230])
    print("ALL PASSED" if not failures else f"{failures} FAILED")
    return 1 if failures else 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--zip", type=Path, default=DEFAULT_ZIP)
    parser.add_argument("--guests", type=int, default=450)
    parser.add_argument("--memory", type=int, default=1024, help="container memory limit in MiB (Lambda memory size proposal)")
    args = parser.parse_args()
    return run(args.zip.resolve(), args.guests, args.memory)


if __name__ == "__main__":
    raise SystemExit(main())
