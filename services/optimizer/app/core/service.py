"""One pipeline for every entry point: validate request -> optimize -> validate result.

Used by ``POST /v1/optimize`` (local FastAPI and Lambda behind API Gateway) and by the raw Lambda invocation (Step
Functions task). It never writes anywhere and never calls AWS; the only side effect is one log line.

Errors are exceptions so each entry point can report them its own way:

* ``RequestRejected``  - the caller sent something invalid (HTTP 400). ``details`` holds JSON pointers and rule names only,
  never submitted values.
* ``ResultInvalid``    - our own bug: the optimizer produced a result that breaks the shared contract (HTTP 500).
"""

from __future__ import annotations

import logging
import time
from typing import Any

from app.core.contracts import ContractValidationError, validate_request, validate_result
from app.core.optimizer import optimize
from app.core.semantics import validate_request_semantics

logger = logging.getLogger("shaadise.optimizer")
logger.setLevel(logging.INFO)  # Lambda's root logger defaults to WARNING; without this the log lines would vanish


class RequestRejected(Exception):
    def __init__(self, details: list[Any], total: int) -> None:
        super().__init__("The request contains invalid fields.")
        self.details = details
        self.total = total


class ResultInvalid(Exception):
    def __init__(self, details: list[Any]) -> None:
        super().__init__("The optimizer could not produce a valid result.")
        self.details = details


def run_optimization(payload: Any, *, request_id: str, entry: str) -> dict[str, Any]:
    """Return a contract-valid OptimizationResult for ``payload`` or raise ``RequestRejected`` / ``ResultInvalid``.

    ``entry`` only labels the log line (``http`` or ``invoke``). Logged fields are counts and ids, never guest data.
    """
    started = time.perf_counter()
    try:
        validate_request(payload)
        validate_request_semantics(payload)
    except ContractValidationError as exc:
        logger.info(_line("rejected", request_id, entry, started, violations=exc.total))
        raise RequestRejected(exc.details, exc.total) from None

    result = optimize(payload)

    try:
        validate_result(result)
    except ContractValidationError as exc:
        # Our own bug, not the caller's. Log rule names only; never return internals.
        logger.error(_line("invalid_result", request_id, entry, started, rules=[d.get("rule") for d in exc.details[:3]]))
        raise ResultInvalid(exc.details) from None

    metrics = result.get("metrics", {})
    logger.info(
        _line(
            "completed",
            request_id,
            entry,
            started,
            runId=payload["optimizationRunId"],
            resultStatus=result["status"],
            guests=len(payload["guests"]),
            tables=len(payload["venue"].get("tables", [])),
            assigned=metrics.get("assignedCount"),
            unassigned=metrics.get("unassignedCount"),
            violations=len(result["violations"]),
        )
    )
    return result


def _line(outcome: str, request_id: str, entry: str, started: float, **fields: Any) -> str:
    """One JSON-ish ``key=value`` line that CloudWatch Logs Insights can parse (``| parse``) and humans can read."""
    base = {"event": "optimize", "outcome": outcome, "entry": entry, "requestId": request_id,
            "durationMs": round((time.perf_counter() - started) * 1000, 1)}
    base.update(fields)
    return " ".join(f"{key}={value}" for key, value in base.items())
