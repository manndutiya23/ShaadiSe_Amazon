"""Step 3: families, couples, guardians and family splitting."""

import copy
import random
import uuid
from collections import Counter

from app.core.contracts import validate_request, validate_result
from app.core.optimizer import optimize
from app.solver.groups import build_units

PINNED_TIME = "2026-12-17T10:00:00Z"


def gid(n):
    return str(uuid.UUID(int=(1 << 100) + n))


def tid(n):
    return str(uuid.UUID(int=(5 << 100) + n))


def guest(n, family, *, age="adult", spouse=None, guardian=None, status="active", relationship="spouse"):
    g = {
        "id": gid(n),
        "familyGroupId": family,
        "ageGroup": age,
        "dietaryPreference": "vegetarian",
        "relationshipToGuests": [],
        "status": status,
    }
    if spouse is not None:
        g["relationshipToGuests"].append({"guestId": gid(spouse), "relationship": relationship})
    if guardian is not None:
        g["guardianGuestId"] = gid(guardian)
    return g


def table(n, capacity):
    return {
        "id": tid(n),
        "label": f"Table {n}",
        "shape": "round",
        "capacity": capacity,
        "position": {"x": 3 * n, "y": 5},
        "dimensions": {"width": 2.4, "height": 2.4},
        "rotationDegrees": 0,
        "locked": False,
        "chairs": [],
    }


def build(base, guests, tables):
    request = copy.deepcopy(base)
    request["guests"] = guests
    request["venue"]["tables"] = tables
    request["constraints"] = []
    request["existingAssignments"] = []
    validate_request(request)
    return request


def run(request):
    result = optimize(request, generated_at=PINNED_TIME)
    validate_result(result)
    return result


def seats(result):
    return {a["guestId"]: a["tableId"] for a in result["assignments"]}


def check_invariants(request, result):
    seat = seats(result)
    assert len(seat) == len(result["assignments"]), "a guest was assigned twice"
    active = {g["id"] for g in request["guests"] if g["status"] == "active"}
    assert set(seat) <= active
    capacity = {t["id"]: t["capacity"] for t in request["venue"]["tables"]}
    for table_id, count in Counter(seat.values()).items():
        assert count <= capacity[table_id]


def codes(result):
    return [v["code"] for v in result["violations"]]


# --- the shared synthetic fixture -------------------------------------------------


def test_fixture_families_couples_and_guardians_sit_together(valid_request):
    result = run(valid_request)
    seat = seats(result)
    g = {n: f"10000000-0000-4000-8000-{n:012d}" for n in range(1, 11)}

    assert len({seat[g[n]] for n in (1, 2, 3, 4)}) == 1  # Mehta family
    assert len({seat[g[n]] for n in (5, 6, 7)}) == 1  # Shah family (couple + child)
    assert len({seat[g[n]] for n in (8, 9)}) == 1  # Rao family
    assert "FAMILY_SPLIT" not in codes(result)
    assert any("4 of 4 families" in line for line in result["explanations"])


# --- keeping families whole -------------------------------------------------------


def test_twelve_families_of_five_fill_six_tables_with_no_splits(valid_request):
    guests = [guest(f * 10 + m, f"family-{f}") for f in range(12) for m in range(5)]
    request = build(valid_request, guests, [table(n, 10) for n in range(1, 7)])

    result = run(request)

    check_invariants(request, result)
    assert result["status"] == "completed"
    assert result["violations"] == []
    assert result["metrics"]["tablesUsed"] == 6
    for family in range(12):
        assert len({seats(result)[gid(family * 10 + m)] for m in range(5)}) == 1


# --- splitting an oversized family -------------------------------------------------


def test_split_family_keeps_couples_and_guardian_groups_together(valid_request):
    guests = [
        guest(1, "A", spouse=2),
        guest(2, "A", spouse=1),
        guest(3, "A", spouse=4),
        guest(4, "A", spouse=3),
        guest(5, "A", age="child", guardian=1),
        guest(6, "A", age="child", guardian=3),
    ]
    request = build(valid_request, guests, [table(1, 4), table(2, 4)])

    result = run(request)
    seat = seats(result)

    check_invariants(request, result)
    assert result["status"] == "completed"
    assert seat[gid(1)] == seat[gid(2)] == seat[gid(5)]
    assert seat[gid(3)] == seat[gid(4)] == seat[gid(6)]
    assert seat[gid(1)] != seat[gid(3)]
    [split] = [v for v in result["violations"] if v["code"] == "FAMILY_SPLIT"]
    assert split["severity"] == "compromise"
    assert sorted(split["affectedGuestIds"]) == sorted(gid(n) for n in range(1, 7))
    assert len(split["affectedTableIds"]) == 2
    assert "GROUP_SPLIT" not in codes(result)
    assert any("Family 'A' (6 guests) is spread over 2 tables (3 + 3)" in line for line in result["explanations"])


def test_family_bigger_than_any_table_splits_along_couples(valid_request):
    # Partners are deliberately not neighbours in id order, so only real couple
    # detection (not luck of sorting) can keep them together.
    pairs = ((1, 4), (2, 5), (3, 6))
    spouse_of = {a: b for a, b in pairs} | {b: a for a, b in pairs}
    guests = [guest(n, "B", spouse=spouse_of[n]) for n in range(1, 7)] + [guest(7, "B")]
    request = build(valid_request, guests, [table(1, 4), table(2, 4)])

    result = run(request)
    seat = seats(result)

    check_invariants(request, result)
    assert result["status"] == "completed"
    for a, b in pairs:
        assert seat[gid(a)] == seat[gid(b)], f"couple {a}+{b} was separated"
    assert sorted(Counter(seat.values()).values()) == [3, 4]
    assert "GROUP_SPLIT" not in codes(result)


