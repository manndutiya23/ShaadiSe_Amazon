"""Non-spatial soft preferences: pull guests together or push them apart when tables are chosen.

Rules handled here (all are *preferences*; nothing is ever refused because of them):

* soft ``keep_together`` / ``keep_apart`` constraints (priority ``prefer`` or ``low``),
* guests' ``preferredCompanionIds`` (a wish, treated as mutual: either side's wish pulls both),
* ``dietary_grouping`` and ``age_preference`` constraints.

ASSUMPTIONS for the two attribute constraints (the shared contract does not define them; confirm with Mann):
the subjects (guest or family ids, resolved by Node, for example "all Jain guests") are split by
``dietaryPreference`` / ``ageGroup``. ``parameters.mode`` is ``"together"`` (default: guests with the same value
prefer to share tables) or ``"separate"`` (guests with different values prefer different tables). With priority
``must`` an unmet attribute constraint is reported as an error (it cannot be a hard filter), like other ``must`` rules.

How it is used: while placing a family, ``cost()`` adds a number per guest in [0, weight]: the share of already seated
partners who are NOT at the candidate table (together/wish), or the share of already seated opponents who ARE at it
(apart). Lower cost wins, ahead of the packing rules. ``scores()`` measures how well a finished plan meets each rule.
"""

from __future__ import annotations

from collections import Counter
from dataclasses import dataclass, field
from typing import Any

from app.constraints.resolve import Resolved

PRIORITY_RANK = {"must": 3, "prefer": 2, "low": 1}
WEIGHT = {"must": 10.0, "prefer": 3.0, "low": 1.0}
COMPANION_WEIGHT = 2.0

CATEGORY = {
    "keep_together": "keepTogether",
    "keep_apart": "keepApart",
    "dietary_grouping": "dietaryGrouping",
    "age_preference": "agePreference",
}
ATTRIBUTE = {"dietary_grouping": "dietaryPreference", "age_preference": "ageGroup"}
WEIGHT_KEY = {  # which objectiveWeights multiplier scales each category
    "keepTogether": "grouping",
    "keepApart": "grouping",
    "preferredCompanions": "grouping",
    "dietaryGrouping": "dietary",
    "agePreference": "age",
}


@dataclass(frozen=True)
class SoftRule:
    kind: str  # "together" | "apart" | "wish"
    category: str  # key in softPreferenceSatisfaction
    weight: float
    groups: tuple[tuple[str, ...], ...]  # together: (members,) ; apart: one tuple per side ; wish: ((guest,), neighbours)
    item: Resolved | None = None
    attribute: str | None = None  # guest field the groups were split by (dietary / age rules)


