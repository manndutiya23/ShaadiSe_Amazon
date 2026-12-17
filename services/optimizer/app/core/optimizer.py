"""Optimizer entry point.

The optimizer is deterministic, has no database/network access and never publishes:
it takes an already validated OptimizationRequest dict and returns an OptimizationResult
dict (a proposal only). Persisting or publishing is done by Node-owned workflow logic.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def optimize(request: dict[str, Any]) -> dict[str, Any]:
    """Return a proposal for ``request``.

    STEP 1 PLACEHOLDER: no seating algorithm exists yet. This returns a schema-valid
    ``failed`` result so callers can never mistake it for a real proposal.
    """
    return {
        "schemaVersion": "1.0",
        "optimizationRunId": request["optimizationRunId"],
        "eventId": request["eventId"],
        "status": "failed",
        "assignments": [],
        "violations": [],
        "explanations": [],
        "changedGuestIds": [],
        "generatedAt": utc_now_iso(),
        "errorCode": "NOT_IMPLEMENTED",
        "errorMessage": "The seating algorithm is not implemented yet.",
    }
