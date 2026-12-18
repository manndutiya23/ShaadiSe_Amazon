"""Spatial scoring from the canonical venue geometry.

Table placement and guest assignment are separate decisions: this module never moves a table. It only
(a) measures distances between tables and venue objects, (b) scores a candidate table for a set of guests and
(c) reports which spatial constraints the finished proposal meets.

Supported constraint types and what they mean (ASSUMPTIONS; the shared contract leaves ``parameters`` and the
meaning of "near" open, so confirm with Mann):

* ``near_entrance``       subjects sit close to the target object, or to the nearest ``entrance``.
* ``near_stage``          close to the target, or to the nearest ``stage`` / ``mandap``.
* ``accessible_route``    close to the target, or to the nearest ``entrance`` / ``exit`` / ``walkway``.
* ``avoid_activity_area`` far from the target, or from every ``dance_floor``.
* ``family_proximity``    the subject groups (each subject id is one group) sit at tables near each other.

Distances are metres from a table's centre to the nearest point of a target rectangle. "Near" means within
``parameters.maxDistanceMeters`` (default: 25 % of the longer venue side); "far" means at least
``parameters.minDistanceMeters`` (same default). Priority sets the weight when choosing a table
(must 10, prefer 3, low 1). ``must`` is not a hard filter: the closest table wins and an unmet ``must`` is reported
as an error, so a proposal is always produced (same rule as hard keep_together).

Tables that overlap a safety/clearance object (``no_placement_zone``, ``walkway``, ``pillar``, ``entrance``,
``exit``) are *obstructed*: nobody new is seated there. This checks only those encoded rules; it is not a fire-code,
accessibility-code or venue-safety check.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Any

from app.constraints.resolve import Resolved
from app.solver.geometry import Rect, point_to_rect_distance, rect_of, table_overlaps

NEAR_FRACTION = 0.25
WEIGHT = {"must": 10.0, "prefer": 3.0, "low": 1.0}
PRIORITY_RANK = {"must": 3, "prefer": 2, "low": 1}

DEFAULT_TARGET_TYPES = {
    "near_entrance": ("entrance",),
    "near_stage": ("stage", "mandap"),
    "accessible_route": ("entrance", "exit", "walkway"),
    "avoid_activity_area": ("dance_floor",),
}
TARGET_LABEL = {
    "near_entrance": "entrance",
    "near_stage": "stage",
    "accessible_route": "accessible route",
    "avoid_activity_area": "activity area",
}
BLOCKING_TYPES = frozenset({"no_placement_zone", "walkway", "pillar", "entrance", "exit"})


@dataclass(frozen=True)
class Rule:
    item: Resolved
    kind: str  # "near" | "avoid" | "proximity"
    weight: float
    radius: float
    targets: tuple[Rect, ...]
    groups: tuple[tuple[str, ...], ...]


@dataclass
class SpatialModel:
    venue: dict[str, Any]
    items: list[Resolved]
    rules: list[Rule] = field(default_factory=list)
    skipped: list[tuple[Resolved, str]] = field(default_factory=list)  # (item, "unknown_target" | "missing_target")
    centres: dict[str, tuple[float, float]] = field(default_factory=dict)
    obstructed: dict[str, list[str]] = field(default_factory=dict)  # table id -> blocking object ids
    diagonal: float = 1.0
    default_radius: float = 1.0
    spatial_weight: float = 1.0  # objectiveWeights.spatial (near/avoid rules)
    proximity_weight: float = 1.0  # objectiveWeights.proximity (family_proximity rules)

    def __post_init__(self) -> None:
        width, height = self.venue["dimensions"]["width"], self.venue["dimensions"]["height"]
        self.diagonal = math.hypot(width, height)
        self.default_radius = NEAR_FRACTION * max(width, height)
        tables = self.venue["tables"]
        self.centres = {t["id"]: (t["position"]["x"], t["position"]["y"]) for t in tables}
        objects = {o["id"]: o for o in self.venue["objects"]}

        for table in tables:
            hits = sorted(o["id"] for o in self.venue["objects"] if o["type"] in BLOCKING_TYPES and table_overlaps(table, o))
            if hits:
                self.obstructed[table["id"]] = hits

        self._guest_rules: dict[str, list[tuple[Rule, int]]] = {}
        self._distance_cache: dict[tuple[str, int], float] = {}
        for item in self.items:
            if not item.spatial or not item.members:
                continue
            rule = self._build_rule(item, objects)
            if rule is None:
                continue
            self.rules.append(rule)
            for index, group in enumerate(rule.groups):
                for guest_id in group:
                    self._guest_rules.setdefault(guest_id, []).append((rule, index))

    # -- construction ---------------------------------------------------------------------------------

    def _build_rule(self, item: Resolved, objects: dict[str, dict[str, Any]]) -> Rule | None:
        weight = WEIGHT[item.priority]
        if item.type == "family_proximity":
            if len(item.groups) < 2:
                return None
            return Rule(item, "proximity", weight, self._radius(item, "maxDistanceMeters"), (), item.groups)

        if item.target_object_id is not None:
            target = objects.get(item.target_object_id)
            if target is None:
                self.skipped.append((item, "unknown_target"))
                return None
            targets = (rect_of(target),)
        else:
            wanted = DEFAULT_TARGET_TYPES[item.type]
            targets = tuple(rect_of(o) for o in sorted(self.venue["objects"], key=lambda o: o["id"]) if o["type"] in wanted)
            if not targets:
                self.skipped.append((item, "missing_target"))
                return None

        if item.type == "avoid_activity_area":
            return Rule(item, "avoid", weight, self._radius(item, "minDistanceMeters"), targets, item.groups)
        return Rule(item, "near", weight, self._radius(item, "maxDistanceMeters"), targets, item.groups)

    def _radius(self, item: Resolved, key: str) -> float:
        value = item.parameters.get(key)
        if isinstance(value, (int, float)) and not isinstance(value, bool) and value > 0:
            return float(value)
        return self.default_radius

    # -- geometry helpers -------------------------------------------------------------------------------

    @property
    def unusable(self) -> set[str]:
        return set(self.obstructed)

    def table_distance(self, first: str, second: str) -> float:
        (x1, y1), (x2, y2) = self.centres[first], self.centres[second]
        return math.hypot(x1 - x2, y1 - y2)

    def distance_to_targets(self, table_id: str, rule: Rule) -> float:
        key = (table_id, id(rule))
        cached = self._distance_cache.get(key)
        if cached is None:
            x, y = self.centres[table_id]
            cached = min(point_to_rect_distance(x, y, rect) for rect in rule.targets)
            self._distance_cache[key] = cached
        return cached

    def priority_of(self, guest_id: str) -> int:
        """3 if a ``must`` spatial rule covers the guest, 2 prefer, 1 low, 0 none (used to place them first)."""
        return max((PRIORITY_RANK[rule.item.priority] for rule, _ in self._guest_rules.get(guest_id, ())), default=0)

    def cost(self, guest_ids, table_id: str, seat_of: dict[str, str]) -> float:
        """Lower is better. 0 when no spatial rule covers any of the guests."""
        total = 0.0
        for guest_id in guest_ids:
            for rule, group_index in self._guest_rules.get(guest_id, ()):
                if rule.kind == "near":
                    total += self.spatial_weight * rule.weight * self.distance_to_targets(table_id, rule) / self.diagonal
                elif rule.kind == "avoid":
                    distance = self.distance_to_targets(table_id, rule)
                    total += self.spatial_weight * rule.weight * max(0.0, 1.0 - distance / rule.radius)
                else:  # proximity: pull towards the tables of the other groups already seated
                    others = [
                        seat_of[g]
                        for index, group in enumerate(rule.groups)
                        if index != group_index
                        for g in group
                        if g in seat_of
                    ]
                    if others:
                        total += (
                            self.proximity_weight * rule.weight * min(self.table_distance(table_id, t) for t in others)
                            / self.diagonal
                        )
        return total

    # -- reporting --------------------------------------------------------------------------------------

    def soft_scores(self, seat_of: dict[str, str]) -> list[float]:
        """0..1 per non-``must`` rule that can be judged: share of seated guests (or 1/0 for proximity) that meet it."""
        scores: list[float] = []
        for rule in self.rules:
            if rule.item.hard:
                continue
            if rule.kind == "proximity":
                seated = [{seat_of[g] for g in group if g in seat_of} for group in rule.groups]
                if any(not s for s in seated):
                    continue
                worst = max(
                    min(self.table_distance(a, b) for a in first for b in second)
                    for i, first in enumerate(seated)
                    for second in seated[i + 1 :]
                )
                scores.append(1.0 if worst <= rule.radius else 0.0)
                continue
            checked = [g for group in rule.groups for g in group if g in seat_of]
            if not checked:
                continue
            good = 0
            for guest_id in checked:
                distance = self.distance_to_targets(seat_of[guest_id], rule)
                good += distance <= rule.radius if rule.kind == "near" else distance >= rule.radius
            scores.append(good / len(checked))
        return scores

    def evaluate(self, seat_of: dict[str, str], table_order: dict[str, int]) -> list[dict[str, Any]]:
        violations: list[dict[str, Any]] = []
        for rule in self.rules:
            item = rule.item
            label = f"Constraint '{item.description}'"
            code = "CONSTRAINT_VIOLATED" if item.hard else "CONSTRAINT_NOT_MET"
            severity = "error" if item.hard else "compromise"

            if rule.kind == "proximity":
                seated = [{seat_of[g] for g in group if g in seat_of} for group in rule.groups]
                if any(not s for s in seated):
                    continue  # a group is unseated: reported as a capacity problem instead
                worst = 0.0
                for i, first in enumerate(seated):
                    for second in seated[i + 1 :]:
                        worst = max(worst, min(self.table_distance(a, b) for a in first for b in second))
                if worst > rule.radius:
                    tables = sorted(set().union(*seated), key=lambda t: table_order[t])
                    violations.append(
                        {
                            "constraintId": item.id,
                            "severity": severity,
                            "code": code,
                            "message": f"{label} ({item.priority}) is not met: the closest tables of two groups are "
                            f"{worst:.1f} m apart (limit {rule.radius:.1f} m).",
                            "affectedGuestIds": sorted(g for group in rule.groups for g in group if g in seat_of),
                            "affectedTableIds": tables,
                        }
                    )
                continue

            far, wrong = [], []
            for group in rule.groups:
                for guest_id in group:
                    if guest_id not in seat_of:
                        continue
                    distance = self.distance_to_targets(seat_of[guest_id], rule)
                    bad = distance > rule.radius if rule.kind == "near" else distance < rule.radius
                    if bad:
                        wrong.append(guest_id)
                    far.append(guest_id)
            if wrong:
                what = TARGET_LABEL[item.type]
                relation = f"sit more than {rule.radius:.1f} m from the {what}" if rule.kind == "near" else (
                    f"sit closer than {rule.radius:.1f} m to the {what}"
                )
                violations.append(
                    {
                        "constraintId": item.id,
                        "severity": severity,
                        "code": code,
                        "message": f"{label} ({item.priority}) is not met for {len(wrong)} of {len(far)} guest(s): "
                        f"they {relation}.",
                        "affectedGuestIds": sorted(wrong),
                        "affectedTableIds": sorted({seat_of[g] for g in wrong}, key=lambda t: table_order[t]),
                    }
                )
        return violations
