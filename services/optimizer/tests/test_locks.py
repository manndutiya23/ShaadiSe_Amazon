"""Step 5: locks, kept existing assignments and targeted re-optimization."""

import copy
import random
import uuid

from app.core.contracts import validate_request, validate_result
from app.core.optimizer import optimize
from tests.test_constraints import constraint, cid, with_constraints
from tests.test_families import PINNED_TIME, build, check_invariants, codes, gid, guest, run, seats, table, tid


def assignment(guest_n, table_n, *, locked=False, source="manual", chair=None):
    record = {"guestId": gid(guest_n), "tableId": tid(table_n), "locked": locked, "source": source}
    if chair is not None:
        record["chairId"] = chair
    return record


def with_existing(request, *assignments):
    request = copy.deepcopy(request)
    request["existingAssignments"] = list(assignments)
    validate_request(request)
    return request


def singles(count):
    return [guest(n, f"F{n}") for n in range(1, count + 1)]


def record_of(result, guest_n):
    [record] = [a for a in result["assignments"] if a["guestId"] == gid(guest_n)]
    return record


def of_code(result, code):
    return [v for v in result["violations"] if v["code"] == code]


def table_with_chairs(n, capacity, locked_chair_numbers=()):
    t = table(n, capacity)
    t["chairs"] = [
        {"id": str(uuid.UUID(int=(6 << 100) + n * 100 + c)), "position": {"x": c, "y": 0}, "locked": c in locked_chair_numbers}
        for c in range(1, capacity + 1)
    ]
    return t


def chair_id(table_n, c):
    return str(uuid.UUID(int=(6 << 100) + table_n * 100 + c))


# --- locked assignments ---------------------------------------------------------------


def test_locked_assignment_is_preserved_and_uses_its_seat(valid_request):
    base = build(valid_request, singles(4), [table(1, 2), table(2, 2)])
    assert seats(run(base))[gid(4)] == tid(2)  # without the lock guest 4 sits at table 2

    request = with_existing(base, assignment(4, 1, locked=True, source="manual"))
    result = run(request)

    check_invariants(request, result)
    assert result["status"] == "completed"
    assert record_of(result, 4) == assignment(4, 1, locked=True, source="manual")  # record untouched
    assert gid(4) not in result["changedGuestIds"]
    assert sum(1 for a in result["assignments"] if a["tableId"] == tid(1)) == 2  # the lock took a seat
    assert sorted(result["changedGuestIds"]) == sorted(gid(n) for n in (1, 2, 3))


def test_rerunning_a_result_changes_nothing(valid_request):
    first = run(valid_request)

    again = run(with_existing(valid_request, *first["assignments"]))

    assert again["assignments"] == first["assignments"]
    assert again["changedGuestIds"] == []
    assert again["status"] == first["status"]


def test_valid_unlocked_assignments_are_kept_to_avoid_reshuffling(valid_request):
    base = build(valid_request, singles(4), [table(1, 4), table(2, 4)])
    kept = [assignment(1, 2, source="manual"), assignment(2, 2, source="imported")]

    result = run(with_existing(base, *kept))

    assert record_of(result, 1) == kept[0] and record_of(result, 2) == kept[1]  # same table, source, flag
    assert sorted(result["changedGuestIds"]) == sorted(gid(n) for n in (3, 4))
    assert any("Kept 0 locked and 2 unlocked" in line for line in result["explanations"])


# --- adding people to an existing plan -----------------------------------------------


def test_new_family_member_joins_the_family_table(valid_request):
    guests = [guest(n, "F") for n in (1, 2, 3, 4)]
    base = build(valid_request, guests, [table(1, 4), table(2, 6)])
    request = with_existing(base, assignment(1, 1), assignment(2, 1), assignment(3, 1))

    result = run(request)

    assert seats(result)[gid(4)] == tid(1)  # the only free seat at the family's table
    assert result["changedGuestIds"] == [gid(4)]
    assert "FAMILY_SPLIT" not in codes(result)


