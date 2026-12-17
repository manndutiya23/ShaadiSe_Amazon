"""Optimizer entry point.

The optimizer is deterministic, has no database/network access and never publishes:
it takes an already validated OptimizationRequest dict and returns an OptimizationResult
dict (a proposal only). Persisting or publishing is done by Node-owned workflow logic.

Current capability (Step 3): capacity-respecting, unique, deterministic table assignment that
keeps families, couples and guardians together where capacity allows, and reports every split.
Constraints, locks and spatial scoring are not implemented yet.
"""

from __future__ import annotations

from collections import Counter
from datetime import datetime, timezone
from typing import Any

from app.solver.assign import assign_guests, natural_key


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


def _family_split_reports(
    guests: list[dict[str, Any]], seat_of: dict[str, str], tables: list[dict[str, Any]]
) -> list[tuple[str, list[str], list[str], list[int]]]:
    """Families seated at more than one table: (family id, guest ids, table ids, group sizes)."""
    table_order = {t["id"]: i for i, t in enumerate(sorted(tables, key=lambda t: (natural_key(t["label"]), t["id"])))}
    by_family: dict[str, list[str]] = {}
    for guest in guests:
        if guest["id"] in seat_of:
            by_family.setdefault(guest["familyGroupId"], []).append(guest["id"])

    reports = []
    for family_id in sorted(by_family):
        members = sorted(by_family[family_id])
        per_table = Counter(seat_of[g] for g in members)
        if len(per_table) > 1:
            table_ids = sorted(per_table, key=lambda t: table_order[t])
            sizes = sorted(per_table.values(), reverse=True)
            reports.append((family_id, members, table_ids, sizes))
    return reports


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
    placement = assign_guests(guests, tables)
    seat_of = dict(placement.pairs)

    result["assignments"] = [
        {"guestId": guest_id, "tableId": table_id, "locked": False, "source": "optimizer"}
        for guest_id, table_id in placement.pairs
    ]
    # With no existing assignments, every placed guest is a change.
    result["changedGuestIds"] = sorted(seat_of)

    active = [g for g in guests if g["status"] == "active"]
    cancelled = len(guests) - len(active)
    tables_used = len(set(seat_of.values()))
    family_ids = {g["familyGroupId"] for g in active}
    split_reports = _family_split_reports(active, seat_of, tables)

    result["metrics"] = {
        "assignedCount": len(seat_of),
        "unassignedCount": len(placement.unassigned),
        "tablesUsed": tables_used,
    }

    explanations = [
        f"Placed {len(seat_of)} of {len(active)} active guests at {tables_used} of {len(tables)} tables, "
        "never above table capacity.",
        f"{len(family_ids) - len(split_reports)} of {len(family_ids)} families are seated at a single table. "
        "Couples and guardians with their dependants are kept together whenever one table has room.",
    ]
    for family_id, members, table_ids, sizes in split_reports:
        explanations.append(
            f"Family '{family_id}' ({len(members)} guests) is spread over {len(table_ids)} tables "
            f"({' + '.join(str(s) for s in sizes)}) because of table capacity and keeping couples and "
            "guardian groups together."
        )
        result["violations"].append(
            {
                "severity": "compromise",
                "code": "FAMILY_SPLIT",
                "message": f"Family '{family_id}' is seated at {len(table_ids)} tables.",
                "affectedGuestIds": members,
                "affectedTableIds": table_ids,
            }
        )
    for group in placement.split_units:
        tables_of_group = sorted({seat_of[g] for g in group if g in seat_of})
        result["violations"].append(
            {
                "severity": "warning",
                "code": "GROUP_SPLIT",
                "message": f"A couple or guardian group of {len(group)} guests could not be seated together: "
                "no table had enough free seats.",
                "affectedGuestIds": list(group),
                "affectedTableIds": tables_of_group,
            }
        )
        explanations.append(
            f"A couple or guardian group of {len(group)} guests was separated because no table had enough free seats."
        )
    explanations.append("Constraints, locks and venue-position rules are not applied yet.")
    if cancelled:
        explanations.append(f"Skipped {cancelled} cancelled guest(s).")
    result["explanations"] = explanations

    if placement.unassigned:
        result["status"] = "infeasible"
        result["violations"].append(
            {
                "severity": "error",
                "code": "INSUFFICIENT_CAPACITY",
                "message": f"{len(placement.unassigned)} active guest(s) could not be seated: "
                "total table capacity is too small.",
                "affectedGuestIds": placement.unassigned,
            }
        )
    else:
        result["status"] = "completed"
    return result