def test_guardian_group_in_another_family_stays_together(valid_request):
    guests = [
        guest(1, "A"),
        guest(2, "A"),
        guest(3, "B", age="child", guardian=1),  # child's family differs from guardian's
        guest(4, "B"),
    ]
    request = build(valid_request, guests, [table(1, 2), table(2, 2), table(3, 2)])

    result = run(request)

    check_invariants(request, result)
    assert seats(result)[gid(3)] == seats(result)[gid(1)]


# --- a group that cannot fit anywhere ----------------------------------------------


def test_group_bigger_than_every_table_is_split_minimally_and_reported(valid_request):
    guests = [guest(1, "C", spouse=2)] + [guest(2, "C", spouse=1)] + [
        guest(n, "C", age="child", guardian=1) for n in range(3, 7)
    ]
    request = build(valid_request, guests, [table(1, 4), table(2, 4)])

    result = run(request)

    check_invariants(request, result)
    assert result["status"] == "completed"  # everyone still has a seat
    assert sorted(Counter(seats(result).values()).values()) == [2, 4]
    [warning] = [v for v in result["violations"] if v["code"] == "GROUP_SPLIT"]
    assert warning["severity"] == "warning"
    assert sorted(warning["affectedGuestIds"]) == sorted(gid(n) for n in range(1, 7))


def test_fully_unseated_group_is_not_reported_as_split(valid_request):
    guests = [
        guest(1, "A", spouse=2),
        guest(2, "A", spouse=1),
        guest(3, "B", spouse=4),
        guest(4, "B", spouse=3),
    ]
    request = build(valid_request, guests, [table(1, 2)])

    result = run(request)

    check_invariants(request, result)
    assert result["status"] == "infeasible"
    assert set(seats(result)) == {gid(1), gid(2)}
    assert "GROUP_SPLIT" not in codes(result)
    [shortage] = [v for v in result["violations"] if v["code"] == "INSUFFICIENT_CAPACITY"]
    assert sorted(shortage["affectedGuestIds"]) == sorted([gid(3), gid(4)])


def test_exactly_full_venue_seats_everyone_even_when_families_must_split(valid_request):
    guests = [guest(f * 10 + m, f"F{f}") for f in range(4) for m in range(3)]  # 4 families of 3
    request = build(valid_request, guests, [table(1, 4), table(2, 4), table(3, 4)])  # 12 seats

    result = run(request)

    check_invariants(request, result)
    assert result["status"] == "completed"
    assert result["metrics"]["assignedCount"] == 12
    assert codes(result).count("FAMILY_SPLIT") == 1


# --- how couples are detected -----------------------------------------------------


def test_couple_declared_by_one_side_with_any_letter_case_is_kept_together(valid_request):
    guests = [
        guest(1, "F"),
        guest(2, "F"),
        guest(3, "F", spouse=1, relationship=" Spouse "),  # only guest 3 declares it
        guest(4, "F"),
    ]
    request = build(valid_request, guests, [table(1, 2), table(2, 2)])

    result = run(request)

    check_invariants(request, result)
    assert seats(result)[gid(1)] == seats(result)[gid(3)]


def test_cancelled_spouse_neither_binds_nor_blocks(valid_request):
    guests = [guest(1, "F", spouse=2), guest(2, "F", spouse=1, status="cancelled"), guest(3, "F")]
    request = build(valid_request, guests, [table(1, 4)])

    result = run(request)

    assert result["status"] == "completed"
    assert set(seats(result)) == {gid(1), gid(3)}


def test_build_units_links_couples_and_guardians_and_ignores_unknown_ids():
    guests = [
        guest(1, "A", spouse=2),
        guest(2, "A"),
        guest(3, "B", age="child", guardian=1),
        guest(4, "A", guardian=99),  # unknown guardian id is ignored
        guest(5, "A", spouse=2, relationship="cousin"),  # not a couple relationship
    ]

    units = build_units(guests)

    assert [u.guest_ids for u in units] == [
        (gid(1), gid(2), gid(3)),
        (gid(4),),
        (gid(5),),
    ]
    assert units[0].family_id == "A"


# --- determinism ------------------------------------------------------------------


def _generated_request(base):
    rng = random.Random(7)
    guests, n = [], 0
    for family in range(25):
        size = rng.randint(1, 9)
        members = list(range(n, n + size))
        n += size
        for i, m in enumerate(members):
            mirror = members[size - 1 - i]  # partner is the mirror guest, never a neighbour
            guests.append(guest(m, f"family-{family:02d}", spouse=mirror if mirror != m else None))
    return build(base, guests, [table(t, 8) for t in range(1, 31)])


def test_generated_scenario_is_deterministic_order_independent_and_keeps_couples(valid_request):
    request = _generated_request(valid_request)
    baseline = run(request)

    check_invariants(request, baseline)
    assert baseline["status"] == "completed"
    seat = seats(baseline)
    for g in request["guests"]:
        for link in g["relationshipToGuests"]:
            assert seat[g["id"]] == seat[link["guestId"]], "a couple was separated"

    shuffled = copy.deepcopy(request)
    rng = random.Random(99)
    rng.shuffle(shuffled["guests"])
    rng.shuffle(shuffled["venue"]["tables"])
    assert run(shuffled) == baseline
    assert run(copy.deepcopy(request)) == baseline
