"""Plain 2D geometry on the canonical venue model.

Frozen convention (docs/DECISIONS.md): metres, origin top-left, +X right, +Y down, ``rotationDegrees`` clockwise
from +X. ASSUMPTION (confirm with Laksh): ``position`` is the CENTRE of a table or venue object and rotation turns
the shape around that centre. The shared venue fixture supports this: its stage is at x=15 in a 30 m wide venue
and chair offsets are relative to the table's centre.

Pure functions, no I/O. Touching edges do not count as overlap.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any

_EPS = 1e-9


@dataclass(frozen=True)
class Rect:
    cx: float
    cy: float
    w: float
    h: float
    rotation_degrees: float = 0.0

    def corners(self) -> list[tuple[float, float]]:
        angle = math.radians(self.rotation_degrees)
        cos, sin = math.cos(angle), math.sin(angle)
        out = []
        for u, v in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
            x, y = u * self.w / 2, v * self.h / 2
            out.append((self.cx + x * cos - y * sin, self.cy + x * sin + y * cos))
        return out

    def axes(self) -> list[tuple[float, float]]:
        angle = math.radians(self.rotation_degrees)
        return [(math.cos(angle), math.sin(angle)), (-math.sin(angle), math.cos(angle))]


def rect_of(item: dict[str, Any]) -> Rect:
    """Rect for a venue object or table (both use position / dimensions / rotationDegrees)."""
    return Rect(
        item["position"]["x"],
        item["position"]["y"],
        item["dimensions"]["width"],
        item["dimensions"]["height"],
        item["rotationDegrees"],
    )


def point_to_rect_distance(x: float, y: float, rect: Rect) -> float:
    """Distance from a point to the nearest point of the rectangle (0 if inside)."""
    angle = math.radians(rect.rotation_degrees)
    dx, dy = x - rect.cx, y - rect.cy
    local_x = dx * math.cos(angle) + dy * math.sin(angle)
    local_y = -dx * math.sin(angle) + dy * math.cos(angle)
    return math.hypot(max(abs(local_x) - rect.w / 2, 0.0), max(abs(local_y) - rect.h / 2, 0.0))


def rects_overlap(a: Rect, b: Rect) -> bool:
    """Separating-axis test for two rotated rectangles (strict overlap)."""
    for ax, ay in a.axes() + b.axes():
        a_proj = [x * ax + y * ay for x, y in a.corners()]
        b_proj = [x * ax + y * ay for x, y in b.corners()]
        if max(a_proj) <= min(b_proj) + _EPS or max(b_proj) <= min(a_proj) + _EPS:
            return False
    return True


def circle_overlaps_rect(cx: float, cy: float, radius: float, rect: Rect) -> bool:
    return point_to_rect_distance(cx, cy, rect) < radius - _EPS


def table_overlaps(table: dict[str, Any], obj: dict[str, Any]) -> bool:
    """Does the table's footprint overlap a venue object? Round tables are circles (larger side = diameter)."""
    target = rect_of(obj)
    footprint = rect_of(table)
    if table["shape"] == "round":
        return circle_overlaps_rect(footprint.cx, footprint.cy, max(footprint.w, footprint.h) / 2, target)
    return rects_overlap(footprint, target)
