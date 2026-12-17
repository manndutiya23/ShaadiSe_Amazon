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
