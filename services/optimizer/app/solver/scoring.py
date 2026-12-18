"""One scorer for the placement step: spatial rules + soft preferences + objectiveWeights.

``objectiveWeights`` is a free-form map in the shared schema (``Record<string, number>``, each >= 0). We define five
multipliers (ASSUMPTION; confirm with Mann), all defaulting to 1:

* ``spatial``   near_entrance / near_stage / accessible_route / avoid_activity_area
* ``proximity`` family_proximity
* ``grouping``  soft keep_together / keep_apart and preferredCompanionIds
* ``dietary``   dietary_grouping
* ``age``       age_preference

``0`` switches that kind of scoring off (violations are still reported); larger values make it win more often against
the others. Other keys are ignored and listed in the explanations. ``mode`` is only a label and changes nothing.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from app.solver.prefs import SoftPrefs
from app.solver.spatial import SpatialModel

KNOWN_WEIGHTS = ("spatial", "proximity", "grouping", "dietary", "age")


@dataclass(frozen=True)
class Weights:
    values: dict[str, float]
    unknown: tuple[str, ...]


def parse_weights(raw: dict[str, Any] | None) -> Weights:
    raw = raw or {}
    values = {key: float(raw[key]) for key in KNOWN_WEIGHTS if key in raw}
    return Weights(values=values, unknown=tuple(sorted(k for k in raw if k not in KNOWN_WEIGHTS)))


class Scorer:
    def __init__(self, spatial: SpatialModel, prefs: SoftPrefs) -> None:
        self.spatial = spatial
        self.prefs = prefs

    @property
    def unusable(self) -> set[str]:
        return self.spatial.unusable

    def table_distance(self, first: str, second: str) -> float:
        return self.spatial.table_distance(first, second)

    def priority_of(self, guest_id: str) -> int:
        return max(self.spatial.priority_of(guest_id), self.prefs.priority_of(guest_id))

    def order_key(self, guest_ids) -> tuple:
        return self.prefs.group_key(guest_ids)

    def reserve(self, guest_ids, seat_of: dict[str, str]) -> tuple[int, float]:
        return self.prefs.reserve(guest_ids, seat_of)

    def holds(self, seat_of: dict[str, str]):
        return self.prefs.holds(seat_of)

    def cost(self, guest_ids, table_id: str, seat_of: dict[str, str]) -> float:
        return round(self.spatial.cost(guest_ids, table_id, seat_of) + self.prefs.cost(guest_ids, table_id, seat_of), 6)
