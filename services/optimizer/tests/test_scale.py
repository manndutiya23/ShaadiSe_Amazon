"""400-500 guest synthetic weddings (seeded, tools/synthetic.py): correctness, quality floor, determinism, speed."""

import copy
import json
import random
import time

import pytest

from app.core.contracts import validate_request, validate_result
from app.core.optimizer import optimize
from app.core.semantics import validate_request_semantics
from tools.synthetic import make_request

FIXED_TIME = "2026-12-17T10:00:00Z"
CASES = [(7, 450), (3, 400), (8, 500)]


def active(request):
    return [g for g in request["guests"] if g["status"] == "active"]


@pytest.mark.parametrize("seed,count", CASES)
def test_synthetic_wedding_is_valid_fully_seated_and_within_capacity(seed, count):
    request = make_request(seed, count)
    validate_request(request)
    validate_request_semantics(request)

    result = optimize(request, generated_at=FIXED_TIME)

    validate_result(result)
    assert result["status"] == "completed"
    assert result["metrics"]["assignedCount"] == len(active(request))
    capacity = {t["id"]: t["capacity"] for t in request["venue"]["tables"]}
    load = {}
    for a in result["assignments"]:
        load[a["tableId"]] = load.get(a["tableId"], 0) + 1
    assert all(load[t] <= capacity[t] for t in load)
    assert {a["guestId"] for a in result["assignments"]} == {g["id"] for g in active(request)}
    assert [v for v in result["violations"] if v["severity"] == "error"] == []


@pytest.mark.parametrize("seed,count", CASES)
def test_synthetic_wedding_keeps_its_quality_floor(seed, count):
    """Floors sit below what was measured (see PROGRESS.md) so they catch a broken scorer, not normal variation."""
    result = optimize(make_request(seed, count), generated_at=FIXED_TIME)
    soft = result["metrics"]["softPreferenceSatisfaction"]

    assert soft["familiesTogether"] >= 0.98  # 1.0 here; the rare split happens when the venue is 98 % full
    assert soft["couplesAndGuardiansTogether"] >= 0.98
    assert soft["spatial"] >= 0.5  # measured 0.61-0.86
    assert soft["dietaryGrouping"] >= 0.5  # measured 0.61-0.73
    assert soft["preferredCompanions"] >= 0.2  # measured 0.34-0.41; 1.0 is impossible, wishes outnumber free seats
    assert soft["keepTogether"] >= 0.5  # measured 0.5-1.0 (a single wish, so the value jumps)


def test_soft_wishes_are_mostly_met_across_many_seeds():
    values = [
        optimize(make_request(seed, 450))["metrics"]["softPreferenceSatisfaction"]["keepTogether"] for seed in range(1, 13)
    ]

    assert sum(values) / len(values) >= 0.7  # measured about 0.8; without seat holds it was about 0.7 at best


def test_a_nearly_full_venue_keeps_families_whole_before_honouring_wishes():
    """At 98 % full, wishes must not reserve seats: measured 1 split in 15 runs, and 5 with reservations always on."""
    splits = sum(
        optimize(make_request(seed, 500))["metrics"]["softPreferenceSatisfaction"]["familiesTogether"] < 1
        for seed in range(1, 16)
    )

    assert splits <= 2


def test_same_input_in_any_order_gives_the_same_plan():
    request = make_request(7, 450)
    shuffled = copy.deepcopy(request)
    rng = random.Random(1)
    for key in ("guests", "constraints"):
        rng.shuffle(shuffled[key])
    rng.shuffle(shuffled["venue"]["tables"])

    first = optimize(request, generated_at=FIXED_TIME)
    second = optimize(shuffled, generated_at=FIXED_TIME)

    assert json.dumps(first, sort_keys=True) == json.dumps(second, sort_keys=True)


def test_generator_is_reproducible():
    assert json.dumps(make_request(7, 450)) == json.dumps(make_request(7, 450))
    assert json.dumps(make_request(7, 450)) != json.dumps(make_request(8, 450))


def test_optimize_stays_fast_enough_for_a_lambda_call():
    request = make_request(7, 500)
    start = time.perf_counter()
    optimize(request)
    elapsed = time.perf_counter() - start

    assert elapsed < 2.0  # measured about 0.04 s locally; the loose bound only catches an accidental O(n^3)
