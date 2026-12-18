"""Step 7: soft preferences, objectiveWeights and the satisfaction metrics."""

from tests.test_constraints import constraint, cid, with_constraints
from tests.test_families import build, check_invariants, codes, gid, guest, run, seats, table, tid
from tests.test_locks import assignment, with_existing
from tests.test_spatial import ENTRANCE_RIGHT, row_tables, spatial, table_at, venue


def singles(count, **attrs):
    people = [guest(n, f"F{n}") for n in range(1, count + 1)]
    for person in people:
        person.update(attrs)
    return people


def soft(result):
    return result["metrics"]["softPreferenceSatisfaction"]


def violations_of(result, code):
    return [v for v in result["violations"] if v["code"] == code]


def with_weights(request, weights):
    request = dict(request)
    request["objectiveWeights"] = weights
    return request


def pull_setup(base_request):
    """Family A (3) only fits table 2. Table 1 (2 seats) is the tightest fit for the single guest 4."""
    guests = [guest(1, "A"), guest(2, "A"), guest(3, "A"), guest(4, "B")]
    return build(base_request, guests, [table(1, 2), table(2, 6)])


# --- soft keep_together / keep_apart / companions ------------------------------------------------------------


def test_soft_keep_together_pulls_a_guest_to_the_partner_even_against_tight_packing(valid_request):
    base = pull_setup(valid_request)
    assert seats(run(base))[gid(4)] == tid(1)  # without a wish, tight packing puts guest 4 at table 1

    result = run(with_constraints(base, constraint(1, "keep_together", "guest", [gid(1), gid(4)], priority="prefer")))

    check_invariants(base, result)
    assert seats(result)[gid(4)] == seats(result)[gid(1)] == tid(2)
    assert result["status"] == "completed" and result["violations"] == []
    assert soft(result)["keepTogether"] == 1.0


def test_soft_keep_apart_separates_families_that_would_share_a_table(valid_request):
    guests = [guest(1, "A"), guest(2, "A"), guest(3, "B"), guest(4, "B")]
    base = build(valid_request, guests, [table(1, 4), table(2, 4)])
    assert seats(run(base))[gid(1)] == seats(run(base))[gid(3)]

    result = run(with_constraints(base, constraint(1, "keep_apart", "family_group", ["A", "B"], priority="prefer")))

    assert seats(result)[gid(1)] != seats(result)[gid(3)]
    assert result["violations"] == [] and soft(result)["keepApart"] == 1.0


def test_an_impossible_soft_wish_is_a_compromise_not_a_failure(valid_request):
    base = build(valid_request, singles(5), [table(1, 4), table(2, 4)])
    wish = constraint(1, "keep_together", "family_group", [f"F{n}" for n in range(1, 6)], priority="low")

    result = run(with_constraints(base, wish))

    assert result["status"] == "completed"
    assert [v["severity"] for v in violations_of(result, "CONSTRAINT_NOT_MET")] == ["compromise"]
    assert soft(result)["keepTogether"] == 0.8  # 4 of the 5 guests share the best table


def test_preferred_companions_sit_together_whichever_side_declares_the_wish(valid_request):
    base = pull_setup(valid_request)
    for declaring, other in ((4, 1), (1, 4)):  # the wish is mutual, so one declaration is enough
        request = copy_with_wish(base, declaring, other)
        result = run(request)
        assert seats(result)[gid(4)] == seats(result)[gid(1)] == tid(2), declaring
        assert soft(result)["preferredCompanions"] > 0.0


def copy_with_wish(request, declaring, other):
    import copy

    request = copy.deepcopy(request)
    for g in request["guests"]:
        if g["id"] == gid(declaring):
            g["preferredCompanionIds"] = [gid(other)]
    validate_after(request)
    return request


def validate_after(request):
    from app.core.contracts import validate_request

    validate_request(request)


# --- dietary grouping and age preference ---------------------------------------------------------------------


