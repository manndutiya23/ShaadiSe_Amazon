"""Family-aware, constraint-aware, capacity-respecting, deterministic table assignment.

Pure functions only: no I/O, no clock, no randomness. The same guests and tables always
give the same output, whatever order they arrive in. Every tie is broken by an explicit
key (table natural order, then ids).

Rules implemented here (highest precedence first):

1. Capacity is a hard limit and every guest is seated at most once.
2. Must-apart pairs (``apart``) never share a table.
3. Guests in ``fixed`` (locked or kept existing assignments) are never moved; they only use up seats.
4. A *unit* (a block of guests glued by a hard keep_together constraint, a couple, or a guardian
   with their dependants) is never separated unless no table has room for it. If some of its members
   are already fixed, the rest join them first.
5. A family is kept at one table when some table can hold all of it (best fit). Otherwise it is
   split along unit boundaries into as few tables as possible, preferring tables near each other.
6. With a ``SpatialModel``: families covered by spatial constraints are placed first (must, prefer, low), each
   choosing the table with the lowest spatial cost before any packing rule; tables that overlap a blocked area
   are never used for new guests.

This is a greedy heuristic, not an exact solver: if it reports a guest as blocked by an apart rule,
that means *this method* found no seat, not that none exists.

Not implemented yet: non-spatial soft preferences (Step 7).
"""

from __future__ import annotations

import re
from collections import Counter
from dataclasses import dataclass, field
from typing import Any

from app.solver.groups import Unit, build_units
from app.solver.spatial import SpatialModel

_DIGITS = re.compile(r"(\d+)")
_NONE: frozenset[str] = frozenset()


def natural_key(text: str) -> tuple:
    """Sort 'Table 2' before 'Table 10'."""
    return tuple((0, int(p)) if p.isdigit() else (1, p.lower()) for p in _DIGITS.split(text) if p != "")


