"""Step 2: capacity, unique assignment, cancelled guests, determinism."""

import copy
import random
import uuid
from collections import Counter

from app.core.contracts import validate_request, validate_result
from app.core.optimizer import optimize
from app.core.semantics import validate_request_semantics

PINNED_TIME = "2026-12-17T10:00:00Z"


def run(request):
    result = optimize(request, generated_at=PINNED_TIME)
    validate_result(result)
    return result


def table_ids(request):
    return {t["id"] for t in request["venue"]["tables"]}


def capacity_by_table(request):
    return {t["id"]: t["capacity"] for t in request["venue"]["tables"]}


def assert_invariants(request, result):
    """Rules that must hold for every proposal."""
    guest_ids = [a["guestId"] for a in result["assignments"]]
    active = {g["id"] for g in request["guests"] if g["status"] == "active"}

    assert len(guest_ids) == len(set(guest_ids)), "a guest was assigned twice"
    assert set(guest_ids) <= active, "a cancelled or unknown guest was assigned"
    assert {a["tableId"] for a in result["assignments"]} <= table_ids(request)

    per_table = Counter(a["tableId"] for a in result["assignments"])
    capacity = capacity_by_table(request)
    for table_id, count in per_table.items():
        assert count <= capacity[table_id], "table over capacity"


def test_fixture_is_fully_seated(valid_request):
    result = run(valid_request)

    assert result["status"] == "completed"
    assert result["violations"] == []
    assert_invariants(valid_request, result)
    assert len(result["assignments"]) == 10
    assert result["metrics"] == {"assignedCount": 10, "unassignedCount": 0, "tablesUsed": 3}
    assert all(a["locked"] is False and a["source"] == "optimizer" for a in result["assignments"])
    assert result["changedGuestIds"] == sorted(a["guestId"] for a in result["assignments"])


def test_cancelled_guests_are_never_seated(valid_request):
    cancelled_ids = {valid_request["guests"][0]["id"], valid_request["guests"][5]["id"]}
    for guest in valid_request["guests"]:
        if guest["id"] in cancelled_ids:
            guest["status"] = "cancelled"

    result = run(valid_request)

    assert_invariants(valid_request, result)
    assert cancelled_ids.isdisjoint(a["guestId"] for a in result["assignments"])
    assert result["metrics"]["assignedCount"] == 8
    assert any("2 cancelled" in line for line in result["explanations"])


def test_not_enough_capacity_is_infeasible_with_partial_proposal(valid_request):
    for table in valid_request["venue"]["tables"]:
        table["capacity"] = 2  # 4 tables x 2 = 8 seats for 10 guests

    result = run(valid_request)

    assert result["status"] == "infeasible"
    assert_invariants(valid_request, result)
    assert result["metrics"]["assignedCount"] == 8
    assert result["metrics"]["unassignedCount"] == 2
    [violation] = [v for v in result["violations"] if v["code"] == "INSUFFICIENT_CAPACITY"]
    assert violation["severity"] == "error"
    assert len(violation["affectedGuestIds"]) == 2
    seated = {a["guestId"] for a in result["assignments"]}
    assert seated.isdisjoint(violation["affectedGuestIds"])


def test_no_tables_seats_nobody(valid_request):
    valid_request["venue"]["tables"] = []

    result = run(valid_request)

    assert result["status"] == "infeasible"
    assert result["assignments"] == []
    assert result["metrics"]["unassignedCount"] == 10


def test_same_input_gives_identical_output(valid_request):
    assert run(valid_request) == run(copy.deepcopy(valid_request))


def test_result_does_not_depend_on_input_order(valid_request):
    baseline = run(valid_request)

    shuffled = copy.deepcopy(valid_request)
    rng = random.Random(1234)
    rng.shuffle(shuffled["guests"])
    rng.shuffle(shuffled["venue"]["tables"])

    assert run(shuffled) == baseline


def test_table_labels_use_natural_order(valid_request):
    # "Table 10" must come after "Table 2": the first guests go to Table 2.
    tables = valid_request["venue"]["tables"]
    tables[0]["label"], tables[1]["label"] = "Table 10", "Table 2"
    for table in tables:
        table["capacity"] = 1

    result = run(valid_request)

    first_table = result["assignments"][0]["tableId"]
    assert first_table == tables[1]["id"]  # "Table 2"


def test_existing_assignments_are_refused_until_locks_are_implemented(valid_request):
    valid_request["existingAssignments"] = [
        {
            "guestId": valid_request["guests"][0]["id"],
            "tableId": valid_request["venue"]["tables"][0]["id"],
            "locked": True,
            "source": "manual",
        }
    ]

    result = run(valid_request)

    assert result["status"] == "failed"
    assert result["errorCode"] == "NOT_IMPLEMENTED"
    assert result["assignments"] == []


def test_duplicate_ids_are_rejected_by_the_endpoint(client, valid_request):
    valid_request["guests"][1]["id"] = valid_request["guests"][0]["id"]

    response = client.post("/v1/optimize", json=valid_request)

    assert response.status_code == 400
    details = response.json()["error"]["details"]
    assert {"path": "/guests/1/id", "rule": "duplicateId", "message": "id is not unique"} in details


def test_semantic_check_accepts_the_fixture(valid_request):
    validate_request_semantics(valid_request)


def test_four_hundred_fifty_guests_fit_exactly(valid_request):
    """Correctness at the demo scale (not a performance measurement)."""
    template_guest = valid_request["guests"][0]
    template_table = valid_request["venue"]["tables"][0]

    def make_id(prefix, n):
        return str(uuid.UUID(int=(prefix << 100) + n))

    valid_request["guests"] = [
        {**copy.deepcopy(template_guest), "id": make_id(1, n), "familyGroupId": f"family-{n // 5}",
         "relationshipToGuests": []}
        for n in range(450)
    ]
    valid_request["venue"]["tables"] = [
        {**copy.deepcopy(template_table), "id": make_id(5, n), "label": f"Table {n + 1}", "capacity": 10, "chairs": []}
        for n in range(45)
    ]
    valid_request["constraints"] = []
    validate_request(valid_request)

    result = run(valid_request)

    assert result["status"] == "completed"
    assert_invariants(valid_request, result)
    assert result["metrics"] == {"assignedCount": 450, "unassignedCount": 0, "tablesUsed": 45}