def interleaved(base_request, attribute, values):
    """Eight single-person families whose attribute alternates, so tight packing mixes them."""
    guests = singles(8)
    for index, g in enumerate(guests):
        g[attribute] = values[index % len(values)]
    return build(base_request, guests, [table(1, 4), table(2, 4)])


def tables_by_attribute(request, result, attribute):
    out = {}
    for g in request["guests"]:
        out.setdefault(g[attribute], set()).add(seats(result)[g["id"]])
    return out


def test_dietary_grouping_seats_each_diet_together(valid_request):
    base = interleaved(valid_request, "dietaryPreference", ["jain", "vegetarian"])
    baseline = tables_by_attribute(base, run(base), "dietaryPreference")
    assert len(baseline["jain"]) > 1  # tight packing mixes the diets

    everyone = [gid(n) for n in range(1, 9)]
    request = with_constraints(base, constraint(1, "dietary_grouping", "guest", everyone, priority="prefer"))
    result = run(request)

    check_invariants(request, result)
    assert all(len(tables) == 1 for tables in tables_by_attribute(request, result, "dietaryPreference").values())
    assert soft(result)["dietaryGrouping"] == 1.0 and result["violations"] == []


def test_dietary_separation_mode_keeps_different_diets_apart(valid_request):
    base = interleaved(valid_request, "dietaryPreference", ["vegetarian", "non_vegetarian"])
    everyone = [gid(n) for n in range(1, 9)]
    rule = constraint(1, "dietary_grouping", "guest", everyone, priority="prefer")
    rule["parameters"] = {"mode": "separate"}

    request = with_constraints(base, rule)
    result = run(request)

    by_table = {}
    for g in request["guests"]:
        by_table.setdefault(seats(result)[g["id"]], set()).add(g["dietaryPreference"])
    assert all(len(diets) == 1 for diets in by_table.values())
    assert soft(result)["dietaryGrouping"] == 1.0


def test_separate_mode_pulls_mixed_diets_apart_where_together_mode_would_not_mind(valid_request):
    guests = singles(4)
    for g in guests[:2]:
        g["dietaryPreference"] = "vegetarian"
    for g in guests[2:]:
        g["dietaryPreference"] = "non_vegetarian"
    base = build(valid_request, guests, [table(1, 4), table(2, 4)])
    everyone = [gid(n) for n in range(1, 5)]
    mixed = run(with_constraints(base, constraint(1, "dietary_grouping", "guest", everyone, priority="prefer")))
    assert len(set(seats(mixed).values())) == 1  # each diet is "together" even at one shared table

    rule = constraint(1, "dietary_grouping", "guest", everyone, priority="prefer")
    rule["parameters"] = {"mode": "separate"}
    result = run(with_constraints(base, rule))

    assert seats(result)[gid(1)] == seats(result)[gid(2)] != seats(result)[gid(3)] == seats(result)[gid(4)]
    assert soft(result)["dietaryGrouping"] == 1.0


def test_age_preference_groups_children_with_children(valid_request):
    base = interleaved(valid_request, "ageGroup", ["child", "adult"])
    everyone = [gid(n) for n in range(1, 9)]
    request = with_constraints(base, constraint(1, "age_preference", "guest", everyone, priority="prefer"))

    result = run(request)

    assert all(len(tables) == 1 for tables in tables_by_attribute(request, result, "ageGroup").values())
    assert soft(result)["agePreference"] == 1.0


