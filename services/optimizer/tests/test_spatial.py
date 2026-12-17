"""Step 6: venue geometry changes the proposal (entrance, stage, activity areas, proximity, blocked areas)."""

import copy
import random
import uuid

from app.core.contracts import validate_request
from tests.test_constraints import constraint, cid, with_constraints
from tests.test_families import _generated_request, build, check_invariants, codes, gid, guest, run, seats, table, tid
from tests.test_locks import assignment, with_existing

# Venue 30 x 20 m. Default "near" radius = 25 % of 30 m = 7.5 m.
ROW_X = {1: 4, 2: 10, 3: 16, 4: 22}  # four tables in a row at y = 10


def oid(n):
    return str(uuid.UUID(int=(4 << 100) + n))


def obj(n, type_, x, y, w, h, rot=0):
    return {
        "id": oid(n),
        "type": type_,
        "position": {"x": x, "y": y},
        "dimensions": {"width": w, "height": h},
        "rotationDegrees": rot,
        "label": f"{type_} {n}",
    }


def table_at(n, capacity, x, y, *, shape="round", w=2.4, h=2.4, label=None):
    t = table(n, capacity)
    t.update(shape=shape, position={"x": x, "y": y}, dimensions={"width": w, "height": h})
    if label:
        t["label"] = label
    return t


def row_tables(capacity=4):
    return [table_at(n, capacity, x, 10) for n, x in ROW_X.items()]


def venue(base, guests, tables, objects):
    request = build(base, guests, tables)
    request["venue"]["objects"] = objects
    validate_request(request)
    return request


def spatial(n, type_, subject_type, subject_ids, *, priority="prefer", target=None, params=None):
    c = constraint(n, type_, subject_type, subject_ids, priority=priority)
    if target:
        c["targetObjectId"] = target
    if params:
        c["parameters"] = params
    return c


def family(name, ids):
    return [guest(n, name) for n in ids]


ENTRANCE_RIGHT = obj(1, "entrance", 28, 10, 1, 4)  # distance from T4 = 5.5 m
ENTRANCE_LEFT = obj(1, "entrance", 2, 10, 1, 4)  # distance from T1 = 1.5 m


# --- near_entrance / near_stage / accessible_route -------------------------------------------------


def test_moving_the_entrance_moves_the_guests_who_want_to_be_near_it(valid_request):
    guests = family("A", [1, 2, 3]) + family("B", [4])
    rule = spatial(1, "near_entrance", "family_group", ["A"])

    left = venue(valid_request, guests, row_tables(), [ENTRANCE_LEFT])
    right = venue(valid_request, guests, row_tables(), [ENTRANCE_RIGHT])
    assert seats(run(left))[gid(1)] == tid(1)  # without a rule everything starts at the first table anyway

    at_left = run(with_constraints(left, rule))
    at_right = run(with_constraints(right, rule))

    check_invariants(left, at_left)
    assert {seats(at_left)[gid(n)] for n in (1, 2, 3)} == {tid(1)}
    assert {seats(at_right)[gid(n)] for n in (1, 2, 3)} == {tid(4)}  # the entrance moved, so did the family
    assert at_right["status"] == "completed" and at_right["violations"] == []
    assert any("Scored 1 spatial constraint" in line for line in at_right["explanations"])


def test_near_stage_uses_the_stage_or_mandap(valid_request):
    guests = family("VIP", [1, 2]) + family("B", [3])
    for g in guests[:2]:
        g["isVip"] = True
    stage = obj(2, "mandap", 20, 4, 6, 2)  # nearest table is T4 (22, 10): 5 m below the mandap's edge
    base = venue(valid_request, guests, row_tables(), [ENTRANCE_LEFT, stage])

    result = run(with_constraints(base, spatial(1, "near_stage", "guest", [gid(1), gid(2)])))

    assert {seats(result)[gid(1)], seats(result)[gid(2)]} == {tid(4)}


