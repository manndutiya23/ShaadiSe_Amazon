"""Optimizer entry point.

The optimizer is deterministic, has no database/network access and never publishes:
it takes an already validated OptimizationRequest dict and returns an OptimizationResult
dict (a proposal only). Persisting or publishing is done by Node-owned workflow logic.

Current capability (Step 7): capacity-respecting, unique, deterministic table assignment that
keeps families, couples and guardians together where capacity allows, enforces hard keep_together /
keep_apart / mustNotSitWith rules, detects conflicts, preserves locked assignments, keeps valid
existing assignments (targeted re-optimization), scores tables from the venue geometry (near
entrance/stage, away from the dance floor, nearby families, blocked areas), and reports every split,
unmet constraint and changed guest. Soft preferences (soft keep_together/keep_apart, preferred companions,
dietary and age grouping) and objectiveWeights steer table choice and are reported as satisfaction metrics.
"""

from __future__ import annotations

import copy
from collections import Counter
from datetime import datetime, timezone
from typing import Any

from app.constraints.evaluate import evaluate
from app.constraints.resolve import resolve_constraints
from app.solver.assign import assign_guests, natural_key
from app.solver.existing import plan_fixed
from app.solver.groups import build_blocks, build_units
from app.solver.prefs import SoftPrefs
from app.solver.scoring import Scorer, parse_weights
from app.solver.spatial import SpatialModel


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _base(request: dict[str, Any], generated_at: str | None) -> dict[str, Any]:
    return {
        "schemaVersion": "1.0",
        "optimizationRunId": request["optimizationRunId"],
        "eventId": request["eventId"],
        "assignments": [],
        "violations": [],
        "explanations": [],
        "changedGuestIds": [],
        "generatedAt": generated_at or utc_now_iso(),
    }


def _family_split_reports(
    guests: list[dict[str, Any]], seat_of: dict[str, str], tables: list[dict[str, Any]]
) -> list[tuple[str, list[str], list[str], list[int]]]:
    """Families seated at more than one table: (family id, guest ids, table ids, group sizes)."""
    table_order = {t["id"]: i for i, t in enumerate(sorted(tables, key=lambda t: (natural_key(t["label"]), t["id"])))}
    by_family: dict[str, list[str]] = {}
    for guest in guests:
        if guest["id"] in seat_of:
            by_family.setdefault(guest["familyGroupId"], []).append(guest["id"])

    reports = []
    for family_id in sorted(by_family):
        members = sorted(by_family[family_id])
        per_table = Counter(seat_of[g] for g in members)
        if len(per_table) > 1:
            table_ids = sorted(per_table, key=lambda t: table_order[t])
            sizes = sorted(per_table.values(), reverse=True)
            reports.append((family_id, members, table_ids, sizes))
    return reports


def _structural_scores(active: list[dict[str, Any]], seat_of: dict[str, str]) -> dict[str, float]:
    """Share of families and of couple/guardian groups (size 2 or more) that sit together at one table."""
    scores: dict[str, float] = {}
    families: dict[str, list[str]] = {}
    for guest in active:
        families.setdefault(guest["familyGroupId"], []).append(guest["id"])
    for name, groups in (
        ("familiesTogether", [tuple(m) for m in families.values()]),
        ("couplesAndGuardiansTogether", [u.guest_ids for u in build_units(active)]),
    ):
        judged = [g for g in groups if len(g) > 1 and any(m in seat_of for m in g)]
        if judged:
            together = sum(1 for g in judged if all(m in seat_of for m in g) and len({seat_of[m] for m in g}) == 1)
            scores[name] = round(together / len(judged), 4)
    return scores


