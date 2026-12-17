"""Step 4: hard keep_together / keep_apart / mustNotSitWith, conflicts and reporting."""

import copy
import random
import uuid

from app.constraints.evaluate import evaluate
from app.constraints.resolve import resolve_constraints
from app.core.contracts import validate_request
from tests.test_families import (
    _generated_request,
    build,
    check_invariants,
    codes,
    gid,
    guest,
    run,
    seats,
    table,
)

TS = "2026-12-17T10:00:00Z"


def cid(n):
    return str(uuid.UUID(int=(7 << 100) + n))


def constraint(n, type_, subject_type, subject_ids, *, priority="must", status="active", description=None):
    return {
        "id": cid(n),
        "eventId": "20000000-0000-4000-8000-000000000001",
        "type": type_,
        "subjectType": subject_type,
        "subjectIds": subject_ids,
        "priority": priority,
        "source": "manual",
        "status": status,
        "description": description or f"Test constraint {n}",
        "createdAt": TS,
        "updatedAt": TS,
    }


def with_constraints(request, *constraints):
    request = copy.deepcopy(request)
    request["constraints"] = list(constraints)
    validate_request(request)
    return request


def singles(count):
    """`count` one-person families F1..Fn (ids 1..n)."""
    return [guest(n, f"F{n}") for n in range(1, count + 1)]


def violations_of(result, code):
    return [v for v in result["violations"] if v["code"] == code]


# --- the shared fixture ------------------------------------------------------------


def test_fixture_hard_rules_hold(valid_request):
    result = run(valid_request)
    seat = seats(result)
    g = lambda n: f"10000000-0000-4000-8000-{n:012d}"  # noqa: E731

    assert len({seat[g(n)] for n in (1, 2, 3, 4)}) == 1  # must keep Mehta family together
    assert seat[g(10)] != seat[g(9)]  # guest 10 must not sit with guest 9
    assert result["status"] == "completed"
    assert result["violations"] == []
    # The wheelchair guest's near_entrance preference is now scored: guests 8+9 sit at the table closest to the entrance.
    assert any("Scored 1 spatial constraint(s)" in line for line in result["explanations"])
    assert seat[g(8)] == seat[g(9)] == "50000000-0000-4000-8000-000000000003"


# --- keep_together -----------------------------------------------------------------


def test_keep_together_guests_from_different_families(valid_request):
    base = build(valid_request, singles(8), [table(1, 4), table(2, 4)])
    baseline = seats(run(base))
    assert len({baseline[gid(n)] for n in (1, 5, 8)}) > 1  # without the rule they would be split

    request = with_constraints(base, constraint(1, "keep_together", "guest", [gid(1), gid(5), gid(8)]))
    result = run(request)

    check_invariants(request, result)
    assert len({seats(result)[gid(n)] for n in (1, 5, 8)}) == 1
    assert result["status"] == "completed" and result["violations"] == []


def test_keep_together_two_families_sits_them_at_one_table(valid_request):
    guests = [guest(n, fam) for fam, ids in (("A", (1, 2)), ("B", (3, 4)), ("C", (5, 6)), ("D", (7, 8))) for n in ids]
    base = build(valid_request, guests, [table(1, 4), table(2, 4), table(3, 4)])
    baseline = seats(run(base))
    assert baseline[gid(1)] != baseline[gid(5)]  # A and C are apart without the rule

    request = with_constraints(base, constraint(1, "keep_together", "family_group", ["A", "C"]))
    result = run(request)

    check_invariants(request, result)
    assert len({seats(result)[gid(n)] for n in (1, 2, 5, 6)}) == 1
    assert result["status"] == "completed"


# --- keep_apart --------------------------------------------------------------------


def test_keep_apart_two_families(valid_request):
    guests = [guest(1, "A"), guest(2, "A"), guest(3, "B"), guest(4, "B")]
    base = build(valid_request, guests, [table(1, 4), table(2, 4)])
    baseline = seats(run(base))
    assert baseline[gid(1)] == baseline[gid(3)]  # together without the rule

    request = with_constraints(base, constraint(1, "keep_apart", "family_group", ["A", "B"]))
    result = run(request)
    seat = seats(result)

    check_invariants(request, result)
    assert seat[gid(1)] == seat[gid(2)] and seat[gid(3)] == seat[gid(4)]  # each family still whole
    assert seat[gid(1)] != seat[gid(3)]
    assert result["status"] == "completed" and result["violations"] == []


def test_keep_apart_guests_inside_one_family_splits_the_family(valid_request):
    guests = [guest(1, "A"), guest(2, "A"), guest(3, "A")]
    base = build(valid_request, guests, [table(1, 4), table(2, 4)])
    baseline = seats(run(base))
    assert len(set(baseline.values())) == 1

    request = with_constraints(base, constraint(1, "keep_apart", "guest", [gid(1), gid(2)]))
    result = run(request)

    check_invariants(request, result)
    assert seats(result)[gid(1)] != seats(result)[gid(2)]
    assert result["status"] == "completed"
    [split] = violations_of(result, "FAMILY_SPLIT")
    assert split["severity"] == "compromise"


