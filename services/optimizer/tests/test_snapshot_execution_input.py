"""S3-reference Lambda input: checksum, namespace, schema and identity are verified before optimization."""

import copy
import hashlib
import json

import pytest

import app.handler as optimizer_handler
from app.handler import (
    InvalidOptimizationRequest,
    SnapshotLoadFailure,
    handler,
)
from app.core.contracts import validate_result
from tests.events import FakeContext


class FakeBody:
    def __init__(self, content: bytes):
        self.content = content

    def read(self, amount: int = -1) -> bytes:
        return self.content if amount < 0 else self.content[:amount]


class FakeS3:
    def __init__(self, response=None, error=None):
        self.response = response
        self.error = error
        self.calls = []

    def get_object(self, **kwargs):
        self.calls.append(kwargs)
        if self.error:
            raise self.error
        return self.response


def make_input(request, content=None, *, version_id=None, event_id=None, run_id=None, key=None):
    body = content if content is not None else json.dumps(request, separators=(",", ":")).encode("utf-8")
    selected_event_id = event_id or request["eventId"]
    selected_run_id = run_id or request["optimizationRunId"]
    snapshot = {
        "bucket": "shaadise-app-test-ap-south-1",
        "key": key or f"events/{selected_event_id}/snapshots/{selected_run_id}.json",
        "sha256": hashlib.sha256(body).hexdigest(),
    }
    if version_id is not None:
        snapshot["versionId"] = version_id
    return {
        "schemaVersion": "1.0",
        "optimizationRunId": selected_run_id,
        "eventId": selected_event_id,
        "snapshot": snapshot,
    }, body


def install_s3(monkeypatch, client):
    monkeypatch.setattr(optimizer_handler, "_get_s3_client", lambda: client)


def test_s3_execution_input_loads_and_runs_optimizer(valid_request, monkeypatch):
    envelope, body = make_input(valid_request)
    client = FakeS3({"ContentLength": len(body), "Body": FakeBody(body)})
    install_s3(monkeypatch, client)

    result = handler(envelope, FakeContext())

    validate_result(result)
    assert result["status"] == "completed"
    assert result["optimizationRunId"] == valid_request["optimizationRunId"]
    assert client.calls == [{"Bucket": envelope["snapshot"]["bucket"], "Key": envelope["snapshot"]["key"]}]


def test_versioned_s3_snapshot_uses_version_id(valid_request, monkeypatch):
    envelope, body = make_input(valid_request, version_id="object-version-123")
    client = FakeS3({"ContentLength": len(body), "Body": FakeBody(body)})
    install_s3(monkeypatch, client)

    result = handler(envelope, FakeContext())

    assert result["status"] == "completed"
    assert client.calls[0]["VersionId"] == "object-version-123"


def test_execution_input_must_match_canonical_schema(valid_request, monkeypatch):
    envelope, body = make_input(valid_request)
    del envelope["snapshot"]["sha256"]
    client = FakeS3({"ContentLength": len(body), "Body": FakeBody(body)})
    install_s3(monkeypatch, client)

    with pytest.raises(InvalidOptimizationRequest, match="schema violation"):
        handler(envelope, FakeContext())

    assert client.calls == []


def test_snapshot_key_must_be_in_the_matching_event_namespace(valid_request, monkeypatch):
    envelope, body = make_input(valid_request, key="events/another-event/snapshots/run.json")
    client = FakeS3({"ContentLength": len(body), "Body": FakeBody(body)})
    install_s3(monkeypatch, client)

    with pytest.raises(InvalidOptimizationRequest, match="event snapshot namespace"):
        handler(envelope, FakeContext())

    assert client.calls == []


def test_snapshot_checksum_mismatch_is_rejected(valid_request, monkeypatch):
    envelope, body = make_input(valid_request)
    envelope["snapshot"]["sha256"] = "0" * 64
    client = FakeS3({"ContentLength": len(body), "Body": FakeBody(body)})
    install_s3(monkeypatch, client)

    with pytest.raises(InvalidOptimizationRequest, match="checksum"):
        handler(envelope, FakeContext())


