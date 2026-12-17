"""Locks and targeted re-optimization: decide which existing assignments stay put.

Rules (from docs/PROJECT_BRIEF.md "Manual edits, locks and targeted re-optimization"):

* A locked assignment is never changed. An assignment counts as locked when its own ``locked`` flag is set,
  OR its table is locked, OR its chair is locked. (ASSUMPTION for table/chair locks: they freeze the
  assignments already there; confirm with Mann/Laksh.)
* An unlocked existing assignment is KEPT as long as it is still valid, to minimise movement. It is released
  (the guest is re-placed) only when it cannot stay: guest cancelled/unknown, table gone or in a blocked area, table over capacity,
  a must-not-sit-together clash with a seat that has priority, or it splits a hard keep_together constraint.
* Capacity is physical: if locked guests alone exceed a table, the extra locked guests (highest guest id first)
  are released and reported as an error. A locked guest who is cancelled is released with a warning.

Everything is deterministic: ties are broken by guest id and table order.
"""

from __future__ import annotations

from collections import Counter
from dataclasses import dataclass, field
from typing import Any, Iterable

from app.solver.assign import natural_key

_NONE: frozenset[str] = frozenset()


@dataclass
class FixedPlan:
    fixed: dict[str, str] = field(default_factory=dict)  # guest id -> table id (locked + kept)
    records: dict[str, dict[str, Any]] = field(default_factory=dict)  # guest id -> original assignment
    locked: set[str] = field(default_factory=set)  # subset of fixed
    released: dict[str, str] = field(default_factory=dict)  # guest id -> reason it is not fixed
    violations: list[dict[str, Any]] = field(default_factory=list)


def plan_fixed(
    existing: list[dict[str, Any]],
    guests: list[dict[str, Any]],
    tables: list[dict[str, Any]],
    apart: dict[str, set[str]],
    keep_together_sets: Iterable[tuple[str, ...]],
    *,
    keep_unlocked: bool = True,
    unusable: set[str] | None = None,
) -> FixedPlan:
    plan = FixedPlan()
    unusable = unusable or set()
    table_by_id = {t["id"]: t for t in tables}
    order = {t["id"]: i for i, t in enumerate(sorted(tables, key=lambda t: (natural_key(t["label"]), t["id"])))}
    guest_by_id = {g["id"]: g for g in guests}
    locked_chairs = {t["id"]: {c["id"] for c in t["chairs"] if c["locked"]} for t in tables}

    candidates: list[tuple[dict[str, Any], bool]] = []
    for assignment in sorted(existing, key=lambda a: a["guestId"]):
        guest_id = assignment["guestId"]
        guest = guest_by_id.get(guest_id)
        table = table_by_id.get(assignment["tableId"])
        is_locked = bool(
            assignment["locked"]
            or (table is not None and (table["locked"] or assignment.get("chairId") in locked_chairs[table["id"]]))
        )
        if guest is None:
            plan.released[guest_id] = "unknown"
        elif guest["status"] != "active":
            plan.released[guest_id] = "cancelled"
            if is_locked:
                plan.violations.append(
                    {
                        "severity": "warning",
                        "code": "LOCKED_GUEST_CANCELLED",
                        "message": "A locked guest is cancelled, so their locked seat was released.",
                        "affectedGuestIds": [guest_id],
                        "affectedTableIds": [assignment["tableId"]],
                    }
                )
        elif table is None:
            plan.released[guest_id] = "table_missing"
            if is_locked:
                plan.violations.append(
                    {
                        "severity": "error",
                        "code": "LOCKED_TABLE_MISSING",
                        "message": "A locked assignment points to a table that is not in the venue, so the lock "
                        "cannot be kept. The guest was placed again.",
                        "affectedGuestIds": [guest_id],
                    }
                )
        else:
            candidates.append((assignment, is_locked))

    used = {t["id"]: 0 for t in tables}
    occupants: dict[str, set[str]] = {t["id"]: set() for t in tables}

    def fix(assignment: dict[str, Any], locked: bool) -> None:
        guest_id, table_id = assignment["guestId"], assignment["tableId"]
        plan.fixed[guest_id] = table_id
        plan.records[guest_id] = assignment
        used[table_id] += 1
        occupants[table_id].add(guest_id)
        if locked:
            plan.locked.add(guest_id)

    def unfix(guest_id: str, reason: str) -> None:
        table_id = plan.fixed.pop(guest_id)
        plan.records.pop(guest_id)
        plan.locked.discard(guest_id)
        used[table_id] -= 1
        occupants[table_id].discard(guest_id)
        plan.released[guest_id] = reason

    # 1. Locked assignments first. Capacity is physical, so the extra ones are released and reported.
    over: dict[str, list[str]] = {}
    for assignment, locked in candidates:
        if not locked:
            continue
        table_id = assignment["tableId"]
        if used[table_id] < table_by_id[table_id]["capacity"]:
            fix(assignment, True)
        else:
            plan.released[assignment["guestId"]] = "locked_over_capacity"
            over.setdefault(table_id, []).append(assignment["guestId"])
    for table_id in sorted(over, key=lambda t: order[t]):
        plan.violations.append(
            {
                "severity": "error",
                "code": "LOCKED_OVER_CAPACITY",
                "message": f"More guests are locked to this table than it has seats ({table_by_id[table_id]['capacity']}). "
                "The extra locked guests were released because capacity cannot be exceeded.",
                "affectedGuestIds": sorted(over[table_id]),
                "affectedTableIds": [table_id],
            }
        )

    # 2. Unlocked existing assignments stay while they are still valid.
    for assignment, locked in sorted(
        ((a, l) for a, l in candidates if not l),
        key=lambda item: (guest_by_id[item[0]["guestId"]]["familyGroupId"], item[0]["guestId"]),
    ):
        guest_id, table_id = assignment["guestId"], assignment["tableId"]
        if not keep_unlocked:
            plan.released[guest_id] = "reshuffle"
        elif table_id in unusable:
            plan.released[guest_id] = "blocked_table"
        elif used[table_id] >= table_by_id[table_id]["capacity"]:
            plan.released[guest_id] = "capacity"
        elif apart.get(guest_id, _NONE) & occupants[table_id]:
            plan.released[guest_id] = "apart"
        else:
            fix(assignment, False)

    # 3. A hard keep_together set split across tables: unlocked members move to the anchor table.
    for members in keep_together_sets:
        seated = {g: plan.fixed[g] for g in members if g in plan.fixed}
        if len(set(seated.values())) < 2:
            continue
        locked_tables = {t for g, t in seated.items() if g in plan.locked}
        if locked_tables:
            anchor = min(locked_tables, key=lambda t: order[t])
        else:
            counts = Counter(seated.values())
            anchor = min(counts, key=lambda t: (-counts[t], order[t]))
        for guest_id in sorted(seated):
            if seated[guest_id] != anchor and guest_id not in plan.locked:
                unfix(guest_id, "keep_together")

    return plan