def test_a_must_grouping_that_cannot_be_met_is_an_error_a_prefer_is_only_a_number(valid_request):
    # Three Jain guests could share one table of three, but locked guests leave only 1 + 2 free seats.
    guests = singles(6)
    for g in guests[:3]:
        g["dietaryPreference"] = "jain"
    base = build(valid_request, guests, [table(1, 3), table(2, 3)])
    held = (assignment(4, 1, locked=True), assignment(5, 1, locked=True), assignment(6, 2, locked=True))
    jain = [gid(1), gid(2), gid(3)]

    must = run(with_existing(with_constraints(base, constraint(1, "dietary_grouping", "guest", jain, priority="must")), *held))
    prefer = run(with_existing(with_constraints(base, constraint(1, "dietary_grouping", "guest", jain, priority="prefer")), *held))

    [error] = violations_of(must, "CONSTRAINT_VIOLATED")
    assert error["severity"] == "error" and "56 % satisfied" in error["message"]
    assert must["status"] == "infeasible"
    assert prefer["status"] == "completed" and prefer["violations"] == []
    assert soft(prefer)["dietaryGrouping"] == 0.5556


def test_a_group_larger_than_a_table_is_judged_against_the_best_packing_not_one_table(valid_request):
    guests = singles(6)
    for g in guests:
        g["dietaryPreference"] = "jain"
    base = build(valid_request, guests, [table(1, 4), table(2, 4)])
    everyone = [gid(n) for n in range(1, 7)]

    from collections import Counter

    prefer = run(with_constraints(base, constraint(1, "dietary_grouping", "guest", everyone, priority="prefer")))
    must = run(with_constraints(base, constraint(1, "dietary_grouping", "guest", everyone, priority="must")))

    assert sorted(Counter(seats(prefer).values()).values()) == [2, 4]  # 4 + 2 is the best possible
    assert soft(prefer)["dietaryGrouping"] == 1.0 and prefer["violations"] == []
    assert must["status"] == "completed" and must["violations"] == []  # a must that is as good as it can be is met
    assert "dietaryGrouping" not in must["metrics"].get("softPreferenceSatisfaction", {})  # must rules are not "soft"


# --- objectiveWeights ---------------------------------------------------------------------------------------


def weights_setup(valid_request):
    """Guest 4 wants the entrance (table 4) but also wants to sit with guest 1, who is locked at table 1."""
    guests = [guest(1, "A"), guest(2, "A"), guest(3, "A"), guest(4, "C")]
    guests[3]["preferredCompanionIds"] = [gid(1)]
    base = venue(valid_request, guests, [table_at(1, 4, 4, 10), table_at(4, 4, 22, 10)], [ENTRANCE_RIGHT])
    base = with_constraints(base, spatial(1, "near_entrance", "guest", [gid(4)]))
    return with_existing(base, assignment(1, 1, locked=True), assignment(2, 1, locked=True), assignment(3, 1, locked=True))


def test_objective_weights_decide_between_conflicting_wishes(valid_request):
    request = weights_setup(valid_request)

    default = run(request)
    spatial_first = run(with_weights(request, {"spatial": 3}))
    no_grouping = run(with_weights(request, {"grouping": 0}))
    no_spatial = run(with_weights(request, {"spatial": 0}))

    assert seats(default)[gid(4)] == tid(1)  # the companion wish (2.0) beats the entrance wish (about 1.96 vs 2.46)
    assert seats(spatial_first)[gid(4)] == tid(4)
    assert seats(no_grouping)[gid(4)] == tid(4)
    assert seats(no_spatial)[gid(4)] == tid(1)
    assert any("objectiveWeights used: spatial=3" in line for line in spatial_first["explanations"])


def test_unknown_objective_weight_keys_are_ignored_and_listed(valid_request):
    result = run(with_weights(pull_setup(valid_request), {"grouping": 2, "vibes": 5}))

    assert any("Ignored unknown objectiveWeights key(s): vibes" in line for line in result["explanations"])
    assert any("objectiveWeights used: grouping=2" in line for line in result["explanations"])


# --- the satisfaction metric ---------------------------------------------------------------------------------


def test_fixture_reports_its_satisfaction_numbers(valid_request):
    result = run(valid_request)

    assert soft(result) == {
        "couplesAndGuardiansTogether": 1.0,
        "familiesTogether": 1.0,
        "keepApart": 1.0,
        "spatial": 1.0,
    }
    assert all(0.0 <= value <= 1.0 for value in soft(result).values())


