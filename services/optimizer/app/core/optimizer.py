"""Optimizer entry point.

The optimizer is deterministic, has no database/network access and never publishes:
it takes an already validated OptimizationRequest dict and returns an OptimizationResult
dict (a proposal only). Persisting or publishing is done by Node-owned workflow logic.

Current capability (Step 2): capacity-respecting, unique, deterministic table assignment.
Families, constraints, locks and spatial scoring are not implemented yet.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from app.solver.assign import basic_assignment


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _base(request: dict[str, Any], generated_at: str | None) -> dict[str, Any]:
    return {
        "schemaVersion": "1.0",
        "optimizationRunId": request["optimizationRunId"],
        "eventId": request["eventId"],
        "assignments": [],
        "violations": [],
        "explanations": [],
        "changedGuestIds": [],
        "generatedAt": generated_at or utc_now_iso(),
    }


def optimize(request: dict[str, Any], *, generated_at: str | None = None) -> dict[str, Any]:
    """Return a proposal for ``request``.

    ``generated_at`` exists so tests can pin the only non-deterministic field.
    """
    result = _base(request, generated_at)

    if request["existingAssignments"]:
        # Honouring locks is Step 5. Refuse rather than silently ignore a lock.
        result.update(
            status="failed",
            errorCode="NOT_IMPLEMENTED",
            errorMessage="Existing assignments and locks are not supported yet.",
        )
        return result

    guests = request["guests"]
    tables = request["venue"]["tables"]
    pairs, unassigned = basic_assignment(guests, tables)

    result["assignments"] = [
        {"guestId": guest_id, "tableId": table_id, "locked": False, "source": "optimizer"}
        for guest_id, table_id in pairs
    ]
    # With no existing assignments, every placed guest is a change.
    result["changedGuestIds"] = sorted(guest_id for guest_id, _ in pairs)

    active = sum(1 for g in guests if g["status"] == "active")
    cancelled = len(guests) - active
    tables_used = len({table_id for _, table_id in pairs})

    result["metrics"] = {
        "assignedCount": len(pairs),
        "unassignedCount": len(unassigned),
        "tablesUsed": tables_used,
    }
    result["explanations"] = [
        f"Placed {len(pairs)} of {active} active guests at {tables_used} of {len(tables)} tables "
        "in a fixed order, never above table capacity.",
        "Family, constraint, lock and spatial rules are not applied yet.",
    ]
    if cancelled:
        result["explanations"].append(f"Skipped {cancelled} cancelled guest(s).")

    if unassigned:
        result["status"] = "infeasible"
        result["violations"] = [
            {
                "severity": "error",
                "code": "INSUFFICIENT_CAPACITY",
                "message": f"{len(unassigned)} active guest(s) could not be seated: total table capacity is too small.",
                "affectedGuestIds": unassigned,
            }
        ]
    else:
        result["status"] = "completed"
    return result
