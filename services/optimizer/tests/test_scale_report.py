"""The scale report must notice what it claims to check."""

from __future__ import annotations

from tools import scale_report, verify_workflow
from tools.synthetic import make_request


def test_repeated_and_shuffled_runs_give_the_same_checked_answer():
    request = make_request(7, 150)
    report = scale_report.measure(request, repeats=3)
    assert report["identical"]
    assert report["problems"] == []
    assert report["seated"] == report["active"] == sum(g["status"] == "active" for g in request["guests"])
    assert report["over capacity"] == 0


def test_the_comparison_ignores_the_timestamp_and_nothing_else():
    first, _ = verify_workflow.invoke_like_workflow(make_request(7, 150))
    later = {**first, "generatedAt": "2030-01-01T00:00:00Z"}
    other = {**first, "assignments": first["assignments"][1:]}
    assert scale_report.canonical(first) == scale_report.canonical(later)
    assert scale_report.canonical(first) != scale_report.canonical(other)


def test_the_data_description_counts_the_request():
    request = make_request(7, 150)
    facts = scale_report.describe(request)
    assert facts["guests"] == 150
    assert facts["cancelled"] == sum(g["status"] == "cancelled" for g in request["guests"])
    assert facts["families"] == len({g["familyGroupId"] for g in request["guests"]})