def test_split_families_lower_the_family_score_but_not_the_couple_score(valid_request):
    guests = [guest(1, "A", spouse=2), guest(2, "A", spouse=1)] + [guest(n, "A") for n in (3, 4, 5, 6)]
    request = build(valid_request, guests, [table(1, 3), table(2, 3)])

    result = run(request)

    assert soft(result)["familiesTogether"] == 0.0
    assert soft(result)["couplesAndGuardiansTogether"] == 1.0
    assert codes(result).count("FAMILY_SPLIT") == 1


def test_no_wishes_means_no_invented_scores(valid_request):
    request = build(valid_request, singles(3), [table(1, 4)])

    assert "softPreferenceSatisfaction" not in run(request)["metrics"]  # singles: nothing to judge


# --- looking ahead -------------------------------------------------------------------------------------------


def test_a_soft_partner_still_finds_room_because_the_first_family_leaves_seats_free(valid_request):
    """Tight packing alone would fill table 1 (3 seats) with the first family and strand its partner."""
    guests = [guest(1, "A"), guest(2, "A"), guest(3, "B"), guest(4, "B")]
    base = build(valid_request, guests, [table(1, 4), table(2, 3), table(3, 3)])
    assert seats(run(base))[gid(1)] != seats(run(base))[gid(3)]  # no wish: family A takes the tightest fit

    request = with_constraints(base, constraint(1, "keep_together", "family_group", ["A", "B"], priority="prefer"))
    result = run(request)

    assert seats(result)[gid(1)] == seats(result)[gid(3)] == tid(1)
    assert soft(result)["keepTogether"] == 1.0 and result["violations"] == []


def test_zero_grouping_weight_switches_the_lookahead_off_too(valid_request):
    guests = [guest(1, "A"), guest(2, "A"), guest(3, "B"), guest(4, "B")]
    base = build(valid_request, guests, [table(1, 4), table(2, 3), table(3, 3)])
    request = with_constraints(base, constraint(1, "keep_together", "family_group", ["A", "B"], priority="prefer"))

    result = run(with_weights(request, {"grouping": 0}))

    assert seats(result)[gid(1)] != seats(result)[gid(3)]
    assert [v["code"] for v in result["violations"]] == ["CONSTRAINT_NOT_MET"]  # still reported, just not optimised


# --- seat holds (the part that protects a half-seated wish from strangers) -------------------------------------


def test_half_seated_soft_rules_hold_the_seats_their_missing_members_need(valid_request):
    from app.constraints.resolve import resolve_constraints
    from app.solver.prefs import SoftPrefs

    guests = [guest(1, "A"), guest(2, "A"), guest(3, "B"), guest(4, "B")]
    request = with_constraints(
        build(valid_request, guests, [table(1, 4), table(2, 4)]),
        constraint(1, "keep_together", "family_group", ["A", "B"], priority="prefer"),
    )
    resolved = resolve_constraints(request["guests"], request["constraints"])
    prefs = SoftPrefs(request["guests"], list(resolved.applied), {}, max_capacity=4)

    assert prefs.holds({}) == {}  # nobody seated yet: nothing to protect
    assert prefs.holds({gid(1): tid(1), gid(2): tid(1)}) == {tid(1): [(frozenset({gid(3), gid(4)}), 2, 3.0)]}
    assert prefs.holds({n: tid(1) for n in map(gid, (1, 2, 3, 4))}) == {}  # complete: nothing left to hold
    assert prefs.reserve([gid(1), gid(2)], {}) == (2, 3.0)  # the first family leaves room for its partner
    assert prefs.reserve([gid(1), gid(2)], {gid(3): tid(2)}) == (0, 0.0)  # partner already seated: cost() takes over
