"""AWS Lambda entry point (handler path: ``app.handler.handler``).

The function accepts three invocation shapes:
1. HTTP-style API Gateway / Function URL events, passed to Mangum.
2. A raw OptimizationRequest, retained for local tests and direct invocation compatibility.
3. An OptimizationExecutionInput containing an S3 snapshot reference. The object is fetched,
   size-limited, checksum-verified and identity-checked before the normal optimization pipeline runs.

The optimizer computes a proposal only. It does not write application state or publish assignments.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import logging
import uuid
from typing import Any

from mangum import Mangum

from app.core.contracts import ContractValidationError, validate_execution_input
from app.core.service import OptimizerFault, RequestRejected, run_optimization
from app.main import app

_http = Mangum(app, lifespan="off")

_HTTP_KEYS = ("requestContext", "httpMethod", "rawPath")
_MAX_LISTED = 5
_MAX_SNAPSHOT_BYTES = 8 * 1024 * 1024


class InvalidOptimizationRequest(Exception):
    """The raw event, execution envelope or referenced snapshot is invalid."""


class SnapshotLoadFailure(Exception):
    """S3 could not supply the requested snapshot; callers may retry safely."""


class OptimizerFailure(Exception):
    """The optimizer failed on its own side.

    The message is generic; the underlying cause is recorded in CloudWatch without guest data.
    """


def is_http_event(event: Any) -> bool:
    return isinstance(event, dict) and any(key in event for key in _HTTP_KEYS)


def _get_s3_client() -> Any:
    # boto3 is included in the managed AWS Lambda Python runtime. Import lazily so
    # local inline requests and HTTP requests do not need AWS SDK setup.
    import boto3

    return boto3.client("s3")


def _validation_message(exc: ContractValidationError) -> str:
    listed = "; ".join(f"{detail.get('path', '/')} ({detail.get('rule', '?')})" for detail in exc.details[:_MAX_LISTED])
    more = f" and {exc.total - _MAX_LISTED} more" if exc.total > _MAX_LISTED else ""
    return f"{exc.total} schema violation(s): {listed}{more}"


def _load_snapshot(execution_input: dict[str, Any], request_id: str) -> dict[str, Any]:
    snapshot = execution_input["snapshot"]
    expected_prefix = f"events/{execution_input['eventId']}/snapshots/"
    if not snapshot["key"].startswith(expected_prefix):
        raise InvalidOptimizationRequest("The snapshot key is outside the event snapshot namespace.")
    request: dict[str, Any] = {"Bucket": snapshot["bucket"], "Key": snapshot["key"]}
    if snapshot.get("versionId"):
        request["VersionId"] = snapshot["versionId"]

    body_stream = None
    try:
        response = _get_s3_client().get_object(**request)
        body_stream = response["Body"]
        content_length = int(response.get("ContentLength", 0))
        if content_length > _MAX_SNAPSHOT_BYTES:
            raise InvalidOptimizationRequest("The optimization snapshot exceeds the allowed size.")
        body = body_stream.read(_MAX_SNAPSHOT_BYTES + 1)
    except InvalidOptimizationRequest:
        raise
    except Exception as exc:  # noqa: BLE001 - AWS errors are translated to safe workflow errors
        logger = logging.getLogger("shaadise.optimizer")
        response = getattr(exc, "response", {}) or {}
        error = response.get("Error", {}) if isinstance(response, dict) else {}
        metadata = response.get("ResponseMetadata", {}) if isinstance(response, dict) else {}
        code = str(error.get("Code", ""))
        status = int(metadata.get("HTTPStatusCode", 0) or 0)
        logger.error(
            "event=snapshot_load_failed requestId=%s errorName=%s errorCode=%s status=%s",
            request_id,
            type(exc).__name__,
            code or "unknown",
            status or "unknown",
        )
        if code in {"NoSuchKey", "NoSuchVersion"}:
            raise InvalidOptimizationRequest("The referenced optimization snapshot does not exist.") from None
        if code in {"SlowDown", "RequestTimeout", "InternalError", "ServiceUnavailable", "Throttling", "ThrottlingException"} or status in {429, 500, 502, 503, 504}:
            raise SnapshotLoadFailure("The optimizer snapshot could not be loaded.") from None
        raise OptimizerFailure("The optimizer could not load the requested snapshot.") from None
    finally:
        if body_stream is not None and hasattr(body_stream, "close"):
            try:
                body_stream.close()
            except Exception:  # noqa: BLE001 - cleanup must not hide the primary load result
                logging.getLogger("shaadise.optimizer").warning(
                    "event=snapshot_stream_close_failed requestId=%s",
                    request_id,
                )

    if len(body) > _MAX_SNAPSHOT_BYTES:
        raise InvalidOptimizationRequest("The optimization snapshot exceeds the allowed size.")

    actual_sha256 = hashlib.sha256(body).hexdigest()
    if not hmac.compare_digest(actual_sha256, snapshot["sha256"]):
        raise InvalidOptimizationRequest("The optimization snapshot checksum does not match.")

    try:
        payload = json.loads(body)
    except (UnicodeDecodeError, json.JSONDecodeError):
        raise InvalidOptimizationRequest("The optimization snapshot must contain valid UTF-8 JSON.") from None

    if not isinstance(payload, dict):
        raise InvalidOptimizationRequest("The optimization snapshot must contain a JSON object.")

    if payload.get("eventId") != execution_input["eventId"]:
        raise InvalidOptimizationRequest("The snapshot eventId does not match the execution input.")
    if payload.get("optimizationRunId") != execution_input["optimizationRunId"]:
        raise InvalidOptimizationRequest("The snapshot optimizationRunId does not match the execution input.")

    return payload


def _resolve_invoke_payload(event: dict[str, Any], request_id: str) -> dict[str, Any]:
    # Existing direct OptimizationRequest invokes remain supported.
    if "snapshot" not in event:
        return event

    try:
        validate_execution_input(event)
    except ContractValidationError as exc:
        raise InvalidOptimizationRequest(_validation_message(exc)) from None

    return _load_snapshot(event, request_id)


def handler(event: Any, context: Any = None) -> Any:
    if is_http_event(event):
        return _http(event, context)
    return _invoke(event, context)


def _invoke(event: Any, context: Any) -> dict[str, Any]:
    request_id = str(getattr(context, "aws_request_id", "") or uuid.uuid4())
    if not isinstance(event, dict):
        raise InvalidOptimizationRequest("The event must be a JSON object holding an OptimizationRequest.")
    payload = _resolve_invoke_payload(event, request_id)
    try:
        return run_optimization(payload, request_id=request_id, entry="invoke")
    except RequestRejected as exc:
        raise InvalidOptimizationRequest(_validation_message(exc)) from None
    except OptimizerFault:
        raise OptimizerFailure("The optimizer could not produce a valid result.") from None