@dataclass
class SoftPrefs:
    guests: list[dict[str, Any]]  # active guests
    items: list[Resolved]  # applied, non-spatial constraints
    multipliers: dict[str, float] = field(default_factory=dict)
    max_capacity: int = 1  # largest table: a grouping can never be tighter than one full table
    rules: list[SoftRule] = field(default_factory=list)

    def __post_init__(self) -> None:
        by_id = {g["id"]: g for g in self.guests}
        self._by_id = by_id
        active = set(by_id)
        self._by_guest: dict[str, list[tuple[SoftRule, int]]] = {}

        def mult(category: str) -> float:
            return self.multipliers.get(WEIGHT_KEY[category], 1.0)

        def add(rule: SoftRule) -> None:
            self.rules.append(rule)
            for index, group in enumerate(rule.groups):
                if rule.kind == "wish" and index == 1:
                    continue  # neighbours do not get this rule; their own rule lists the same wish
                for guest_id in group:
                    self._by_guest.setdefault(guest_id, []).append((rule, index))

        for item in self.items:
            category = CATEGORY.get(item.type)
            if category is None or not item.members:
                continue
            weight = WEIGHT[item.priority] * mult(category)
            if item.type == "keep_together":
                if not item.hard and len(item.members) > 1:
                    add(SoftRule("together", category, weight, (item.members,), item))
            elif item.type == "keep_apart":
                if not item.hard and len(item.groups) > 1:
                    add(SoftRule("apart", category, weight, item.groups, item))
            else:  # dietary_grouping / age_preference
                attribute = ATTRIBUTE[item.type]
                parts: dict[str, list[str]] = {}
                for guest_id in item.members:
                    parts.setdefault(by_id[guest_id][attribute], []).append(guest_id)
                subgroups = tuple(tuple(sorted(parts[value])) for value in sorted(parts))
                if item.parameters.get("mode") == "separate":
                    if len(subgroups) > 1:
                        add(SoftRule("apart", category, weight, subgroups, item, attribute))
                else:
                    for subgroup in subgroups:
                        if len(subgroup) > 1:
                            add(SoftRule("together", category, weight, (subgroup,), item, attribute))

        wishes: dict[str, set[str]] = {}
        for guest in self.guests:
            for other in guest.get("preferredCompanionIds", []):
                if other in active and other != guest["id"]:
                    wishes.setdefault(guest["id"], set()).add(other)
                    wishes.setdefault(other, set()).add(guest["id"])
        for guest_id in sorted(wishes):
            add(
                SoftRule(
                    "wish",
                    "preferredCompanions",
                    COMPANION_WEIGHT * mult("preferredCompanions"),
                    ((guest_id,), tuple(sorted(wishes[guest_id]))),
                )
            )

    # -- scoring while placing ------------------------------------------------------------------------

    def priority_of(self, guest_id: str) -> int:
        return max((PRIORITY_RANK[r.item.priority] if r.item else 1 for r, _ in self._by_guest.get(guest_id, ())), default=0)

    def group_key(self, guest_ids) -> tuple:
        """Sort key so families with the same dietary/age value are placed one after another (greedy grouping)."""
        keys = []
        for g in guest_ids:
            for rule, _ in self._by_guest.get(g, ()):
                if rule.attribute is not None:
                    keys.append((rule.category, self._by_id[g][rule.attribute]))
                elif rule.kind == "wish":  # families linked by a wish share the smallest id and sort together
                    keys.append((rule.category, min((g, *rule.groups[1]))))
                elif rule.kind == "together":  # members of one soft keep_together are placed one after another
                    keys.append((rule.category, min(rule.groups[0])))
        return min(keys) if keys else ()

    def holds(self, seat_of: dict[str, str]) -> dict[str, list[tuple[frozenset[str], int, float]]]:
        """Seats other families should leave free: {table: [(guests who would use them, seat count, rule weight)]}.

        A soft keep_together or companion wish that is half seated holds the seats of its unseated members at the
        table where the others sit, so a greedy packer does not fill that table with strangers first.
        """
        out: dict[str, list[tuple[frozenset[str], int, float]]] = {}
        for rule in self.rules:
            if rule.kind == "apart" or rule.weight <= 0 or rule.attribute is not None:
                continue
            if rule.kind == "together":
                pool = rule.groups[0]
                seated = Counter(seat_of[m] for m in pool if m in seat_of)
                anchor = min(seated, key=lambda t: (-seated[t], t)) if seated else None
                unseated = frozenset(m for m in pool if m not in seat_of)
            else:
                (guest_id,), neighbours = rule.groups
                anchor = seat_of.get(guest_id)
                unseated = frozenset(m for m in neighbours if m not in seat_of)
            if anchor is not None and unseated:
                out.setdefault(anchor, []).append((unseated, len(unseated), rule.weight))
        return out

    def reserve(self, guest_ids, seat_of: dict[str, str]) -> tuple[int, float]:
        """(seats, weight) still to be kept free next to these guests: unseated partners of rules nobody has started.

        Without this a greedy placement fills the first family's table to the brim and the partner can never join.
        """
        own = set(guest_ids)
        wanted: set[str] = set()
        weights: list[float] = []
        for guest_id in own:
            for rule, _ in self._by_guest.get(guest_id, ()):
                if rule.kind == "apart" or rule.weight <= 0:
                    continue
                pool = rule.groups[0] if rule.kind == "together" else rule.groups[1]
                if any(m in seat_of for m in pool if m not in own):
                    continue  # someone is already seated: cost() pulls towards that table instead
                wanted.update(m for m in pool if m not in own and m not in seat_of)
                weights.append(rule.weight)
        count = min(len(wanted), max(0, self.max_capacity - len(own)))
        return count, (sum(weights) / len(weights) if weights else 0.0)

    def cost(self, guest_ids, table_id: str, seat_of: dict[str, str]) -> float:
        total = 0.0
        for guest_id in guest_ids:
            for rule, index in self._by_guest.get(guest_id, ()):
                if rule.kind == "apart":
                    others = [seat_of[m] for i, grp in enumerate(rule.groups) if i != index for m in grp if m in seat_of]
                    if others:
                        total += rule.weight * sum(1 for t in others if t == table_id) / len(others)
                else:
                    pool = rule.groups[0] if rule.kind == "together" else rule.groups[1]
                    others = [seat_of[m] for m in pool if m != guest_id and m in seat_of]
                    if others:
                        total += rule.weight * sum(1 for t in others if t != table_id) / len(others)
        return total

    # -- measuring a finished plan ------------------------------------------------------------------------

    def score(self, rule: SoftRule, seat_of: dict[str, str]) -> float | None:
        """0..1, or None when the rule cannot be judged yet (nobody relevant is seated)."""
        if rule.kind == "together":
            members = rule.groups[0]
            seated = Counter(seat_of[m] for m in members if m in seat_of)
            if not seated:
                return None
            if rule.attribute is None:  # keep_together: everybody at one table
                return max(seated.values()) / len(members)
            # dietary / age grouping: how well packed is the group compared with the best packing the tables allow?
            size, cap = len(members), self.max_capacity
            share = min(size, cap)
            best_counts = [cap] * (size // cap) + ([size % cap] if size % cap else [])
            actual = sum(c * c for c in seated.values()) / share / size
            best = sum(c * c for c in best_counts) / share / size
            return min(1.0, actual / best)
        if rule.kind == "wish":
            (guest_id,), neighbours = rule.groups
            if guest_id not in seat_of:
                return None
            return sum(1 for n in neighbours if seat_of.get(n) == seat_of[guest_id]) / len(neighbours)
        # apart: share of seated guests who have nobody from another side at their table
        sides = {m: i for i, grp in enumerate(rule.groups) for m in grp}
        at_table: dict[str, set[int]] = {}
        for member, side in sides.items():
            if member in seat_of:
                at_table.setdefault(seat_of[member], set()).add(side)
        seated = [m for m in sides if m in seat_of]
        if not seated:
            return None
        return sum(1 for m in seated if at_table[seat_of[m]] == {sides[m]}) / len(seated)

    def category_scores(self, seat_of: dict[str, str]) -> dict[str, float]:
        """Mean score per category, only for categories that have at least one judged rule."""
        buckets: dict[str, list[float]] = {}
        for rule in self.rules:
            if rule.item is not None and rule.item.hard:
                continue  # hard constraints are reported through violations, not the soft metric
            value = self.score(rule, seat_of)
            if value is not None:
                buckets.setdefault(rule.category, []).append(value)
        return {category: round(sum(v) / len(v), 4) for category, v in sorted(buckets.items())}

    def evaluate_must(self, seat_of: dict[str, str], table_order: dict[str, int]) -> list[dict[str, Any]]:
        """A ``must`` dietary/age constraint that is not fully met is an error."""
        by_item: dict[str, list[SoftRule]] = {}
        for rule in self.rules:
            if rule.item is not None and rule.item.hard:
                by_item.setdefault(rule.item.id, []).append(rule)
        violations = []
        for rules in by_item.values():
            item = rules[0].item
            scores = [s for s in (self.score(r, seat_of) for r in rules) if s is not None]
            if scores and min(scores) < 1:
                guests = sorted({m for r in rules for g in r.groups for m in g if m in seat_of})
                violations.append(
                    {
                        "constraintId": item.id,
                        "severity": "error",
                        "code": "CONSTRAINT_VIOLATED",
                        "message": f"Constraint '{item.description}' (must) is not fully met: "
                        f"{round(100 * sum(scores) / len(scores))} % satisfied.",
                        "affectedGuestIds": guests,
                        "affectedTableIds": sorted({seat_of[g] for g in guests}, key=lambda t: table_order[t]),
                    }
                )
        return violations