def test_new_family_member_prefers_the_family_table_over_a_tighter_unrelated_table(valid_request):
    guests = [guest(n, "F") for n in (1, 2, 3, 4)] + [guest(n, "G") for n in (5, 6, 7)]
    base = build(valid_request, guests, [table(1, 4), table(2, 6)])
    # Table 1 holds the G family (1 seat left: the tightest fit); family F sits at table 2 with 3 seats left.
    request = with_existing(
        base, assignment(5, 1), assignment(6, 1), assignment(7, 1), assignment(1, 2), assignment(2, 2), assignment(3, 2)
    )

    result = run(request)

    assert seats(result)[gid(4)] == tid(2)
    assert result["changedGuestIds"] == [gid(4)]


def test_new_spouse_sits_with_the_seated_partner(valid_request):
    guests = [guest(1, "A", spouse=2), guest(2, "A", spouse=1), guest(3, "B")]
    base = build(valid_request, guests, [table(1, 4), table(2, 4)])
    request = with_existing(base, assignment(1, 2))  # partner 2 is new, table 1 is emptier

    result = run(request)

    assert seats(result)[gid(2)] == tid(2)
    assert gid(1) not in result["changedGuestIds"]


def test_new_partner_joins_the_partner_even_if_another_relatives_table_fits_tighter(valid_request):
    guests = [guest(1, "F"), guest(2, "F"), guest(3, "F", spouse=4), guest(4, "F", spouse=3)]
    base = build(valid_request, guests, [table(1, 3), table(2, 4)])
    # Table 1 has 1 seat left (tightest fit); the new partner's spouse sits at table 2.
    request = with_existing(base, assignment(1, 1), assignment(2, 1), assignment(3, 2))

    result = run(request)

    assert seats(result)[gid(4)] == tid(2)
    assert result["changedGuestIds"] == [gid(4)]


# --- cancelled guests and stale data ----------------------------------------------------


def test_cancelled_guest_releases_the_seat_and_is_reported_as_changed(valid_request):
    guests = [guest(1, "A"), guest(2, "B", status="cancelled")]
    base = build(valid_request, guests, [table(1, 4)])

    result = run(with_existing(base, assignment(1, 1), assignment(2, 1)))

    assert gid(2) not in seats(result)
    assert result["changedGuestIds"] == [gid(2)]
    assert any("cancelled guest" in line for line in result["explanations"])


def test_locked_but_cancelled_guest_is_released_with_a_warning(valid_request):
    guests = [guest(1, "A"), guest(2, "B", status="cancelled")]
    base = build(valid_request, guests, [table(1, 4)])

    result = run(with_existing(base, assignment(1, 1), assignment(2, 1, locked=True)))

    [warning] = of_code(result, "LOCKED_GUEST_CANCELLED")
    assert warning["severity"] == "warning" and warning["affectedGuestIds"] == [gid(2)]
    assert gid(2) not in seats(result)
    assert result["status"] == "completed"


def test_assignment_for_a_removed_table_is_replaced_unless_locked(valid_request):
    base = build(valid_request, singles(2), [table(1, 4)])
    unlocked = run(with_existing(base, assignment(1, 9), assignment(2, 1)))
    assert seats(unlocked)[gid(1)] == tid(1)
    assert unlocked["changedGuestIds"] == [gid(1)] and unlocked["status"] == "completed"

    locked = run(with_existing(base, assignment(1, 9, locked=True), assignment(2, 1)))
    [error] = of_code(locked, "LOCKED_TABLE_MISSING")
    assert error["severity"] == "error" and locked["status"] == "infeasible"
    assert gid(1) in seats(locked)  # the guest is still given a seat


def test_assignment_for_an_unknown_guest_is_dropped_and_reported(valid_request):
    base = build(valid_request, singles(1), [table(1, 4)])

    result = run(with_existing(base, assignment(1, 1), assignment(99, 1)))

    assert set(seats(result)) == {gid(1)}
    assert result["changedGuestIds"] == [gid(99)]
    assert any("not in this request" in line for line in result["explanations"])


# --- when existing data cannot all stay ---------------------------------------------------


def test_unlocked_guests_move_when_a_table_loses_capacity(valid_request):
    base = build(valid_request, singles(3), [table(1, 2), table(2, 4)])  # table 1 now only seats 2

    result = run(with_existing(base, assignment(1, 1), assignment(2, 1), assignment(3, 1)))

    check_invariants(base, result)
    assert result["status"] == "completed"
    assert seats(result)[gid(1)] == seats(result)[gid(2)] == tid(1)
    assert seats(result)[gid(3)] == tid(2)
    assert result["changedGuestIds"] == [gid(3)]