def test_accessible_route_uses_walkways_entrances_and_exits(valid_request):
    guests = [guest(1, "W", age="elderly"), guest(2, "B")]
    guests[0]["accessibility"] = {"wheelchairAccess": True}
    walkway = obj(3, "walkway", 28, 10, 2, 8)  # right of every table, clear of them
    base = venue(valid_request, guests, row_tables(), [walkway])

    result = run(with_constraints(base, spatial(1, "accessible_route", "guest", [gid(1)])))

    assert seats(result)[gid(1)] == tid(4)
    assert result["violations"] == []


def test_explicit_target_object_wins_over_the_default_type(valid_request):
    guests = family("A", [1, 2])
    left, right = obj(1, "entrance", 2, 10, 1, 4), obj(2, "entrance", 28, 10, 1, 4)
    base = venue(valid_request, guests, row_tables(), [left, right])

    default = run(with_constraints(base, spatial(1, "near_entrance", "family_group", ["A"])))
    targeted = run(with_constraints(base, spatial(1, "near_entrance", "family_group", ["A"], target=oid(2))))

    assert seats(default)[gid(1)] == tid(1)  # nearest of the two entrances is the left one (1.5 m)
    assert seats(targeted)[gid(1)] == tid(4)  # told to use the right one


# --- avoiding activity areas ---------------------------------------------------------------------


def test_children_are_kept_away_from_the_dance_floor(valid_request):
    guests = [guest(1, "KIDS", age="child"), guest(2, "KIDS", age="child"), guest(3, "B")]
    dance_floor = obj(4, "dance_floor", 4, 14, 6, 6)  # right next to table 1 (x = 4)
    base = venue(valid_request, guests, row_tables(), [ENTRANCE_RIGHT, dance_floor])
    assert seats(run(base))[gid(1)] == tid(1)  # baseline puts them beside the dance floor

    result = run(with_constraints(base, spatial(1, "avoid_activity_area", "family_group", ["KIDS"])))

    # Tables 3 and 4 are both beyond the 7.5 m default distance (cost 0), so the first of them wins the tie.
    assert seats(result)[gid(1)] == seats(result)[gid(2)] == tid(3)
    assert result["violations"] == []

    near_miss = run(
        with_constraints(base, spatial(1, "avoid_activity_area", "family_group", ["KIDS"], params={"minDistanceMeters": 12}))
    )
    assert seats(near_miss)[gid(1)] == tid(4)  # with a 12 m wish only table 4 is far enough
    assert near_miss["violations"] == []


# --- priorities and parameters ---------------------------------------------------------------------


def test_must_gets_the_best_table_before_prefer_even_if_the_other_family_is_bigger(valid_request):
    guests = family("X", [1, 2]) + family("Y", [3, 4, 5, 6])  # Y is bigger and would normally go first
    base = venue(valid_request, guests, [table_at(1, 4, 4, 10), table_at(2, 4, 22, 10)], [ENTRANCE_RIGHT])
    both = with_constraints(
        base,
        spatial(1, "near_entrance", "family_group", ["X"], priority="must"),
        spatial(2, "near_entrance", "family_group", ["Y"], priority="prefer"),
    )

    result = run(both)

    assert {seats(result)[gid(n)] for n in (1, 2)} == {tid(2)}  # X, the 'must', is at the table next to the entrance
    assert {seats(result)[gid(n)] for n in (3, 4, 5, 6)} == {tid(1)}


def test_unmet_must_is_an_error_and_unmet_prefer_is_a_compromise(valid_request):
    guests = family("A", [1, 2])
    base = venue(valid_request, guests, row_tables(), [ENTRANCE_RIGHT])  # nearest table is 5.5 m away
    tight = {"maxDistanceMeters": 3}

    must = run(with_constraints(base, spatial(1, "near_entrance", "family_group", ["A"], priority="must", params=tight)))
    prefer = run(with_constraints(base, spatial(1, "near_entrance", "family_group", ["A"], params=tight)))

    assert seats(must)[gid(1)] == tid(4)  # still seated at the closest table
    [error] = [v for v in must["violations"] if v["code"] == "CONSTRAINT_VIOLATED"]
    assert error["severity"] == "error" and error["constraintId"] == cid(1)
    assert "3.0 m" in error["message"] and error["affectedGuestIds"] == [gid(1), gid(2)]
    assert must["status"] == "infeasible"
    assert any("Alternatives" in line for line in must["explanations"])

    [note] = [v for v in prefer["violations"] if v["code"] == "CONSTRAINT_NOT_MET"]
    assert note["severity"] == "compromise"
    assert prefer["status"] == "completed"