def test_snapshot_event_identity_must_match_execution_input(valid_request, monkeypatch):
    envelope, body = make_input(
        valid_request,
        event_id="20000000-0000-4000-8000-000000000202",
        run_id=valid_request["optimizationRunId"],
    )
    client = FakeS3({"ContentLength": len(body), "Body": FakeBody(body)})
    install_s3(monkeypatch, client)

    with pytest.raises(InvalidOptimizationRequest, match="eventId"):
        handler(envelope, FakeContext())


def test_snapshot_run_identity_must_match_execution_input(valid_request, monkeypatch):
    envelope, body = make_input(
        valid_request,
        event_id=valid_request["eventId"],
        run_id="80000000-0000-4000-8000-000000000202",
    )
    client = FakeS3({"ContentLength": len(body), "Body": FakeBody(body)})
    install_s3(monkeypatch, client)

    with pytest.raises(InvalidOptimizationRequest, match="optimizationRunId"):
        handler(envelope, FakeContext())


@pytest.mark.parametrize("raw", [b"{", b"not-json", b"[]", b"null"])
def test_malformed_or_non_object_snapshot_is_rejected(valid_request, monkeypatch, raw):
    envelope, body = make_input(valid_request, content=raw)
    client = FakeS3({"ContentLength": len(body), "Body": FakeBody(body)})
    install_s3(monkeypatch, client)

    with pytest.raises(InvalidOptimizationRequest):
        handler(envelope, FakeContext())


def test_oversized_snapshot_is_rejected_before_read(valid_request, monkeypatch):
    envelope, body = make_input(valid_request)
    client = FakeS3({
        "ContentLength": optimizer_handler._MAX_SNAPSHOT_BYTES + 1,
        "Body": FakeBody(body),
    })
    install_s3(monkeypatch, client)

    with pytest.raises(InvalidOptimizationRequest, match="exceeds the allowed size"):
        handler(envelope, FakeContext())


def test_snapshot_larger_than_limit_without_content_length_is_rejected(valid_request, monkeypatch):
    envelope, body = make_input(valid_request, content=b" " * (optimizer_handler._MAX_SNAPSHOT_BYTES + 1))
    client = FakeS3({"Body": FakeBody(body)})
    install_s3(monkeypatch, client)

    with pytest.raises(InvalidOptimizationRequest, match="exceeds the allowed size"):
        handler(envelope, FakeContext())


class FakeAwsError(Exception):
    def __init__(self, code, status):
        super().__init__("sensitive bucket details")
        self.response = {
            "Error": {"Code": code},
            "ResponseMetadata": {"HTTPStatusCode": status},
        }


def test_transient_s3_read_failure_is_translated_to_retryable_error(valid_request, monkeypatch):
    envelope, _ = make_input(valid_request)
    client = FakeS3(error=FakeAwsError("SlowDown", 503))
    install_s3(monkeypatch, client)

    with pytest.raises(SnapshotLoadFailure) as caught:
        handler(envelope, FakeContext())

    assert "sensitive bucket details" not in str(caught.value)
    assert type(caught.value).__name__ == "SnapshotLoadFailure"


def test_missing_s3_snapshot_is_a_non_retryable_invalid_request(valid_request, monkeypatch):
    envelope, _ = make_input(valid_request)
    client = FakeS3(error=FakeAwsError("NoSuchKey", 404))
    install_s3(monkeypatch, client)

    with pytest.raises(InvalidOptimizationRequest, match="does not exist"):
        handler(envelope, FakeContext())


def test_unclassified_s3_error_is_not_retried(valid_request, monkeypatch):
    envelope, _ = make_input(valid_request)
    client = FakeS3(error=RuntimeError("sensitive bucket details"))
    install_s3(monkeypatch, client)

    with pytest.raises(optimizer_handler.OptimizerFailure) as caught:
        handler(envelope, FakeContext())

    assert "sensitive bucket details" not in str(caught.value)


def test_existing_inline_request_path_remains_supported(valid_request):
    result = handler(copy.deepcopy(valid_request), FakeContext())

    assert result["status"] == "completed"