def test_locked_guests_beyond_capacity_are_released_and_reported(valid_request):
    base = build(valid_request, singles(3), [table(1, 2), table(2, 4)])
    request = with_existing(base, *(assignment(n, 1, locked=True) for n in (1, 2, 3)))

    result = run(request)

    check_invariants(request, result)
    [error] = of_code(result, "LOCKED_OVER_CAPACITY")
    assert error["severity"] == "error" and error["affectedGuestIds"] == [gid(3)]
    assert result["status"] == "infeasible"
    assert seats(result)[gid(1)] == seats(result)[gid(2)] == tid(1)  # lowest ids keep their locked seats
    assert seats(result)[gid(3)] == tid(2)


def test_unlocked_guest_moves_out_of_a_must_not_sit_clash(valid_request):
    a, b = guest(1, "A"), guest(2, "B")
    b["mustNotSitWithGuestIds"] = [gid(1)]
    base = build(valid_request, [a, b], [table(1, 4), table(2, 4)])

    result = run(with_existing(base, assignment(1, 1), assignment(2, 1)))
    assert seats(result)[gid(1)] == tid(1) and seats(result)[gid(2)] == tid(2)
    assert result["changedGuestIds"] == [gid(2)]

    result = run(with_existing(base, assignment(1, 1), assignment(2, 1, locked=True)))  # the locked guest wins
    assert seats(result)[gid(2)] == tid(1) and seats(result)[gid(1)] == tid(2)
    assert record_of(result, 2)["locked"] is True


def test_two_locked_guests_who_must_not_sit_together_are_flagged_not_moved(valid_request):
    a, b = guest(1, "A"), guest(2, "B")
    b["mustNotSitWithGuestIds"] = [gid(1)]
    base = build(valid_request, [a, b], [table(1, 4), table(2, 4)])

    result = run(with_existing(base, assignment(1, 1, locked=True), assignment(2, 1, locked=True)))

    assert seats(result)[gid(1)] == seats(result)[gid(2)] == tid(1)  # locks are never changed
    assert of_code(result, "MUST_NOT_SIT_WITH_VIOLATED")
    assert result["status"] == "infeasible"


# --- hard keep_together against existing seating, table and chair locks -------------------


def test_split_hard_keep_together_pulls_unlocked_guests_to_the_anchor_table(valid_request):
    base = build(valid_request, singles(2), [table(1, 4), table(2, 4)])
    rule = constraint(1, "keep_together", "guest", [gid(1), gid(2)])
    request = with_existing(with_constraints(base, rule), assignment(1, 1), assignment(2, 2))

    result = run(request)

    assert seats(result)[gid(1)] == seats(result)[gid(2)] == tid(1)  # tie: first table in order is the anchor
    assert result["changedGuestIds"] == [gid(2)]
    assert result["status"] == "completed"


def test_locked_table_acts_as_the_anchor(valid_request):
    locked_table = table(2, 4)
    locked_table["locked"] = True
    base = build(valid_request, singles(2), [table(1, 4), locked_table])
    rule = constraint(1, "keep_together", "guest", [gid(1), gid(2)])
    request = with_existing(with_constraints(base, rule), assignment(1, 1), assignment(2, 2))  # neither flagged locked

    result = run(request)

    assert seats(result)[gid(1)] == seats(result)[gid(2)] == tid(2)  # guest 2 is frozen by its table lock
    assert result["changedGuestIds"] == [gid(1)]


def test_locked_chair_freezes_its_assignment_and_keeps_the_chair_id(valid_request):
    # The locked chair is on table 2. Without the chair lock the tie-break would favour table 1.
    base = build(valid_request, singles(2), [table(1, 4), table_with_chairs(2, 4, locked_chair_numbers=(1,))])
    rule = constraint(1, "keep_together", "guest", [gid(1), gid(2)])
    held = assignment(2, 2, chair=chair_id(2, 1))
    request = with_existing(with_constraints(base, rule), assignment(1, 1), held)

    result = run(request)

    assert seats(result)[gid(1)] == seats(result)[gid(2)] == tid(2)
    assert record_of(result, 2) == held  # chair id preserved
    assert result["changedGuestIds"] == [gid(1)]


# --- invalid existing data is rejected at the door ----------------------------------------