def test_a_generous_distance_parameter_makes_the_constraint_met(valid_request):
    base = venue(valid_request, family("A", [1, 2]), row_tables(), [ENTRANCE_RIGHT])

    result = run(with_constraints(base, spatial(1, "near_entrance", "family_group", ["A"], params={"maxDistanceMeters": 6})))

    assert result["violations"] == []


# --- missing or unknown targets ------------------------------------------------------------------------


def test_unknown_or_missing_targets_are_reported_not_applied(valid_request):
    base = venue(valid_request, family("A", [1, 2]), row_tables(), [ENTRANCE_RIGHT])
    unknown = spatial(1, "near_entrance", "family_group", ["A"], target=oid(99))
    no_stage = spatial(2, "near_stage", "family_group", ["A"])

    result = run(with_constraints(base, unknown, no_stage))

    assert {v["code"] for v in result["violations"]} == {"CONSTRAINT_TARGET_UNKNOWN", "CONSTRAINT_TARGET_MISSING"}
    assert all(v["severity"] == "warning" for v in result["violations"])
    assert result["status"] == "completed"


# --- families near each other ------------------------------------------------------------------------


def test_family_proximity_pulls_a_family_next_to_its_partner_family(valid_request):
    guests = family("A", [1, 2, 3]) + family("B", [4, 5, 6])
    base = venue(valid_request, guests, [table_at(n, 3, x, 10) for n, x in ROW_X.items()], [ENTRANCE_RIGHT])
    baseline = run(base)
    assert seats(baseline)[gid(4)] == tid(2)  # without a rule B goes to the next table in label order

    result = run(
        with_constraints(
            base,
            spatial(1, "near_entrance", "family_group", ["A"], priority="must"),  # A takes table 4
            spatial(2, "family_proximity", "family_group", ["A", "B"]),
        )
    )

    assert {seats(result)[gid(n)] for n in (1, 2, 3)} == {tid(4)}
    assert {seats(result)[gid(n)] for n in (4, 5, 6)} == {tid(3)}  # B joined A's neighbour, not table 2
    assert result["violations"] == []


def test_far_apart_families_break_a_proximity_constraint(valid_request):
    guests = family("A", [1, 2, 3]) + family("B", [4, 5, 6])
    base = venue(valid_request, guests, [table_at(1, 3, 4, 10), table_at(2, 3, 26, 10)], [ENTRANCE_RIGHT])

    result = run(with_constraints(base, spatial(1, "family_proximity", "family_group", ["A", "B"], params={"maxDistanceMeters": 5})))

    [note] = [v for v in result["violations"] if v["code"] == "CONSTRAINT_NOT_MET"]
    assert "22.0 m apart" in note["message"]


def test_a_split_family_uses_tables_that_are_near_each_other(valid_request):
    # Label order would use "Table 2" (x = 22) next; geometry says "Table 3" (x = 10) is next to "Table 1" (x = 4).
    tables = [
        table_at(1, 3, 4, 10, label="Table 1"),
        table_at(2, 3, 22, 10, label="Table 2"),
        table_at(3, 3, 10, 10, label="Table 3"),
    ]
    base = venue(valid_request, family("F", [1, 2, 3, 4, 5, 6]), tables, [ENTRANCE_RIGHT])

    result = run(base)

    check_invariants(base, result)
    assert set(seats(result).values()) == {tid(1), tid(3)}


# --- blocked areas ---------------------------------------------------------------------------------------


def test_tables_overlapping_a_blocked_area_are_not_used(valid_request):
    zone = obj(5, "no_placement_zone", 4, 10, 4, 4)  # sits on table 1
    base = venue(valid_request, family("A", [1, 2, 3]), row_tables(), [zone])

    result = run(base)

    assert seats(result)[gid(1)] != tid(1)
    [warning] = [v for v in result["violations"] if v["code"] == "TABLE_IN_BLOCKED_AREA"]
    assert warning["severity"] == "warning" and warning["affectedTableIds"] == [tid(1)]
    assert result["status"] == "completed"
    assert any("Tables not used" in line for line in result["explanations"])


