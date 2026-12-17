"""Family-aware, capacity-respecting, deterministic table assignment (Steps 2-3).

Pure functions only: no I/O, no clock, no randomness. The same guests and tables always
give the same output, whatever order they arrive in. Every tie is broken by an explicit
key (table natural order, then ids).

Rules implemented here:

1. Capacity is a hard limit and every guest is seated at most once.
2. A *unit* (couple, or guardian with their dependants) is never separated unless no
   table has enough free seats for it (reported by the caller as ``split_units``).
3. A family is kept at one table when some table can hold all of it (best fit).
   Otherwise it is split along unit boundaries into as few tables as possible.

Not implemented yet: constraints (Step 4), locks (Step 5), venue geometry (Step 6).
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any

from app.solver.groups import Unit, build_units

_DIGITS = re.compile(r"(\d+)")


def natural_key(text: str) -> tuple:
    """Sort 'Table 2' before 'Table 10'."""
    return tuple((0, int(p)) if p.isdigit() else (1, p.lower()) for p in _DIGITS.split(text) if p != "")


def ordered_tables(tables: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return sorted(tables, key=lambda t: (natural_key(t["label"]), t["id"]))


@dataclass
class Placement:
    pairs: list[tuple[str, str]] = field(default_factory=list)  # (guest_id, table_id)
    unassigned: list[str] = field(default_factory=list)
    split_units: list[tuple[str, ...]] = field(default_factory=list)  # units that could not stay together


def assign_guests(guests: list[dict[str, Any]], tables: list[dict[str, Any]]) -> Placement:
    active = [g for g in guests if g["status"] == "active"]
    ordered = ordered_tables(tables)
    order = {t["id"]: i for i, t in enumerate(ordered)}
    remaining = {t["id"]: t["capacity"] for t in ordered}

    families: dict[str, list[Unit]] = {}
    for unit in build_units(active):
        families.setdefault(unit.family_id, []).append(unit)

    def family_size(family_id: str) -> int:
        return sum(len(u) for u in families[family_id])

    seat_of: dict[str, str] = {}
    unassigned: list[str] = []
    split_units: list[tuple[str, ...]] = []

    def put(guest_id: str, table_id: str, family_tables: list[str]) -> None:
        seat_of[guest_id] = table_id
        remaining[table_id] -= 1
        if table_id not in family_tables:
            family_tables.append(table_id)

    for family_id in sorted(families, key=lambda f: (-family_size(f), f)):
        units = sorted(families[family_id], key=lambda u: (-len(u), u.guest_ids[0]))
        family_tables: list[str] = []

        whole = [t for t in ordered if remaining[t["id"]] >= family_size(family_id)]
        if whole:
            best = min(whole, key=lambda t: (remaining[t["id"]], order[t["id"]]))
            for unit in units:
                for guest_id in unit.guest_ids:
                    put(guest_id, best["id"], family_tables)
            continue

        for unit in units:
            roomy = [t for t in ordered if remaining[t["id"]] >= len(unit)]
            if roomy:
                shared = [t for t in roomy if t["id"] in family_tables]
                if shared:  # stay with relatives already seated: tightest fit
                    chosen = min(shared, key=lambda t: (remaining[t["id"]], order[t["id"]]))
                else:  # open the table with the most room: fewest pieces
                    chosen = min(roomy, key=lambda t: (-remaining[t["id"]], order[t["id"]]))
                for guest_id in unit.guest_ids:
                    put(guest_id, chosen["id"], family_tables)
                continue

            # No table can hold the whole unit: split it as little as possible.
            unit_tables: list[str] = []
            left_out = 0
            for guest_id in unit.guest_ids:
                open_tables = [t for t in ordered if remaining[t["id"]] > 0]
                if not open_tables:
                    unassigned.append(guest_id)
                    left_out += 1
                    continue
                chosen = min(
                    open_tables,
                    key=lambda t: (
                        0 if t["id"] in unit_tables else 1 if t["id"] in family_tables else 2,
                        -remaining[t["id"]],
                        order[t["id"]],
                    ),
                )
                put(guest_id, chosen["id"], family_tables)
                if chosen["id"] not in unit_tables:
                    unit_tables.append(chosen["id"])
            seated = len(unit.guest_ids) - left_out
            if seated and (len(unit_tables) > 1 or left_out):
                split_units.append(unit.guest_ids)  # separated; fully unseated units are not "split"

    pairs = sorted(seat_of.items(), key=lambda item: (order[item[1]], item[0]))
    return Placement(
        pairs=[(guest_id, table_id) for guest_id, table_id in pairs],
        unassigned=sorted(unassigned),
        split_units=sorted(split_units),
    )