def ordered_tables(tables: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return sorted(tables, key=lambda t: (natural_key(t["label"]), t["id"]))


@dataclass
class Placement:
    pairs: list[tuple[str, str]] = field(default_factory=list)  # (guest_id, table_id), fixed guests included
    unassigned: list[str] = field(default_factory=list)  # every guest left without a seat
    blocked: list[str] = field(default_factory=list)  # subset: seats existed but apart rules forbade them


@dataclass(frozen=True)
class _Pending:
    free: tuple[str, ...]  # members still to seat
    seated_tables: tuple[str, ...]  # tables of already fixed members, most members first


def assign_guests(
    guests: list[dict[str, Any]],
    tables: list[dict[str, Any]],
    units: list[Unit] | None = None,
    apart: dict[str, set[str]] | None = None,
    fixed: dict[str, str] | None = None,
    spatial: SpatialModel | None = None,
) -> Placement:
    active = [g for g in guests if g["status"] == "active"]
    apart = apart or {}
    fixed = fixed or {}
    ordered = ordered_tables(tables)
    order = {t["id"]: i for i, t in enumerate(ordered)}
    remaining = {t["id"]: t["capacity"] for t in ordered}
    occupants: dict[str, set[str]] = {t["id"]: set() for t in ordered}

    seat_of: dict[str, str] = {}
    for guest_id, table_id in fixed.items():
        seat_of[guest_id] = table_id
        remaining[table_id] -= 1
        occupants[table_id].add(guest_id)
    if spatial is not None:
        for table_id in spatial.unusable:  # nobody new at a table that overlaps a blocked area
            remaining[table_id] = 0

    def cost(guest_ids, table_id: str) -> float:
        return spatial.cost(guest_ids, table_id, seat_of) if spatial is not None else 0.0

    def nearest(table_id: str, others: list[str]) -> float:
        if spatial is None or not others:
            return 0.0
        return round(min(spatial.table_distance(table_id, other) for other in others), 6)

    def family_rank(family_id: str) -> int:
        if spatial is None:
            return 0
        return max(spatial.priority_of(g) for p in families[family_id] for g in p.free)

    families: dict[str, list[_Pending]] = {}
    family_seated: dict[str, Counter] = {}  # tables of every already seated member, including whole units
    for unit in units if units is not None else build_units(active):
        seated = Counter(fixed[g] for g in unit.guest_ids if g in fixed)
        family_seated.setdefault(unit.family_id, Counter()).update(seated)
        free = tuple(g for g in unit.guest_ids if g not in fixed)
        if not free:
            continue
        seated_tables = tuple(sorted(seated, key=lambda t: (-seated[t], order[t])))
        families.setdefault(unit.family_id, []).append(_Pending(free, seated_tables))

    def family_size(family_id: str) -> int:
        return sum(len(p.free) for p in families[family_id])

    unassigned: list[str] = []
    blocked: list[str] = []

    def clashes(table_id: str, guest_ids) -> bool:
        seated = occupants[table_id]
        return any(apart.get(g, _NONE) & seated for g in guest_ids)

    def put(guest_id: str, table_id: str, family_tables: list[str]) -> None:
        seat_of[guest_id] = table_id
        remaining[table_id] -= 1
        occupants[table_id].add(guest_id)
        if table_id not in family_tables:
            family_tables.append(table_id)

    for family_id in sorted(families, key=lambda f: (-family_rank(f), -family_size(f), f)):
        pendings = sorted(families[family_id], key=lambda p: (-len(p.free), p.free[0]))
        seated_here = family_seated[family_id]
        family_tables: list[str] = sorted(seated_here, key=lambda t: (-seated_here[t], order[t]))
        everyone = [g for p in pendings for g in p.free]
        everyone_set = set(everyone)
        internal_clash = any(apart.get(g, _NONE) & everyone_set for g in everyone)

        if not family_tables and not internal_clash:  # nobody seated yet: try the whole family at one table
            whole = [t for t in ordered if remaining[t["id"]] >= len(everyone) and not clashes(t["id"], everyone)]
            if whole:
                best = min(whole, key=lambda t: (cost(everyone, t["id"]), remaining[t["id"]], order[t["id"]]))
                for guest_id in everyone:
                    put(guest_id, best["id"], family_tables)
                continue

        for position, pending in enumerate(pendings):
            family_left = sum(len(p.free) for p in pendings[position:])
            roomy = [
                t for t in ordered if remaining[t["id"]] >= len(pending.free) and not clashes(t["id"], pending.free)
            ]
            roomy_ids = {t["id"] for t in roomy}
            chosen_id = next((t for t in pending.seated_tables if t in roomy_ids), None)  # join seated relatives
            if chosen_id is None and roomy:
                shared = [t for t in roomy if t["id"] in family_tables]
                if shared:  # stay with relatives already seated: tightest fit
                    chosen_id = min(
                        shared, key=lambda t: (cost(pending.free, t["id"]), remaining[t["id"]], order[t["id"]])
                    )["id"]
                else:  # open a table: best spatial cost, then fewest pieces, then nearest to the family's tables
                    chosen_id = min(
                        roomy,
                        key=lambda t: (
                            cost(pending.free, t["id"]),
                            -min(remaining[t["id"]], family_left),
                            nearest(t["id"], family_tables),
                            order[t["id"]],
                        ),
                    )["id"]
            if chosen_id is not None:
                for guest_id in pending.free:
                    put(guest_id, chosen_id, family_tables)
                continue

            # No table can hold the whole piece: split it as little as possible.
            unit_tables: list[str] = list(pending.seated_tables)
            for guest_id in pending.free:
                open_tables = [t for t in ordered if remaining[t["id"]] > 0 and not clashes(t["id"], (guest_id,))]
                if not open_tables:
                    unassigned.append(guest_id)
                    if any(remaining[t["id"]] > 0 for t in ordered):
                        blocked.append(guest_id)
                    continue
                chosen = min(
                    open_tables,
                    key=lambda t: (
                        0 if t["id"] in unit_tables else 1 if t["id"] in family_tables else 2,
                        cost((guest_id,), t["id"]),
                        nearest(t["id"], family_tables),
                        -remaining[t["id"]],
                        order[t["id"]],
                    ),
                )
                put(guest_id, chosen["id"], family_tables)
                if chosen["id"] not in unit_tables:
                    unit_tables.append(chosen["id"])

    pairs = sorted(seat_of.items(), key=lambda item: (order[item[1]], item[0]))
    return Placement(
        pairs=[(guest_id, table_id) for guest_id, table_id in pairs],
        unassigned=sorted(unassigned),
        blocked=sorted(blocked),
    )
