"""S3-backed OptimizationExecutionInput handling."""

import hashlib
import io
import json

import pytest

import app.handler as lambda_handler
from app.handler import InvalidOptimizationRequest, SnapshotLoadFailure, handler
from tests.events import FakeContext


class FakeS3:
    def __init__(self, body: bytes, *, fail: Exception | None = None):
        self.body = body
        self.fail = fail
        self.calls = []

    def get_object(self, **kwargs):
        self.calls.append(kwargs)
        if self.fail:
            raise self.fail
        return {"Body": io.BytesIO(self.body), "ContentLength": len(self.body)}


def execution_input(request: dict, body: bytes, *, version_id: str | None = None) -> dict:
    snapshot = {
        "bucket": "shaadise-app-test-ap-south-1",
        "key": "events/event-1/snapshots/run-1.json",
        "sha256": hashlib.sha256(body).hexdigest(),
    }
    if version_id:
        snapshot["versionId"] = version_id
    return {
        "schemaVersion": "1.0",
        "optimizationRunId": request["optimizationRunId"],
        "eventId": request["eventId"],
        "snapshot": snapshot,
    }


def test_s3_execution_input_loads_and_runs_optimizer(valid_request, monkeypatch):
    body = json.dumps(valid_request, separators=(",", ":")).encode()
    s3 = FakeS3(body)
    monkeypatch.setattr(lambda_handler, "_get_s3_client", lambda: s3)

    result = handler(execution_input(valid_request, body), FakeContext())

    assert result["status"] == "completed"
    assert result["optimizationRunId"] == valid_request["optimizationRunId"]
    assert s3.calls[0]["Bucket"] == "shaadise-app-test-ap-south-1"
    assert s3.calls[0]["Key"].endswith("run-1.json")


def test_versioned_snapshot_requests_exact_s3_version(valid_request, monkeypatch):
    body = json.dumps(valid_request).encode()
    s3 = FakeS3(body)
    monkeypatch.setattr(lambda_handler, "_get_s3_client", lambda: s3)

    handler(execution_input(valid_request, body, version_id="version-123"), FakeContext())

    assert s3.calls == [{
        "Bucket": "shaadise-app-test-ap-south-1",
        "Key": "events/event-1/snapshots/run-1.json",
        "VersionId": "version-123",
    }]


def test_checksum_mismatch_is_rejected_before_optimization(valid_request, monkeypatch):
    body = json.dumps(valid_request).encode()
    s3 = FakeS3(body)
    envelope = execution_input(valid_request, body)
    envelope["snapshot"]["sha256"] = "0" * 64
    monkeypatch.setattr(lambda_handler, "_get_s3_client", lambda: s3)

    with pytest.raises(InvalidOptimizationRequest, match="checksum"):
        handler(envelope, FakeContext())


@pytest.mark.parametrize("identity", ["eventId", "optimizationRunId"])
def test_snapshot_identity_must_match_execution_envelope(valid_request, monkeypatch, identity):
    body = json.dumps(valid_request).encode()
    s3 = FakeS3(body)
    envelope = execution_input(valid_request, body)
    envelope[identity] = "90000000-0000-4000-8000-000000000999"
    monkeypatch.setattr(lambda_handler, "_get_s3_client", lambda: s3)

    with pytest.raises(InvalidOptimizationRequest, match="does not match"):
        handler(envelope, FakeContext())


def test_oversized_snapshot_is_rejected_without_reading_body(valid_request, monkeypatch):
    body = b"{}"
    s3 = FakeS3(body)
    original_get_object = s3.get_object

    def too_large(**kwargs):
        s3.calls.append(kwargs)
        return {"Body": io.BytesIO(body), "ContentLength": lambda_handler._MAX_SNAPSHOT_BYTES + 1}

    monkeypatch.setattr(lambda_handler, "_get_s3_client", lambda: s3)
    monkeypatch.setattr(s3, "get_object", too_large)

    with pytest.raises(InvalidOptimizationRequest, match="exceeds"):
        handler(execution_input(valid_request, body), FakeContext())


def test_invalid_json_snapshot_is_rejected(valid_request, monkeypatch):
    body = b"{not valid json"
    s3 = FakeS3(body)
    monkeypatch.setattr(lambda_handler, "_get_s3_client", lambda: s3)

    with pytest.raises(InvalidOptimizationRequest, match="valid UTF-8 JSON"):
        handler(execution_input(valid_request, body), FakeContext())


def test_s3_read_failure_has_a_retryable_named_error(valid_request, monkeypatch):
    body = json.dumps(valid_request).encode()
    s3 = FakeS3(body, fail=RuntimeError("synthetic S3 outage"))
    monkeypatch.setattr(lambda_handler, "_get_s3_client", lambda: s3)

    with pytest.raises(SnapshotLoadFailure):
        handler(execution_input(valid_request, body), FakeContext())


def test_malformed_execution_envelope_is_rejected_before_s3(valid_request, monkeypatch):
    body = json.dumps(valid_request).encode()
    s3 = FakeS3(body)
    envelope = execution_input(valid_request, body)
    envelope["snapshot"]["sha256"] = "not-a-sha256"
    monkeypatch.setattr(lambda_handler, "_get_s3_client", lambda: s3)

    with pytest.raises(InvalidOptimizationRequest):
        handler(envelope, FakeContext())

    assert s3.calls == []
