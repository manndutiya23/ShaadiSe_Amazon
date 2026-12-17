"""Optimizer entry point.

The optimizer is deterministic, has no database/network access and never publishes:
it takes an already validated OptimizationRequest dict and returns an OptimizationResult
dict (a proposal only). Persisting or publishing is done by Node-owned workflow logic.

Current capability (Step 5): capacity-respecting, unique, deterministic table assignment that
keeps families, couples and guardians together where capacity allows, enforces hard keep_together /
keep_apart / mustNotSitWith rules, detects conflicts, preserves locked assignments, keeps valid
existing assignments (targeted re-optimization), and reports every split, unmet constraint and
changed guest. Spatial scoring and soft-preference optimisation are not implemented yet.
"""

from __future__ import annotations

import copy
from collections import Counter
from datetime import datetime, timezone
from typing import Any

from app.constraints.evaluate import evaluate
from app.constraints.resolve import resolve_constraints
from app.solver.assign import assign_guests, natural_key
from app.solver.existing import plan_fixed
from app.solver.groups import build_blocks, build_units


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


def optimize(request: dict[str, Any], *, generated_at: str | None = None, keep_unlocked: bool = True) -> dict[str, Any]:
    """Return a proposal for ``request``.

    ``generated_at`` exists so tests can pin the only non-deterministic field.
    ``keep_unlocked=False`` would let unlocked existing assignments be reshuffled; no API field requests it yet
    (open question for Mann), so the endpoint always uses the default of keeping valid existing assignments.
    """
    result = _base(request, generated_at)

    guests = request["guests"]
    tables = request["venue"]["tables"]
    existing = request["existingAssignments"]
    active = [g for g in guests if g["status"] == "active"]

    resolved = resolve_constraints(guests, request["constraints"])
    blocks = build_blocks(active, [(r.id, r.members) for r in resolved.keep_together_hard], resolved.apart)
    rejected = set(blocks.rejected_constraint_ids)
    plan = plan_fixed(
        existing,
        guests,
        tables,
        resolved.apart,
        [r.members for r in resolved.keep_together_hard if r.id not in rejected],
        keep_unlocked=keep_unlocked,
    )
    placement = assign_guests(guests, tables, blocks.units, resolved.apart, fixed=plan.fixed)
    seat_of = dict(placement.pairs)
    table_order = {t["id"]: i for i, t in enumerate(sorted(tables, key=lambda t: (natural_key(t["label"]), t["id"])))}

    # Fixed guests keep their original record (source, lock flag, chair); everyone else is a new optimizer seat.
    result["assignments"] = [
        copy.deepcopy(plan.records[guest_id])
        if guest_id in plan.records
        else {"guestId": guest_id, "tableId": table_id, "locked": False, "source": "optimizer"}
        for guest_id, table_id in placement.pairs
    ]
    before = {a["guestId"]: a["tableId"] for a in existing}
    result["changedGuestIds"] = sorted(
        {g for g, t in seat_of.items() if before.get(g) != t} | {g for g in before if g not in seat_of}
    )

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

    if existing:
        kept_locked = len(plan.locked)
        kept_unlocked = len(plan.fixed) - kept_locked
        explanations.append(
            f"Kept {kept_locked} locked and {kept_unlocked} unlocked existing assignment(s) unchanged. "
            f"{len(result['changedGuestIds'])} guest(s) changed (newly seated, moved or released)."
        )
        reasons = Counter(plan.released.values())
        labels = {
            "cancelled": "Released the seat(s) of {n} cancelled guest(s).",
            "unknown": "Dropped {n} existing assignment(s) for guests that are not in this request.",
            "table_missing": "{n} existing assignment(s) pointed to a table that is no longer in the venue.",
            "capacity": "Moved {n} guest(s) because their table is over capacity.",
            "apart": "Moved {n} guest(s) to respect a must-not-sit-together rule.",
            "keep_together": "Moved {n} guest(s) to satisfy a hard keep-together constraint.",
            "locked_over_capacity": "Released {n} locked guest(s) because more were locked to a table than it has seats.",
            "reshuffle": "Re-optimized {n} unlocked guest(s).",
        }
        for reason in sorted(reasons):
            explanations.append(labels[reason].format(n=reasons[reason]))
    violations.extend(plan.violations)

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
            "The must-not-sit-together rule was kept. Alternatives: change one of the two rules to 'prefer', "
            "or remove one of them."
        )

    evaluated = evaluate(resolved, seat_of, table_order, rejected)
    violations.extend(evaluated)
    for violation in evaluated:
        if violation["code"] in ("CONSTRAINT_VIOLATED", "MUST_NOT_SIT_WITH_VIOLATED"):
            explanations.append(
                f"{violation['message']} Alternatives: lower its priority to 'prefer', add table capacity, "
                "or unlock or move the guests involved."
            )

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

    loosened = set(blocks.loosened_units)
    for unit in sorted(build_units(active), key=lambda u: u.guest_ids):
        if len(unit) < 2:
            continue
        seated_tables = {seat_of[g] for g in unit.guest_ids if g in seat_of}
        unseated = [g for g in unit.guest_ids if g not in seat_of]
        if not seated_tables or (len(seated_tables) == 1 and not unseated):
            continue  # fully together, or fully unseated (reported as a capacity problem instead)
        why = (
            "a must-not-sit-together rule applies inside the group"
            if unit.guest_ids in loosened
            else "no single table could take the whole group (capacity, must-not-sit rules or locked seats)"
        )
        violations.append(
            {
                "severity": "warning",
                "code": "GROUP_SPLIT",
                "message": f"A couple or guardian group of {len(unit)} guests could not be seated together: {why}.",
                "affectedGuestIds": list(unit.guest_ids),
                "affectedTableIds": sorted(seated_tables, key=lambda t: table_order[t]),
            }
        )
        explanations.append(f"A couple or guardian group of {len(unit)} guests was separated because {why}.")

    explanations.append("Venue-position rules are not applied yet.")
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