def test_must_not_sit_with_is_symmetric_even_if_only_one_guest_lists_it(valid_request):
    a, b, c = guest(1, "A"), guest(2, "A"), guest(3, "A")
    b["mustNotSitWithGuestIds"] = [gid(1)]
    request = build(valid_request, [a, b, c], [table(1, 4), table(2, 4)])

    result = run(request)

    check_invariants(request, result)
    assert seats(result)[gid(1)] != seats(result)[gid(2)]
    assert result["status"] == "completed"


# --- conflicts and unmet hard rules --------------------------------------------------


def test_keep_together_that_clashes_with_keep_apart_is_reported_and_apart_wins(valid_request):
    base = build(valid_request, singles(4), [table(1, 4), table(2, 4)])
    together = constraint(1, "keep_together", "guest", [gid(1), gid(2)], description="Sit 1 with 2")
    apart = constraint(2, "keep_apart", "guest", [gid(1), gid(2)], description="Keep 1 and 2 apart")
    request = with_constraints(base, together, apart)

    result = run(request)

    check_invariants(request, result)
    assert result["status"] == "infeasible"
    assert seats(result)[gid(1)] != seats(result)[gid(2)]  # the apart rule was kept
    [conflict] = violations_of(result, "CONSTRAINT_CONFLICT")
    assert conflict["constraintId"] == together["id"] and conflict["severity"] == "error"
    assert "CONSTRAINT_VIOLATED" not in codes(result)  # not reported twice
    assert any("Sit 1 with 2" in line and "cannot be met" in line for line in result["explanations"])


def test_conflict_result_is_independent_of_constraint_order(valid_request):
    base = build(valid_request, singles(4), [table(1, 4), table(2, 4)])
    together = constraint(1, "keep_together", "guest", [gid(1), gid(2)])
    apart = constraint(2, "keep_apart", "guest", [gid(1), gid(2)])

    assert run(with_constraints(base, together, apart)) == run(with_constraints(base, apart, together))


def test_couple_with_a_must_not_sit_rule_is_loosened_and_reported(valid_request):
    a, b = guest(1, "A", spouse=2), guest(2, "A", spouse=1)
    b["mustNotSitWithGuestIds"] = [gid(1)]
    request = build(valid_request, [a, b, guest(3, "A")], [table(1, 4), table(2, 4)])

    result = run(request)

    check_invariants(request, result)
    assert seats(result)[gid(1)] != seats(result)[gid(2)]
    [warning] = violations_of(result, "GROUP_SPLIT")
    assert warning["severity"] == "warning"
    assert "must-not-sit-together rule applies inside the group" in warning["message"]
    assert result["status"] == "completed"


def test_hard_keep_together_bigger_than_any_table_is_an_error(valid_request):
    base = build(valid_request, singles(5), [table(1, 4), table(2, 4)])
    request = with_constraints(base, constraint(1, "keep_together", "family_group", [f"F{n}" for n in range(1, 6)]))

    result = run(request)

    check_invariants(request, result)
    assert result["metrics"]["assignedCount"] == 5  # everyone still has a best-effort seat
    [violation] = violations_of(result, "CONSTRAINT_VIOLATED")
    assert violation["severity"] == "error" and violation["constraintId"] == cid(1)
    assert result["status"] == "infeasible"


def test_guest_blocked_by_apart_rule_is_reported_not_called_a_capacity_problem(valid_request):
    a, b = guest(1, "A"), guest(2, "B")
    request = build(valid_request, [a, b], [table(1, 4)])
    request = with_constraints(request, constraint(1, "keep_apart", "guest", [gid(1), gid(2)]))

    result = run(request)

    check_invariants(request, result)
    assert result["status"] == "infeasible"
    assert result["metrics"]["assignedCount"] == 1 and result["metrics"]["unassignedCount"] == 1
    [blocked] = violations_of(result, "HARD_CONSTRAINT_UNSATISFIABLE")
    assert blocked["severity"] == "error" and len(blocked["affectedGuestIds"]) == 1
    assert "INSUFFICIENT_CAPACITY" not in codes(result)


# --- soft, inactive, unsupported and odd subjects -------------------------------------


def test_soft_constraints_are_reported_but_never_an_error(valid_request):
    base = build(valid_request, singles(8), [table(1, 4), table(2, 4)])
    request = with_constraints(
        base,
        constraint(1, "keep_together", "guest", [gid(1), gid(8)], priority="prefer"),
        constraint(2, "keep_apart", "guest", [gid(1), gid(2)], priority="low"),
    )

    result = run(request)

    check_invariants(request, result)
    assert {v["severity"] for v in result["violations"] if "constraintId" in v} <= {"compromise"}
    assert result["status"] == "completed"
    assert any("2 soft constraint(s)" in line for line in result["explanations"])


