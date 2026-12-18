"""Seeded generator for a synthetic wedding: a 400-500 guest OptimizationRequest on a 55 x 34 m venue.

Synthetic only: invented families (no names), no real people. Same ``seed`` and sizes give the same request, byte for
byte. Used by the scale test and by ``tools/benchmark.py``; it never touches ``data/demo/`` (shared, Mann's call).

Run ``python tools/synthetic.py out.json [seed] [guests]`` to write a request to a file.
"""

from __future__ import annotations

import json
import math
import random
import sys
import uuid

TS = "2026-12-17T10:00:00Z"
EVENT = str(uuid.UUID(int=(2 << 100) + 1))
VENUE = str(uuid.UUID(int=(3 << 100) + 1))
FAMILY_SIZES = [(1, 10), (2, 20), (3, 20), (4, 25), (5, 12), (6, 8), (8, 5)]
DIETS = [("vegetarian", 45), ("non_vegetarian", 35), ("jain", 12), ("vegan", 8)]


def _id(prefix: int, n: int) -> str:
    return str(uuid.UUID(int=(prefix << 100) + n))


def _weighted(rng: random.Random, options: list[tuple]) -> object:
    total = sum(weight for _, weight in options)
    pick = rng.uniform(0, total)
    for value, weight in options:
        pick -= weight
        if pick <= 0:
            return value
    return options[-1][0]


