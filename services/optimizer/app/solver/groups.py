"""Seating units: guests who should never be separated.

A *unit* is a connected group of active guests linked by

* a couple relationship (``relationshipToGuests`` entry whose relationship is in
  ``COUPLE_RELATIONSHIPS``, declared by either guest), or
* a guardian link (``guardianGuestId``: a child stays with their guardian).

ASSUMPTION: the shared contract does not define a relationship vocabulary
(``relationship`` is free text). ``COUPLE_RELATIONSHIPS`` is our working list and must be
confirmed with Mann. Guardian links do not depend on any string.
References to unknown or cancelled guests are ignored.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

COUPLE_RELATIONSHIPS = frozenset(
    {"spouse", "partner", "husband", "wife", "fiance", "fiancee", "fiancé", "fiancée"}
)


@dataclass(frozen=True)
class Unit:
    guest_ids: tuple[str, ...]  # sorted
    family_id: str  # smallest familyGroupId among members (deterministic)

    def __len__(self) -> int:
        return len(self.guest_ids)


def _normalise(text: str) -> str:
    return text.strip().casefold()


def build_units(active_guests: list[dict[str, Any]]) -> list[Unit]:
    ids = {g["id"] for g in active_guests}
    family_of = {g["id"]: g["familyGroupId"] for g in active_guests}
    parent = {gid: gid for gid in ids}

    def find(x: str) -> str:
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def union(a: str, b: str) -> None:
        root_a, root_b = find(a), find(b)
        if root_a != root_b:
            parent[max(root_a, root_b)] = min(root_a, root_b)

    for guest in active_guests:
        gid = guest["id"]
        for link in guest.get("relationshipToGuests", []):
            other = link["guestId"]
            if other in ids and other != gid and _normalise(link["relationship"]) in COUPLE_RELATIONSHIPS:
                union(gid, other)
        guardian = guest.get("guardianGuestId")
        if guardian in ids and guardian != gid:
            union(gid, guardian)

    members: dict[str, list[str]] = {}
    for gid in sorted(ids):
        members.setdefault(find(gid), []).append(gid)

    return [
        Unit(guest_ids=tuple(group), family_id=min(family_of[g] for g in group))
        for _, group in sorted(members.items())
    ]


@dataclass
class Blocks:
    units: list[Unit]
    rejected_constraint_ids: list[str]  # hard keep_together constraints that clash with must-apart rules
    loosened_units: list[tuple[str, ...]]  # couple/guardian units that could not all be kept together


class _Components:
    """Union-find that refuses merges which would put a must-apart pair in one block."""

    def __init__(self, ids: list[str], apart: dict[str, set[str]]) -> None:
        self.parent = {i: i for i in ids}
        self.members = {i: {i} for i in ids}
        self.apart = apart

    def find(self, x: str) -> str:
        while self.parent[x] != x:
            self.parent[x] = self.parent[self.parent[x]]
            x = self.parent[x]
        return x

    def can_merge(self, ids: list[str] | tuple[str, ...]) -> bool:
        roots = sorted({self.find(i) for i in ids})
        for index, first in enumerate(roots):
            for second in roots[index + 1 :]:
                other = self.members[second]
                if any(self.apart.get(g, set()) & other for g in self.members[first]):
                    return False
        return True

    def merge(self, ids: list[str] | tuple[str, ...]) -> None:
        roots = sorted({self.find(i) for i in ids})
        keep = roots[0]
        for root in roots[1:]:
            self.parent[root] = keep
            self.members[keep] |= self.members.pop(root)


def build_blocks(
    active_guests: list[dict[str, Any]],
    keep_together: list[tuple[str, tuple[str, ...]]],
    apart: dict[str, set[str]],
) -> Blocks:
    """Glue guests into blocks that are seated as one piece.

    Precedence: must-apart rules > hard keep_together constraints > couple/guardian units.
    A keep_together constraint is applied all-or-nothing; a clashing one is rejected and reported.
    A clashing couple/guardian unit is kept as far as the apart rules allow.
    """
    ids = sorted(g["id"] for g in active_guests)
    family_of = {g["id"]: g["familyGroupId"] for g in active_guests}
    comps = _Components(ids, apart)

    rejected: list[str] = []
    for constraint_id, members in sorted(keep_together):
        if comps.can_merge(members):
            comps.merge(members)
        else:
            rejected.append(constraint_id)

    loosened: list[tuple[str, ...]] = []
    for unit in build_units(active_guests):
        anchor, *rest = unit.guest_ids
        left_out = False
        for member in rest:
            if comps.can_merge((anchor, member)):
                comps.merge((anchor, member))
            else:
                left_out = True
        if left_out:
            loosened.append(unit.guest_ids)

    units = [
        Unit(guest_ids=tuple(sorted(group)), family_id=min(family_of[g] for g in group))
        for _, group in sorted(comps.members.items())
    ]
    return Blocks(units=units, rejected_constraint_ids=sorted(rejected), loosened_units=sorted(loosened))
