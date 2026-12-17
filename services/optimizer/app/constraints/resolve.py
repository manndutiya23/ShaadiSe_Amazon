"""Turn canonical SeatingConstraint records into concrete guest sets.

Supported: ``keep_together`` and ``keep_apart`` (plus the per-guest ``mustNotSitWithGuestIds`` rule) and the
spatial types ``near_entrance``, ``near_stage``, ``accessible_route``, ``avoid_activity_area`` and
``family_proximity`` (scored by ``app/solver/spatial.py``), and ``dietary_grouping`` / ``age_preference``
(scored by ``app/solver/prefs.py``). Any other type would be counted, never silently dropped.

ASSUMPTIONS (the shared contract leaves these open; confirm with Mann):

* ``subjectType: guest``: ``subjectIds`` are guest UUIDs; each guest is one *group*.
* ``subjectType: family_group``: ``subjectIds`` are ``familyGroupId`` strings; each family is one *group*
  made of its active guests.
* ``subjectType: relationship_group`` has no defined meaning yet and is reported, not applied.
* ``keep_together``: every guest of every group sits at one table (the union of the groups).
* ``keep_apart``: no two different groups share a table (members of one group may).
* Only ``priority: must`` is hard (enforced). ``prefer`` / ``low`` are evaluated and reported but not
  optimised yet (Step 7). Only ``status: active`` constraints are used.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

SOCIAL_TYPES = frozenset({"keep_together", "keep_apart"})
SPATIAL_TYPES = frozenset({"near_entrance", "near_stage", "accessible_route", "avoid_activity_area", "family_proximity"})
GROUPING_TYPES = frozenset({"dietary_grouping", "age_preference"})
SUPPORTED_TYPES = SOCIAL_TYPES | SPATIAL_TYPES | GROUPING_TYPES
_PRIORITY_RANK = {"must": 0, "prefer": 1, "low": 2}


@dataclass(frozen=True)
class Resolved:
    id: str
    type: str
    priority: str
    description: str
    groups: tuple[tuple[str, ...], ...]  # one tuple of active guest ids per subject id (empty ones dropped)
    unknown_subjects: int  # subject ids that match no guest/family in the request at all
    target_object_id: str | None = None
    parameters: dict[str, Any] = field(default_factory=dict, compare=False)

    @property
    def hard(self) -> bool:
        return self.priority == "must"

    @property
    def spatial(self) -> bool:
        return self.type in SPATIAL_TYPES

    @property
    def members(self) -> tuple[str, ...]:
        return tuple(sorted({g for group in self.groups for g in group}))


@dataclass
class ResolvedConstraints:
    applied: list[Resolved] = field(default_factory=list)
    not_applied: list[tuple[dict[str, Any], str]] = field(default_factory=list)  # (constraint, reason)
    inactive_count: int = 0
    apart: dict[str, set[str]] = field(default_factory=dict)  # hard "must not share a table" pairs
    must_not_sit_pairs: list[tuple[str, str]] = field(default_factory=list)  # from guest.mustNotSitWithGuestIds
    keep_together_hard: list[Resolved] = field(default_factory=list)


def _add_apart(apart: dict[str, set[str]], a: str, b: str) -> None:
    if a != b:
        apart.setdefault(a, set()).add(b)
        apart.setdefault(b, set()).add(a)


def resolve_constraints(guests: list[dict[str, Any]], constraints: list[dict[str, Any]]) -> ResolvedConstraints:
    out = ResolvedConstraints()
    all_ids = {g["id"] for g in guests}
    all_families = {g["familyGroupId"] for g in guests}
    active = [g for g in guests if g["status"] == "active"]
    active_ids = {g["id"] for g in active}
    members_of_family: dict[str, list[str]] = {}
    for guest in active:
        members_of_family.setdefault(guest["familyGroupId"], []).append(guest["id"])

    # Guest-level hard rule: mustNotSitWithGuestIds (symmetric).
    pairs: set[tuple[str, str]] = set()
    for guest in active:
        for other in guest.get("mustNotSitWithGuestIds", []):
            if other in active_ids and other != guest["id"]:
                _add_apart(out.apart, guest["id"], other)
                pairs.add(tuple(sorted((guest["id"], other))))
    out.must_not_sit_pairs = sorted(pairs)

    for constraint in sorted(constraints, key=lambda c: (_PRIORITY_RANK[c["priority"]], c["id"])):
        if constraint["status"] != "active":
            out.inactive_count += 1
            continue
        if constraint["type"] not in SUPPORTED_TYPES:
            out.not_applied.append((constraint, "type"))
            continue
        if constraint["subjectType"] == "relationship_group":
            out.not_applied.append((constraint, "subject"))
            continue

        groups: list[tuple[str, ...]] = []
        unknown = 0
        for subject_id in constraint["subjectIds"]:
            if constraint["subjectType"] == "guest":
                if subject_id not in all_ids:
                    unknown += 1
                elif subject_id in active_ids:
                    groups.append((subject_id,))
            else:  # family_group
                if subject_id not in all_families:
                    unknown += 1
                elif subject_id in members_of_family:
                    groups.append(tuple(sorted(members_of_family[subject_id])))

        resolved = Resolved(
            id=constraint["id"],
            type=constraint["type"],
            priority=constraint["priority"],
            description=constraint["description"],
            groups=tuple(groups),
            unknown_subjects=unknown,
            target_object_id=constraint.get("targetObjectId"),
            parameters=dict(constraint.get("parameters") or {}),
        )
        out.applied.append(resolved)

        if resolved.hard and resolved.type == "keep_apart":
            for i, first in enumerate(resolved.groups):
                for second in resolved.groups[i + 1 :]:
                    for a in first:
                        for b in second:
                            _add_apart(out.apart, a, b)
        if resolved.hard and resolved.type == "keep_together" and len(resolved.members) > 1:
            out.keep_together_hard.append(resolved)

    return out