def test_duplicate_guest_or_chair_in_existing_assignments_is_rejected(client, valid_request):
    base = build(valid_request, singles(2), [table_with_chairs(1, 4)])

    twice = with_existing(base, assignment(1, 1), assignment(1, 1))
    response = client.post("/v1/optimize", json=twice)
    assert response.status_code == 400
    assert any(d["path"] == "/existingAssignments/1/guestId" for d in response.json()["error"]["details"])

    same_chair = with_existing(base, assignment(1, 1, chair=chair_id(1, 1)), assignment(2, 1, chair=chair_id(1, 1)))
    response = client.post("/v1/optimize", json=same_chair)
    assert response.status_code == 400
    assert any(d["path"] == "/existingAssignments/1/chairId" for d in response.json()["error"]["details"])


def test_chair_from_another_table_is_rejected(client, valid_request):
    base = build(valid_request, singles(1), [table_with_chairs(1, 4), table_with_chairs(2, 4)])

    response = client.post("/v1/optimize", json=with_existing(base, assignment(1, 1, chair=chair_id(2, 1))))

    assert response.status_code == 400
    assert any(d["rule"] == "unknownChair" for d in response.json()["error"]["details"])


# --- reshuffle switch (internal) -------------------------------------------------------------


def test_reshuffle_mode_moves_unlocked_guests_but_never_locked_ones(valid_request):
    base = build(valid_request, singles(3), [table(1, 4), table(2, 4)])
    request = with_existing(base, assignment(1, 2, locked=True), assignment(2, 1))  # guest 2 is not at its best seat

    kept = optimize(request, generated_at=PINNED_TIME)
    reshuffled = optimize(request, generated_at=PINNED_TIME, keep_unlocked=False)
    validate_result(kept)
    validate_result(reshuffled)

    assert seats(kept)[gid(2)] == tid(1)  # default: valid existing seats stay
    assert seats(reshuffled)[gid(2)] == tid(2)  # reshuffle: free to join the tightest table
    assert seats(reshuffled)[gid(1)] == tid(2)  # the lock still holds
    assert gid(2) in reshuffled["changedGuestIds"] and gid(2) not in kept["changedGuestIds"]


# --- scale: locks hold, only the real changes move, order does not matter ----------------------


def _planned(valid_request):
    from tests.test_families import _generated_request

    request = _generated_request(valid_request)
    return request, run(request)


def test_locks_hold_and_input_order_does_not_matter_at_scale(valid_request):
    request, first = _planned(valid_request)
    plan = copy.deepcopy(first["assignments"])
    for index, record in enumerate(plan):
        record["locked"] = index % 7 == 0
        record["source"] = "manual" if index % 7 == 0 else "optimizer"
    cancelled = {request["guests"][i]["id"] for i in (3, 20, 41, 77)}
    for guest_record in request["guests"]:
        if guest_record["id"] in cancelled:
            guest_record["status"] = "cancelled"
    request = with_existing(request, *plan)

    baseline = run(request)

    check_invariants(request, baseline)
    assert baseline["status"] == "completed", baseline["violations"]
    by_guest = {a["guestId"]: a for a in baseline["assignments"]}
    for original in plan:
        if original["locked"] and original["guestId"] not in cancelled:
            assert by_guest[original["guestId"]] == original, "a locked assignment changed"
    assert set(baseline["changedGuestIds"]) == cancelled  # nobody else moved

    shuffled = copy.deepcopy(request)
    rng = random.Random(5)
    for key in (shuffled["guests"], shuffled["venue"]["tables"], shuffled["existingAssignments"]):
        rng.shuffle(key)
    assert run(shuffled) == baseline


def test_adding_guests_only_changes_the_new_guests(valid_request):
    request, first = _planned(valid_request)
    plan = first["assignments"]
    existing_families = sorted({g["familyGroupId"] for g in request["guests"]})[:12]
    newcomers = [guest(10_000 + i, existing_families[i % 12]) for i in range(15)]
    request["guests"] = request["guests"] + newcomers
    request = with_existing(request, *plan)

    result = run(request)

    check_invariants(request, result)
    assert result["status"] == "completed"
    assert set(result["changedGuestIds"]) == {g["id"] for g in newcomers}
    kept = {a["guestId"]: a for a in plan}
    assert all({a["guestId"]: a for a in result["assignments"]}[g] == kept[g] for g in kept)