def make_request(seed: int = 7, guests_target: int = 450, capacity: int = 10) -> dict:
    rng = random.Random(seed)

    # --- guests -------------------------------------------------------------------------------------------
    guests: list[dict] = []
    families: list[list[dict]] = []
    n = 0
    while len(guests) < guests_target:
        size = min(_weighted(rng, FAMILY_SIZES), guests_target - len(guests))
        fam_id = f"family-{len(families):03d}"
        diet = _weighted(rng, DIETS)
        members = []
        for index in range(size):
            n += 1
            if size == 1:
                age = "adult"
            elif index < 2:
                age = "adult"
            elif size >= 5 and index == size - 1:
                age = "elderly"
            else:
                age = "child"
            g = {
                "id": _id(1, n),
                "familyGroupId": fam_id,
                "ageGroup": age,
                "dietaryPreference": diet if rng.random() < 0.85 else _weighted(rng, DIETS),
                "relationshipToCouple": rng.choice(["Bride's relative", "Groom's relative", "Friend", "Colleague"]),
                "relationshipToGuests": [],
                "status": "active",
            }
            members.append(g)
        if len(members) >= 2:
            a, b = members[0], members[1]
            a["relationshipToGuests"].append({"guestId": b["id"], "relationship": "spouse"})
            for kid in members[2:]:
                if kid["ageGroup"] == "child":
                    kid["guardianGuestId"] = a["id"]
        families.append(members)
        guests.extend(members)

    for g in guests:
        if g["ageGroup"] == "elderly" and rng.random() < 0.4:
            g["accessibility"] = {"wheelchairAccess": True, "mobilityAssistance": True}
    for family in rng.sample(families, 3):
        family[0]["isVip"] = True
    adults = [g for g in guests if g["ageGroup"] == "adult"]
    for g in rng.sample(adults, len(adults) // 7):
        other = rng.choice(adults)
        if other["familyGroupId"] != g["familyGroupId"]:
            g.setdefault("preferredCompanionIds", []).append(other["id"])
    for _ in range(6):
        a, b = rng.sample(adults, 2)
        if a["familyGroupId"] != b["familyGroupId"]:
            a.setdefault("mustNotSitWithGuestIds", []).append(b["id"])
    for g in rng.sample(guests, max(1, len(guests) // 50)):
        g["status"] = "cancelled"

    # --- venue --------------------------------------------------------------------------------------------
    objects = [
        {"id": _id(4, 1), "type": "stage", "position": {"x": 27.5, "y": 3}, "dimensions": {"width": 14, "height": 4}},
        {"id": _id(4, 2), "type": "entrance", "position": {"x": 27.5, "y": 33.5}, "dimensions": {"width": 6, "height": 1}},
        {"id": _id(4, 3), "type": "dance_floor", "position": {"x": 10, "y": 4}, "dimensions": {"width": 12, "height": 6}},
        {"id": _id(4, 4), "type": "walkway", "position": {"x": 27.5, "y": 19}, "dimensions": {"width": 2, "height": 26}},
        {"id": _id(4, 5), "type": "exit", "position": {"x": 1, "y": 19}, "dimensions": {"width": 1, "height": 4}},
        {"id": _id(4, 6), "type": "exit", "position": {"x": 53.5, "y": 19}, "dimensions": {"width": 1, "height": 4}},
    ]
    for obj in objects:
        obj["rotationDegrees"] = 0
        obj["label"] = obj["type"].replace("_", " ").title()

    needed = math.ceil(guests_target * 1.1 / capacity)
    tables = []
    for row in range(5):
        for col in range(11):
            x, y = 5 + 4.5 * col, 10 + 4.5 * row
            if abs(x - 27.5) < 2.6:
                continue  # leave the central walkway free
            number = len(tables) + 1
            tables.append(
                {
                    "id": _id(5, number),
                    "label": f"Table {number}",
                    "shape": "round",
                    "capacity": capacity,
                    "position": {"x": x, "y": y},
                    "dimensions": {"width": 2.4, "height": 2.4},
                    "rotationDegrees": 0,
                    "locked": False,
                    "chairs": [],
                }
            )
    tables = tables[: max(needed, 1)]
    for index, t in enumerate(tables, start=1):
        t["label"] = f"Table {index}"

    # --- constraints --------------------------------------------------------------------------------------
    def c(number, type_, subject_type, ids, priority, description, **extra):
        item = {
            "id": _id(7, number), "eventId": EVENT, "type": type_, "subjectType": subject_type, "subjectIds": ids,
            "priority": priority, "source": "preset" if number % 2 else "manual", "status": "active",
            "description": description, "createdAt": TS, "updatedAt": TS,
        }
        item.update(extra)
        return item

    active = [g for g in guests if g["status"] == "active"]
    fam_ids = [f[0]["familyGroupId"] for f in families]
    size_of = {f[0]["familyGroupId"]: len(f) for f in families}

    def fitting_pair(skip: set[str]) -> tuple[str, str]:
        """Two families that can share one table (a must keep_together must be satisfiable)."""
        small = [f for f in fam_ids if f not in skip and size_of[f] <= capacity // 2]
        return small[0], small[1]

    together_pair = fitting_pair(set())
    cousin_pair = fitting_pair(set(together_pair))
    elderly = [g["id"] for g in active if g["ageGroup"] == "elderly"]
    children = sorted({g["familyGroupId"] for g in active if g["ageGroup"] == "child"})[:12]
    wheelchair = [g["id"] for g in active if g.get("accessibility", {}).get("wheelchairAccess")]
    vips = [g["id"] for g in active if g.get("isVip")]
    jain = [g["id"] for g in active if g["dietaryPreference"] == "jain"]
    constraints = [
        c(1, "keep_together", "family_group", list(together_pair), "must", "Seat the two grandparents' families together."),
        c(2, "keep_apart", "family_group", [fam_ids[2], fam_ids[3]], "must", "Keep two families that are not on good terms apart."),
        c(3, "near_entrance", "guest", elderly, "prefer", "Elderly guests close to the entrance.", targetObjectId=_id(4, 2)),
        c(4, "near_stage", "guest", vips, "prefer", "VIP guests close to the stage."),
        c(5, "avoid_activity_area", "family_group", children, "prefer", "Families with children away from the dance floor."),
        c(6, "family_proximity", "family_group", [fam_ids[4], fam_ids[5]], "prefer", "Two related families at nearby tables."),
        c(7, "dietary_grouping", "guest", jain, "prefer", "Jain guests together."),
        c(8, "keep_together", "family_group", list(cousin_pair), "prefer", "Cousins' families together if possible."),
    ]
    if wheelchair:
        constraints.append(c(9, "accessible_route", "guest", wheelchair, "must", "Wheelchair users near an accessible route.",
                             parameters={"maxDistanceMeters": 14}))

    return {
        "schemaVersion": "1.0",
        "optimizationRunId": _id(8, seed),
        "eventId": EVENT,
        "venueId": VENUE,
        "venueGeometryVersion": 1,
        "guestSnapshotVersion": f"synthetic-{seed}",
        "constraintSnapshotVersion": f"synthetic-{seed}",
        "guests": guests,
        "venue": {
            "id": VENUE, "eventId": EVENT, "name": "Synthetic Grand Hall", "venueType": "indoor",
            "dimensions": {"width": 55, "height": 34, "unit": "meters"}, "geometryVersion": 1,
            "objects": objects, "tables": tables, "createdAt": TS, "updatedAt": TS,
        },
        "constraints": constraints,
        "existingAssignments": [],
        "mode": "mixed",
    }


if __name__ == "__main__":
    out = sys.argv[1] if len(sys.argv) > 1 else "synthetic-request.json"
    seed = int(sys.argv[2]) if len(sys.argv) > 2 else 7
    count = int(sys.argv[3]) if len(sys.argv) > 3 else 450
    with open(out, "w", encoding="utf-8", newline="\n") as handle:
        json.dump(make_request(seed, count), handle)
    print(f"wrote {out}")
