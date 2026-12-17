"""Optimizer entry point.

The optimizer is deterministic, has no database/network access and never publishes:
it takes an already validated OptimizationRequest dict and returns an OptimizationResult
dict (a proposal only). Persisting or publishing is done by Node-owned workflow logic.

Current capability (Step 4): capacity-respecting, unique, deterministic table assignment that
keeps families, couples and guardians together where capacity allows, enforces hard keep_together /
keep_apart / mustNotSitWith rules, detects conflicts, and reports every split and every unmet
constraint. Locks and spatial scoring are not implemented yet.
"""

from __future__ import annotations

from collections import Counter
from datetime import datetime, timezone
from typing import Any

from app.constraints.evaluate import evaluate
from app.constraints.resolve import resolve_constraints
from app.solver.assign import assign_guests, natural_key
from app.solver.groups import build_blocks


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
    active = [g for g in guests if g["status"] == "active"]

    resolved = resolve_constraints(guests, request["constraints"])
    blocks = build_blocks(active, [(r.id, r.members) for r in resolved.keep_together_hard], resolved.apart)
    placement = assign_guests(guests, tables, blocks.units, resolved.apart)
    seat_of = dict(placement.pairs)
    table_order = {t["id"]: i for i, t in enumerate(sorted(tables, key=lambda t: (natural_key(t["label"]), t["id"])))}

    result["assignments"] = [
        {"guestId": guest_id, "tableId": table_id, "locked": False, "source": "optimizer"}
        for guest_id, table_id in placement.pairs
    ]
    # With no existing assignments, every placed guest is a change.
    result["changedGuestIds"] = sorted(seat_of)

    cancelled = len(guests) - len(active)
    tables_used = len(set(seat_of.values()))
    family_ids = {g["familyGroupId"] for g in active}
    split_reports = _family_split_reports(active, seat_of, tables)
    description_of = {r.id: r.description for r in resolved.applied}
    violations: list[dict[str, Any]] = result["violations"]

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

    # Hard constraints that clash with must-not-sit-together rules were not applied.
    for constraint_id in blocks.rejected_constraint_ids:
        text = description_of[constraint_id]
        violations.append(
            {
                "constraintId": constraint_id,
                "severity": "error",
                "code": "CONSTRAINT_CONFLICT",
                "message": f"Constraint '{text}' conflicts with a must-not-sit-together rule, so it was not applied.",
            }
        )
        explanations.append(
            f"Constraint '{text}' cannot be met: some of its guests must not sit with each other. "
            "The must-not-sit-together rule was kept."
        )

    violations.extend(evaluate(resolved, seat_of, table_order, set(blocks.rejected_constraint_ids)))

    for constraint, reason in resolved.not_applied:
        if reason == "subject":
            violations.append(
                {
                    "constraintId": constraint["id"],
                    "severity": "warning",
                    "code": "CONSTRAINT_NOT_APPLIED",
                    "message": f"Constraint '{constraint['description']}' uses relationship_group subjects, "
                    "which are not supported yet.",
                }
            )
    unsupported_types = Counter(c["type"] for c, reason in resolved.not_applied if reason == "type")

    hard_count = sum(1 for r in resolved.applied if r.hard)
    enforced = hard_count - len(blocks.rejected_constraint_ids)
    if resolved.applied or resolved.must_not_sit_pairs:
        explanations.append(
            f"Enforced {enforced} hard constraint(s) and {len(resolved.must_not_sit_pairs)} must-not-sit-with pair(s). "
            f"{len(resolved.applied) - hard_count} soft constraint(s) are checked and reported but not optimised yet."
        )
    if unsupported_types:
        listing = ", ".join(f"{name} x{count}" for name, count in sorted(unsupported_types.items()))
        explanations.append(f"Not applied yet (venue-position rules): {listing}.")
    if resolved.inactive_count:
        explanations.append(f"Ignored {resolved.inactive_count} constraint(s) that are not active.")

    for family_id, members, table_ids, sizes in split_reports:
        explanations.append(
            f"Family '{family_id}' ({len(members)} guests) is spread over {len(table_ids)} tables "
            f"({' + '.join(str(s) for s in sizes)}) because of table capacity, "
            "must-not-sit-together rules and keeping couples and guardian groups together."
        )
        violations.append(
            {
                "severity": "compromise",
                "code": "FAMILY_SPLIT",
                "message": f"Family '{family_id}' is seated at {len(table_ids)} tables.",
                "affectedGuestIds": members,
                "affectedTableIds": table_ids,
            }
        )
    for group, why in [(g, "no table had enough free seats") for g in placement.split_units] + [
        (g, "a must-not-sit-together rule applies inside the group") for g in blocks.loosened_units
    ]:
        violations.append(
            {
                "severity": "warning",
                "code": "GROUP_SPLIT",
                "message": f"A couple or guardian group of {len(group)} guests could not be seated together: {why}.",
                "affectedGuestIds": list(group),
                "affectedTableIds": sorted({seat_of[g] for g in group if g in seat_of}, key=lambda t: table_order[t]),
            }
        )
        explanations.append(f"A couple or guardian group of {len(group)} guests was separated because {why}.")

    explanations.append("Locks and venue-position rules are not applied yet.")
    if cancelled:
        explanations.append(f"Skipped {cancelled} cancelled guest(s).")
    result["explanations"] = explanations

    blocked = set(placement.blocked)
    short_of_seats = [g for g in placement.unassigned if g not in blocked]
    if blocked:
        violations.append(
            {
                "severity": "error",
                "code": "HARD_CONSTRAINT_UNSATISFIABLE",
                "message": f"{len(blocked)} guest(s) could not be seated: every table with free seats already holds "
                "someone they must not sit with. This heuristic found no valid seat for them.",
                "affectedGuestIds": sorted(blocked),
            }
        )
    if short_of_seats:
        violations.append(
            {
                "severity": "error",
                "code": "INSUFFICIENT_CAPACITY",
                "message": f"{len(short_of_seats)} active guest(s) could not be seated: "
                "total table capacity is too small.",
                "affectedGuestIds": short_of_seats,
            }
        )

    has_error = any(v["severity"] == "error" for v in violations)
    result["status"] = "infeasible" if (placement.unassigned or has_error) else "completed"
    return result
