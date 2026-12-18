"""Local smoke test of the Lambda handler. Runs on this machine only: no AWS, no Docker, no network.

    python tools/smoke_local.py [request.json]

Calls ``app.handler.handler`` with the same kinds of events AWS would send and prints one line per case. It proves the
handler code path, not a deployment: Step 10 runs the packaged zip inside the Lambda emulator, Step 13 calls real AWS.
Exit code 0 only when every case behaved as expected.
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app.core.contracts import validate_result  # noqa: E402
from app.handler import InvalidOptimizationRequest, handler  # noqa: E402
from tests.events import FakeContext, http_api_event, rest_api_event  # noqa: E402

DEFAULT = ROOT / "tests" / "fixtures" / "optimization-request.valid.json"


def main() -> int:
    request = json.loads(Path(sys.argv[1] if len(sys.argv) > 1 else DEFAULT).read_text(encoding="utf-8"))
    broken = {k: v for k, v in request.items() if k != "venueId"}
    ctx = FakeContext()
    failures = 0

    def case(name: str, run, expect: str) -> None:
        nonlocal failures
        started = time.perf_counter()
        try:
            outcome = run()
        except Exception as exc:  # noqa: BLE001 - the smoke test reports every exception type by name
            outcome = f"raised {type(exc).__name__}"
        ok = outcome.startswith(expect)
        failures += not ok
        print(f"{'PASS' if ok else 'FAIL'}  {name:<34} {outcome}  ({(time.perf_counter() - started) * 1000:.0f} ms)")

    def raw():
        result = handler(request, ctx)
        validate_result(result)
        return f"result status={result['status']} assigned={result['metrics']['assignedCount']}"

    def http(event):
        def run():
            response = handler(event, ctx)
            body = json.loads(response["body"])
            if response["statusCode"] == 200 and "assignments" in body:
                validate_result(body)
                return f"HTTP 200 status={body['status']} requestId={response['headers']['x-request-id'][:8]}"
            return f"HTTP {response['statusCode']} {body.get('error', {}).get('code', body)}"

        return run

    case("raw OptimizationRequest", raw, "result status=")
    case("HTTP API v2  POST /v1/optimize", http(http_api_event("POST", "/v1/optimize", request)), "HTTP 200")
    case("REST API v1  POST /v1/optimize", http(rest_api_event("POST", "/v1/optimize", request)), "HTTP 200")
    case("HTTP API v2  GET /health", http(http_api_event("GET", "/health")), "HTTP 200")
    case("HTTP API v2  invalid body", http(http_api_event("POST", "/v1/optimize", broken)), "HTTP 400 VALIDATION_ERROR")

    def raw_invalid():
        try:
            handler(broken, ctx)
        except InvalidOptimizationRequest as exc:
            return f"raised InvalidOptimizationRequest: {str(exc)[:70]}"
        return "no error"

    case("raw invalid request", raw_invalid, "raised InvalidOptimizationRequest")
    print("ALL PASSED" if not failures else f"{failures} FAILED")
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
