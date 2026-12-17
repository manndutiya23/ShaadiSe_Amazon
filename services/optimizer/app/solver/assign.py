"""Step 2 baseline assignment: capacity-respecting, unique, order-independent.

Pure functions only: no I/O, no clock, no randomness. The same guests and tables
always give the same output, whatever order they arrive in.

This is deliberately the simplest correct baseline. It does NOT yet keep families,
couples or guardians together (Step 3), apply constraints (Step 4), honour locks
(Step 5) or use venue geometry (Step 6).
"""

from __future__ import annotations

import re
from typing import Any

_DIGITS = re.compile(r"(\d+)")


def natural_key(text: str) -> tuple:
    """Sort 'Table 2' before 'Table 10'."""
    return tuple(int(p) if p.isdigit() else p.lower() for p in _DIGITS.split(text))


def ordered_tables(tables: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return sorted(tables, key=lambda t: (natural_key(t["label"]), t["id"]))


def ordered_guests(guests: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Active guests only, ordered by family then id (stable and input-order independent)."""
    active = [g for g in guests if g["status"] == "active"]
    return sorted(active, key=lambda g: (g["familyGroupId"], g["id"]))


def basic_assignment(
    guests: list[dict[str, Any]], tables: list[dict[str, Any]]
) -> tuple[list[tuple[str, str]], list[str]]:
    """Fill tables in order up to ``capacity``.

    Returns ``(pairs, unassigned_guest_ids)`` where ``pairs`` is a list of
    ``(guest_id, table_id)`` in table order and each guest appears at most once.
    """
    pending = [g["id"] for g in ordered_guests(guests)]
    pairs: list[tuple[str, str]] = []
    cursor = 0
    for table in ordered_tables(tables):
        take = pending[cursor : cursor + table["capacity"]]
        pairs.extend((guest_id, table["id"]) for guest_id in take)
        cursor += len(take)
        if cursor >= len(pending):
            break
    return pairs, pending[cursor:]
