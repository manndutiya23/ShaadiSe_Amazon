"""Check a finished proposal against the resolved constraints and describe every miss.

This runs on the *result*, so it is an independent safety net: whatever the placement heuristic
did, a broken hard rule is always reported (never silently accepted).
"""

from __future__ import annotations

from collections import defaultdict
from typing import Any

from app.constraints.resolve import Resolved, ResolvedConstraints


def _tables_in_order(table_ids: set[str], table_order: dict[str, int]) -> list[str]:
    return sorted(table_ids, key=lambda t: table_order[t])


def _violation(resolved: Resolved, code: str, message: str, guests: list[str], tables: list[str]) -> dict[str, Any]:
    return {
        "constraintId": resolved.id,
        "severity": "error" if resolved.hard else "compromise",
        "code": code,
        "message": message,
        "affectedGuestIds": sorted(guests),
        "affectedTableIds": tables,
    }


def evaluate(
    resolved: ResolvedConstraints,
    seat_of: dict[str, str],
    table_order: dict[str, int],
    skip_constraint_ids: set[str],
) -> list[dict[str, Any]]:
    """Return violations for supported constraints and must-not-sit-with pairs."""
    violations: list[dict[str, Any]] = []

    for item in resolved.applied:
        if item.id in skip_constraint_ids:
            continue
        label = f"Constraint '{item.description}'"

        if item.unknown_subjects:
            violations.append(
                {
                    "constraintId": item.id,
                    "severity": "warning",
                    "code": "CONSTRAINT_SUBJECT_UNKNOWN",
                    "message": f"{label}: {item.unknown_subjects} subject id(s) match no guest or family in this request.",
                }
            )

        if item.type == "keep_together":
            members = item.members
            if len(members) < 2:
                continue
            seated_tables = {seat_of[g] for g in members if g in seat_of}
            unseated = [g for g in members if g not in seat_of]
            if len(seated_tables) > 1 or unseated:
                reason = (
                    f"its guests are spread over {len(seated_tables)} tables"
                    if len(seated_tables) > 1
                    else f"{len(unseated)} of its guests have no seat"
                )
                violations.append(
                    _violation(
                        item,
                        "CONSTRAINT_VIOLATED" if item.hard else "CONSTRAINT_NOT_MET",
                        f"{label} (keep together, {item.priority}) is not met: {reason}.",
                        list(members),
                        _tables_in_order(seated_tables, table_order),
                    )
                )

        elif item.type == "keep_apart":
            group_of = {g: index for index, group in enumerate(item.groups) for g in group}
            by_table: dict[str, dict[int, list[str]]] = defaultdict(lambda: defaultdict(list))
            for guest_id, index in group_of.items():
                if guest_id in seat_of:
                    by_table[seat_of[guest_id]][index].append(guest_id)
            shared = {t: groups for t, groups in by_table.items() if len(groups) > 1}
            if shared:
                guests = [g for groups in shared.values() for members in groups.values() for g in members]
                violations.append(
                    _violation(
                        item,
                        "CONSTRAINT_VIOLATED" if item.hard else "CONSTRAINT_NOT_MET",
                        f"{label} (keep apart, {item.priority}) is not met at {len(shared)} table(s).",
                        guests,
                        _tables_in_order(set(shared), table_order),
                    )
                )

    for first, second in resolved.must_not_sit_pairs:
        if first in seat_of and second in seat_of and seat_of[first] == seat_of[second]:
            violations.append(
                {
                    "severity": "error",
                    "code": "MUST_NOT_SIT_WITH_VIOLATED",
                    "message": "Two guests who must not sit together share a table.",
                    "affectedGuestIds": sorted((first, second)),
                    "affectedTableIds": [seat_of[first]],
                }
            )
    return violations
