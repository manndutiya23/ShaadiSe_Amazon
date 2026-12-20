"""The optimizer must validate against the canonical shared JSON Schemas."""

import pytest

from app.core.contracts import (
    ContractValidationError,
    loaded_schema_ids,
    schema_info,
    validate_against,
    validate_request,
    validate_result,
)
from tests.conftest import SHARED_FIXTURES, load_json

SCHEMA_BASE = "https://shaadise.dev/schemas/"


def test_every_canonical_schema_loads():
    ids = loaded_schema_ids()
    assert len(ids) == schema_info().count  # one id per file, so none is lost or duplicated
    assert SCHEMA_BASE + "optimization-request.schema.json" in ids
    assert SCHEMA_BASE + "optimization-result.schema.json" in ids


@pytest.mark.parametrize(
    "fixture_name, schema_name",
    [
        ("guest.valid.json", "guest"),
        ("optimizer-guest.valid.json", "optimizer-guest"),
        ("venue.valid.json", "venue"),
        ("constraint.valid.json", "seating-constraint"),
    ],
)
def test_shared_contract_fixtures_match_their_schemas(fixture_name, schema_name):
    validate_against(f"{SCHEMA_BASE}{schema_name}.schema.json", load_json(SHARED_FIXTURES / fixture_name))


def test_synthetic_request_fixture_is_valid(valid_request):
    validate_request(valid_request)


def _violations(payload):
    with pytest.raises(ContractValidationError) as info:
        validate_request(payload)
    return info.value


def test_numeric_age_is_rejected(valid_request):
    valid_request["guests"][0]["age"] = 34
    error = _violations(valid_request)
    assert any(d["path"] == "/guests/0" and d["rule"] == "additionalProperties" for d in error.details)


def test_missing_required_field_is_rejected(valid_request):
    del valid_request["venue"]
    error = _violations(valid_request)
    assert any(d["rule"] == "required" and "venue" in d["message"] for d in error.details)


def test_wrong_schema_version_is_rejected(valid_request):
    valid_request["schemaVersion"] = "2.0"
    assert any(d["path"] == "/schemaVersion" for d in _violations(valid_request).details)


def test_bad_uuid_is_rejected(valid_request):
    valid_request["eventId"] = "not-a-uuid"
    assert any(d["path"] == "/eventId" and d["rule"] == "format" for d in _violations(valid_request).details)


def test_bad_date_time_is_rejected(valid_request):
    valid_request["venue"]["createdAt"] = "17/12/2026"
    assert any(d["path"] == "/venue/createdAt" for d in _violations(valid_request).details)


def test_unknown_enum_and_extra_top_level_property_are_rejected(valid_request):
    valid_request["mode"] = "astrology"
    valid_request["extra"] = True
    paths = {d["path"] for d in _violations(valid_request).details}
    assert "/mode" in paths and "/" in paths


def test_empty_guest_list_is_rejected(valid_request):
    valid_request["guests"] = []
    assert any(d["path"] == "/guests" for d in _violations(valid_request).details)


def test_error_details_do_not_echo_submitted_values(valid_request):
    valid_request["guests"][0]["ageGroup"] = "SECRET-VALUE-123"
    error = _violations(valid_request)
    assert "SECRET-VALUE-123" not in repr(error.details)


def test_result_validator_accepts_minimal_and_rejects_bad_result():
    good = {
        "schemaVersion": "1.0",
        "optimizationRunId": "80000000-0000-4000-8000-000000000001",
        "eventId": "20000000-0000-4000-8000-000000000001",
        "status": "completed",
        "assignments": [],
        "violations": [],
        "explanations": [],
        "changedGuestIds": [],
        "generatedAt": "2026-12-17T10:00:00Z",
    }
    validate_result(good)

    bad = dict(good, status="maybe", metrics={"assignedCount": -1})
    paths = {d["path"] for d in _result_errors(bad).details}
    assert "/status" in paths and "/metrics/assignedCount" in paths


def _result_errors(payload):
    with pytest.raises(ContractValidationError) as info:
        validate_result(payload)
    return info.value