def test_evaluate_reports_unmet_soft_and_hard_constraints_on_a_given_seating(valid_request):
    request = build(valid_request, singles(4), [table(1, 4), table(2, 4)])
    request = with_constraints(
        request,
        constraint(1, "keep_together", "guest", [gid(1), gid(2)], priority="prefer"),
        constraint(2, "keep_apart", "guest", [gid(3), gid(4)], priority="must"),
    )
    resolved = resolve_constraints(request["guests"], request["constraints"])
    order = {tid_: i for i, tid_ in enumerate(t["id"] for t in request["venue"]["tables"])}
    t1, t2 = request["venue"]["tables"][0]["id"], request["venue"]["tables"][1]["id"]

    violations = evaluate(resolved, {gid(1): t1, gid(2): t2, gid(3): t1, gid(4): t1}, order, set())

    by_code = {v["code"]: v for v in violations}
    assert by_code["CONSTRAINT_NOT_MET"]["severity"] == "compromise"
    assert by_code["CONSTRAINT_VIOLATED"]["severity"] == "error"
    assert by_code["CONSTRAINT_VIOLATED"]["affectedTableIds"] == [t1]
    assert evaluate(resolved, {gid(1): t1, gid(2): t1, gid(3): t1, gid(4): t2}, order, set()) == []


def test_non_active_constraints_are_ignored(valid_request):
    guests = [guest(1, "A"), guest(2, "A"), guest(3, "B"), guest(4, "B")]
    base = build(valid_request, guests, [table(1, 4), table(2, 4)])
    request = with_constraints(
        base, constraint(1, "keep_apart", "family_group", ["A", "B"], status="pending_approval")
    )

    result = run(request)

    assert seats(result)[gid(1)] == seats(result)[gid(3)]  # pending rule was not enforced
    assert any("Ignored 1 constraint(s) that are not active" in line for line in result["explanations"])


def test_relationship_group_subjects_are_reported_not_applied(valid_request):
    base = build(valid_request, singles(4), [table(1, 4)])
    request = with_constraints(base, constraint(1, "keep_together", "relationship_group", ["friends"]))

    result = run(request)

    [warning] = violations_of(result, "CONSTRAINT_NOT_APPLIED")
    assert warning["severity"] == "warning" and warning["constraintId"] == cid(1)
    assert result["status"] == "completed"


def test_unknown_subjects_warn_and_cancelled_guests_are_ignored_quietly(valid_request):
    guests = singles(3) + [guest(4, "F4", status="cancelled")]
    base = build(valid_request, guests, [table(1, 4), table(2, 4)])
    ghost = str(uuid.UUID(int=424242))
    request = with_constraints(
        base,
        constraint(1, "keep_together", "guest", [gid(1), ghost]),
        constraint(2, "keep_together", "guest", [gid(2), gid(4)]),  # guest 4 is cancelled
    )

    result = run(request)

    check_invariants(request, result)
    [warning] = violations_of(result, "CONSTRAINT_SUBJECT_UNKNOWN")
    assert warning["constraintId"] == cid(1) and warning["severity"] == "warning"
    assert result["status"] == "completed"
    assert gid(4) not in seats(result)


# --- determinism with constraints ----------------------------------------------------


def test_constraints_hold_and_result_is_order_independent_at_scale(valid_request):
    request = _generated_request(valid_request)
    ids = [g["id"] for g in request["guests"]]
    sizes = {}
    for g in request["guests"]:
        sizes[g["familyGroupId"]] = sizes.get(g["familyGroupId"], 0) + 1
    families = sorted(sizes)
    small_a, small_b = sorted(sizes, key=lambda f: (sizes[f], f))[:2]  # fit one 8-seat table together
    assert sizes[small_a] + sizes[small_b] <= 8
    request = with_constraints(
        request,
        constraint(1, "keep_apart", "family_group", [families[0], families[1], families[2]]),
        constraint(2, "keep_together", "family_group", [small_a, small_b]),
        constraint(3, "keep_apart", "guest", [ids[0], ids[40]]),
        constraint(4, "keep_together", "guest", [ids[10], ids[60], ids[70]]),
    )
    request["guests"][3]["mustNotSitWithGuestIds"] = [ids[4], ids[90]]

    baseline = run(request)
    seat = seats(baseline)

    check_invariants(request, baseline)
    assert baseline["status"] == "completed", baseline["violations"]
    by_family = {}
    for g in request["guests"]:
        by_family.setdefault(g["familyGroupId"], set()).add(seat[g["id"]])
    assert not (by_family[families[0]] & by_family[families[1]])
    assert not (by_family[families[0]] & by_family[families[2]])
    assert not (by_family[families[1]] & by_family[families[2]])
    assert len({seat[g["id"]] for g in request["guests"] if g["familyGroupId"] in (small_a, small_b)}) == 1
    assert seat[ids[0]] != seat[ids[40]]
    assert len({seat[ids[10]], seat[ids[60]], seat[ids[70]]}) == 1
    assert seat[ids[3]] not in (seat[ids[4]], seat[ids[90]])

    shuffled = copy.deepcopy(request)
    rng = random.Random(2024)
    for key in (shuffled["guests"], shuffled["venue"]["tables"], shuffled["constraints"]):
        rng.shuffle(key)
    assert run(shuffled) == baseline