def optimize(request: dict[str, Any], *, generated_at: str | None = None, keep_unlocked: bool = True) -> dict[str, Any]:
    """Return a proposal for ``request``.

    ``generated_at`` exists so tests can pin the only non-deterministic field.
    ``keep_unlocked=False`` would let unlocked existing assignments be reshuffled; no API field requests it yet
    (open question for Mann), so the endpoint always uses the default of keeping valid existing assignments.
    """
    result = _base(request, generated_at)

    guests = request["guests"]
    tables = request["venue"]["tables"]
    existing = request["existingAssignments"]
    active = [g for g in guests if g["status"] == "active"]

    resolved = resolve_constraints(guests, request["constraints"])
    blocks = build_blocks(active, [(r.id, r.members) for r in resolved.keep_together_hard], resolved.apart)
    rejected = set(blocks.rejected_constraint_ids)
    weights = parse_weights(request.get("objectiveWeights"))
    spatial = SpatialModel(
        request["venue"],
        resolved.applied,
        spatial_weight=weights.values.get("spatial", 1.0),
        proximity_weight=weights.values.get("proximity", 1.0),
    )
    prefs = SoftPrefs(
        active,
        [r for r in resolved.applied if not r.spatial],
        weights.values,
        max_capacity=max((t["capacity"] for t in tables), default=1),
    )
    scorer = Scorer(spatial, prefs)
    plan = plan_fixed(
        existing,
        guests,
        tables,
        resolved.apart,
        [r.members for r in resolved.keep_together_hard if r.id not in rejected],
        keep_unlocked=keep_unlocked,
        unusable=spatial.unusable,
    )
    placement = assign_guests(guests, tables, blocks.units, resolved.apart, fixed=plan.fixed, scorer=scorer)
    seat_of = dict(placement.pairs)
    table_order = {t["id"]: i for i, t in enumerate(sorted(tables, key=lambda t: (natural_key(t["label"]), t["id"])))}

    # Fixed guests keep their original record (source, lock flag, chair); everyone else is a new optimizer seat.
    result["assignments"] = [
        copy.deepcopy(plan.records[guest_id])
        if guest_id in plan.records
        else {"guestId": guest_id, "tableId": table_id, "locked": False, "source": "optimizer"}
        for guest_id, table_id in placement.pairs
    ]
    before = {a["guestId"]: a["tableId"] for a in existing}
    result["changedGuestIds"] = sorted(
        {g for g, t in seat_of.items() if before.get(g) != t} | {g for g in before if g not in seat_of}
    )

    cancelled = len(guests) - len(active)
    tables_used = len(set(seat_of.values()))
    family_ids = {g["familyGroupId"] for g in active}
    split_reports = _family_split_reports(active, seat_of, tables)
    description_of = {r.id: r.description for r in resolved.applied}
    violations: list[dict[str, Any]] = result["violations"]

    satisfaction = prefs.category_scores(seat_of)
    spatial_scores = spatial.soft_scores(seat_of)
    if spatial_scores:
        satisfaction["spatial"] = round(sum(spatial_scores) / len(spatial_scores), 4)
    structural = _structural_scores(active, seat_of)
    satisfaction.update(structural)
    result["metrics"] = {
        "assignedCount": len(seat_of),
        "unassignedCount": len(placement.unassigned),
        "tablesUsed": tables_used,
    }
    if satisfaction:
        result["metrics"]["softPreferenceSatisfaction"] = dict(sorted(satisfaction.items()))

    explanations = [
        f"Placed {len(seat_of)} of {len(active)} active guests at {tables_used} of {len(tables)} tables, "
        "never above table capacity.",
        f"{len(family_ids) - len(split_reports)} of {len(family_ids)} families are seated at a single table. "
        "Couples and guardians with their dependants are kept together whenever one table has room.",
    ]

    if existing:
        kept_locked = len(plan.locked)
        kept_unlocked = len(plan.fixed) - kept_locked
        explanations.append(
            f"Kept {kept_locked} locked and {kept_unlocked} unlocked existing assignment(s) unchanged. "
            f"{len(result['changedGuestIds'])} guest(s) changed (newly seated, moved or released)."
        )
        reasons = Counter(plan.released.values())
        labels = {
            "cancelled": "Released the seat(s) of {n} cancelled guest(s).",
            "unknown": "Dropped {n} existing assignment(s) for guests that are not in this request.",
            "table_missing": "{n} existing assignment(s) pointed to a table that is no longer in the venue.",
            "capacity": "Moved {n} guest(s) because their table is over capacity.",
            "apart": "Moved {n} guest(s) to respect a must-not-sit-together rule.",
            "keep_together": "Moved {n} guest(s) to satisfy a hard keep-together constraint.",
            "blocked_table": "Moved {n} guest(s) away from a table that overlaps a blocked area.",
            "locked_over_capacity": "Released {n} locked guest(s) because more were locked to a table than it has seats.",
            "reshuffle": "Re-optimized {n} unlocked guest(s).",
        }
        for reason in sorted(reasons):
            explanations.append(labels[reason].format(n=reasons[reason]))
    violations.extend(plan.violations)

    # Hard constraints that clash with must-not-sit-together rules were not applied.
    for constraint_id in blocks.rejected_constraint_ids:
        text = description_of[constraint_id]
        violations.append(
            {
                "constraintId": constraint_id,
                "severity": "error",
                "code": "CONSTRAINT_CONFLICT",
                "message": f"Constraint '{text}' conflicts with a must-not-sit-together rule, so it was not applied.",
            }
        )
        explanations.append(
            f"Constraint '{text}' cannot be met: some of its guests must not sit with each other. "
            "The must-not-sit-together rule was kept. Alternatives: change one of the two rules to 'prefer', "
            "or remove one of them."
        )

    evaluated = evaluate(resolved, seat_of, table_order, rejected)
    violations.extend(evaluated)
    for violation in evaluated:
        if violation["code"] in ("CONSTRAINT_VIOLATED", "MUST_NOT_SIT_WITH_VIOLATED"):
            explanations.append(
                f"{violation['message']} Alternatives: lower its priority to 'prefer', add table capacity, "
                "or unlock or move the guests involved."
            )

    for item, why in spatial.skipped:
        violations.append(
            {
                "constraintId": item.id,
                "severity": "warning",
                "code": "CONSTRAINT_TARGET_UNKNOWN" if why == "unknown_target" else "CONSTRAINT_TARGET_MISSING",
                "message": f"Constraint '{item.description}' was not applied: "
                + (
                    "its target object is not in the venue."
                    if why == "unknown_target"
                    else "the venue has no object of the type it refers to."
                ),
            }
        )
    must_groupings = prefs.evaluate_must(seat_of, table_order)
    violations.extend(must_groupings)
    for violation in must_groupings:
        explanations.append(
            f"{violation['message']} Alternatives: lower its priority to 'prefer', add table capacity, "
            "or unlock or move the guests involved."
        )
    spatial_violations = spatial.evaluate(seat_of, table_order)
    violations.extend(spatial_violations)
    for violation in spatial_violations:
        if violation["code"] == "CONSTRAINT_VIOLATED":
            explanations.append(
                f"{violation['message']} Alternatives: lower its priority to 'prefer', free seats at tables closer "
                "to the target, or unlock the guests involved."
            )
    if spatial.obstructed:
        labels = {t["id"]: t["label"] for t in tables}
        listing = ", ".join(labels[t] for t in sorted(spatial.obstructed, key=lambda t: table_order[t]))
        seated_there = sorted(g for g, t in seat_of.items() if t in spatial.obstructed)
        violations.append(
            {
                "severity": "error" if seated_there else "warning",
                "code": "TABLE_IN_BLOCKED_AREA",
                "message": f"{len(spatial.obstructed)} table(s) overlap a blocked area (no-placement zone, walkway, "
                "pillar, entrance or exit)" + (" and still hold locked guests." if seated_there else ", so no new guests were seated there."),
                "affectedGuestIds": seated_there,
                "affectedTableIds": sorted(spatial.obstructed, key=lambda t: table_order[t]),
            }
        )
        explanations.append(
            f"Tables not used because they overlap a blocked area: {listing}. Tables were not moved; "
            "fix the layout to use them."
        )

    for constraint, reason in resolved.not_applied:
        if reason == "subject":
            violations.append(
                {
                    "constraintId": constraint["id"],
                    "severity": "warning",
                    "code": "CONSTRAINT_NOT_APPLIED",
                    "message": f"Constraint '{constraint['description']}' uses relationship_group subjects, "
                    "which are not supported yet.",
                }
            )
    unsupported_types = Counter(c["type"] for c, reason in resolved.not_applied if reason == "type")

    social = [r for r in resolved.applied if r.type in ("keep_together", "keep_apart")]
    hard_count = sum(1 for r in social if r.hard)
    enforced = hard_count - len(blocks.rejected_constraint_ids)
    if social or resolved.must_not_sit_pairs:
        explanations.append(
            f"Enforced {enforced} hard constraint(s) and {len(resolved.must_not_sit_pairs)} must-not-sit-with pair(s). "
            f"{len(social) - hard_count} soft constraint(s) steer table choice and are reported when unmet."
        )
    attribute_rules = [r for r in resolved.applied if r.type in ("dietary_grouping", "age_preference")]
    if attribute_rules or prefs.rules:
        wishes = sum(1 for r in prefs.rules if r.kind == "wish")
        explanations.append(
            f"Soft preferences scored: {len(attribute_rules)} dietary/age grouping constraint(s) and {wishes} "
            "preferred-companion wish(es). They steer table choice only and never override capacity, locks or hard rules."
        )
    if satisfaction:
        listing = ", ".join(f"{name} {round(100 * value)} %" for name, value in sorted(satisfaction.items()))
        explanations.append(f"Soft preference satisfaction: {listing}.")
    if weights.values or weights.unknown:
        used = ", ".join(f"{k}={v:g}" for k, v in sorted(weights.values.items())) or "none"
        extra = f" Ignored unknown objectiveWeights key(s): {', '.join(weights.unknown)}." if weights.unknown else ""
        explanations.append(f"objectiveWeights used: {used}.{extra}")
    if spatial.rules:
        explanations.append(
            f"Scored {len(spatial.rules)} spatial constraint(s) from the venue geometry: guests were placed at the "
            "tables with the lowest distance cost; 'must' ones weigh most and are reported as errors if unmet."
        )
    if unsupported_types:
        listing = ", ".join(f"{name} x{count}" for name, count in sorted(unsupported_types.items()))
        explanations.append(f"Not applied yet (soft-preference rules): {listing}.")
    if resolved.inactive_count:
        explanations.append(f"Ignored {resolved.inactive_count} constraint(s) that are not active.")

    for family_id, members, table_ids, sizes in split_reports:
        explanations.append(
            f"Family '{family_id}' ({len(members)} guests) is spread over {len(table_ids)} tables "
            f"({' + '.join(str(s) for s in sizes)}) because of table capacity, "
            "must-not-sit-together rules and keeping couples and guardian groups together."
        )
        violations.append(
            {
                "severity": "compromise",
                "code": "FAMILY_SPLIT",
                "message": f"Family '{family_id}' is seated at {len(table_ids)} tables.",
                "affectedGuestIds": members,
                "affectedTableIds": table_ids,
            }
        )

    loosened = set(blocks.loosened_units)
    for unit in sorted(build_units(active), key=lambda u: u.guest_ids):
        if len(unit) < 2:
            continue
        seated_tables = {seat_of[g] for g in unit.guest_ids if g in seat_of}
        unseated = [g for g in unit.guest_ids if g not in seat_of]
        if not seated_tables or (len(seated_tables) == 1 and not unseated):
            continue  # fully together, or fully unseated (reported as a capacity problem instead)
        why = (
            "a must-not-sit-together rule applies inside the group"
            if unit.guest_ids in loosened
            else "no single table could take the whole group (capacity, must-not-sit rules or locked seats)"
        )
        violations.append(
            {
                "severity": "warning",
                "code": "GROUP_SPLIT",
                "message": f"A couple or guardian group of {len(unit)} guests could not be seated together: {why}.",
                "affectedGuestIds": list(unit.guest_ids),
                "affectedTableIds": sorted(seated_tables, key=lambda t: table_order[t]),
            }
        )
        explanations.append(f"A couple or guardian group of {len(unit)} guests was separated because {why}.")

    if cancelled:
        explanations.append(f"Skipped {cancelled} cancelled guest(s).")
    result["explanations"] = explanations

    blocked = set(placement.blocked)
    short_of_seats = [g for g in placement.unassigned if g not in blocked]
    if blocked:
        violations.append(
            {
                "severity": "error",
                "code": "HARD_CONSTRAINT_UNSATISFIABLE",
                "message": f"{len(blocked)} guest(s) could not be seated: every table with free seats already holds "
                "someone they must not sit with. This heuristic found no valid seat for them.",
                "affectedGuestIds": sorted(blocked),
            }
        )
    if short_of_seats:
        violations.append(
            {
                "severity": "error",
                "code": "INSUFFICIENT_CAPACITY",
                "message": f"{len(short_of_seats)} active guest(s) could not be seated: "
                "total table capacity is too small.",
                "affectedGuestIds": short_of_seats,
            }
        )

    has_error = any(v["severity"] == "error" for v in violations)
    result["status"] = "infeasible" if (placement.unassigned or has_error) else "completed"
    return result