def test_only_the_encoded_blocking_types_count_and_touching_is_fine(valid_request):
    objects = [
        obj(5, "dance_floor", 4, 10, 4, 4),  # not a blocking type
        obj(6, "walkway", 10, 12.4, 8, 1),  # y 11.9..12.9 vs table 2 (y 8.8..11.2 + radius): clear of the table
        obj(7, "pillar", 16, 11.7, 1, 1),  # y 11.2..12.2: touches table 3's edge (y 11.2), not an overlap
    ]
    base = venue(valid_request, family("A", [1, 2]), row_tables(), objects)

    result = run(base)

    assert "TABLE_IN_BLOCKED_AREA" not in codes(result)


def test_blocked_tables_reduce_capacity_honestly(valid_request):
    zone = obj(5, "walkway", 4, 10, 4, 4)
    base = venue(valid_request, family("A", [1, 2, 3]) + family("B", [4, 5, 6]), [table_at(1, 4, 4, 10), table_at(2, 4, 22, 10)], [zone])

    result = run(base)

    assert result["metrics"]["assignedCount"] == 4 and result["status"] == "infeasible"
    assert "INSUFFICIENT_CAPACITY" in codes(result)
    assert set(seats(result).values()) == {tid(2)}


def test_unlocked_guest_leaves_a_blocked_table_but_a_locked_one_stays_with_an_error(valid_request):
    zone = obj(5, "no_placement_zone", 4, 10, 4, 4)
    base = venue(valid_request, family("A", [1, 2]), row_tables(), [zone])

    moved = run(with_existing(base, assignment(1, 1), assignment(2, 1)))
    assert set(seats(moved).values()) == {tid(2)}
    assert any("overlaps a blocked area" in line for line in moved["explanations"])

    locked = run(with_existing(base, assignment(1, 1, locked=True), assignment(2, 1)))
    assert seats(locked)[gid(1)] == tid(1) and seats(locked)[gid(2)] == tid(2)
    [error] = [v for v in locked["violations"] if v["code"] == "TABLE_IN_BLOCKED_AREA"]
    assert error["severity"] == "error" and error["affectedGuestIds"] == [gid(1)]
    assert locked["status"] == "infeasible"


# --- existing seats are not shuffled for geometry --------------------------------------------------------


def test_kept_seats_are_reported_not_moved_when_they_miss_a_spatial_wish(valid_request):
    base = venue(valid_request, family("A", [1, 2]), row_tables(), [ENTRANCE_RIGHT])
    request = with_existing(
        with_constraints(base, spatial(1, "near_entrance", "family_group", ["A"], params={"maxDistanceMeters": 7})),
        assignment(1, 1),
        assignment(2, 1),
    )

    result = run(request)

    assert {seats(result)[gid(1)], seats(result)[gid(2)]} == {tid(1)}  # minimal movement wins
    assert result["changedGuestIds"] == []
    assert "CONSTRAINT_NOT_MET" in codes(result)


# --- scale: deterministic and order independent -----------------------------------------------------------


def test_spatial_scoring_is_deterministic_and_order_independent_at_scale(valid_request):
    request = _generated_request(valid_request)
    families = sorted({g["familyGroupId"] for g in request["guests"]})
    entrance = request["venue"]["objects"][1]["id"]
    request = with_constraints(
        request,
        spatial(1, "near_entrance", "family_group", families[:3], priority="must", target=entrance),
        spatial(2, "avoid_activity_area", "family_group", families[3:6]),
        spatial(3, "family_proximity", "family_group", [families[6], families[7]]),
        spatial(4, "near_stage", "family_group", [families[8]], priority="low"),
    )

    baseline = run(request)
    check_invariants(request, baseline)

    shuffled = copy.deepcopy(request)
    rng = random.Random(77)
    for key in (shuffled["guests"], shuffled["venue"]["tables"], shuffled["venue"]["objects"], shuffled["constraints"]):
        rng.shuffle(key)
    assert run(shuffled) == baseline
    assert run(copy.deepcopy(request)) == baseline
