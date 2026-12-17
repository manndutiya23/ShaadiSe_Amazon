"""Unexpected failures: every entry point returns/raises a generic error, and the real cause stays in the log only."""

import logging

import pytest
from fastapi.testclient import TestClient

import app.api.optimize as optimize_api
import app.core.service as service
from app.handler import InvalidOptimizationRequest, OptimizerFailure, handler
from app.main import app
from tests.events import REQUEST_ID, FakeContext, http_api_event

SECRET = "SECRET-INTERNAL-DETAIL"
GENERIC = "An unexpected error occurred."


def boom(*args, **kwargs):
    raise KeyError(SECRET)


@pytest.fixture()
def quiet_client():
    """Returns the 500 response instead of re-raising the server error into the test."""
    return TestClient(app, raise_server_exceptions=False)


def assert_generic_500(response):
    body = response.json()
    assert response.status_code == 500
    assert body["error"] == {"code": "INTERNAL_SERVER_ERROR", "message": GENERIC, "details": []}
    assert body["requestId"] == response.headers["x-request-id"]
    assert SECRET not in response.text and "Traceback" not in response.text and "KeyError" not in response.text


# --- a bug inside the optimizer ----------------------------------------------------------------------------------------


def test_http_unexpected_exception_in_the_solver_gives_the_generic_envelope(quiet_client, valid_request, monkeypatch):
    monkeypatch.setattr(service, "optimize", boom)

    assert_generic_500(quiet_client.post("/v1/optimize", json=valid_request))


def test_http_unexpected_exception_in_validation_gives_the_generic_envelope(quiet_client, valid_request, monkeypatch):
    monkeypatch.setattr(service, "validate_request_semantics", boom)

    assert_generic_500(quiet_client.post("/v1/optimize", json=valid_request))


def test_raw_unexpected_exception_raises_the_generic_failure(valid_request, monkeypatch):
    monkeypatch.setattr(service, "optimize", boom)

    with pytest.raises(OptimizerFailure) as caught:
        handler(valid_request, FakeContext())

    assert SECRET not in str(caught.value) and "KeyError" not in str(caught.value)
    assert caught.value.__cause__ is None and caught.value.__suppress_context__


def test_the_real_cause_is_logged_with_the_request_id(valid_request, monkeypatch, caplog):
    monkeypatch.setattr(service, "optimize", boom)

    with caplog.at_level(logging.INFO, logger="shaadise.optimizer"):
        with pytest.raises(OptimizerFailure):
            handler(valid_request, FakeContext())

    [record] = [r for r in caplog.records if "outcome=failed" in r.getMessage()]
    assert record.levelno == logging.ERROR
    assert f"requestId={REQUEST_ID}" in record.getMessage() and "errorName=KeyError" in record.getMessage()
    assert "entry=invoke" in record.getMessage()
    assert record.exc_info and record.exc_info[0] is KeyError  # the stack is available in CloudWatch
    assert SECRET not in record.getMessage()  # guest/internal values stay out of the one-line summary


def test_a_failure_does_not_mask_a_normal_rejection(valid_request, monkeypatch):
    """A bad request is still the caller's fault (400), even when the solver would also have crashed."""
    monkeypatch.setattr(service, "optimize", boom)
    del valid_request["eventId"]

    with pytest.raises(InvalidOptimizationRequest):
        handler(valid_request, FakeContext())


def test_through_the_gateway_a_solver_bug_is_a_generic_500(valid_request, monkeypatch):
    monkeypatch.setattr(service, "optimize", boom)

    response = handler(http_api_event("POST", "/v1/optimize", valid_request), FakeContext())

    assert response["statusCode"] == 500
    assert response["headers"]["x-request-id"] == REQUEST_ID
    assert SECRET not in response["body"] and "Traceback" not in response["body"]


# --- a bug outside run_optimization (the catch-all handler) -------------------------------------------------------------


def test_http_catch_all_turns_an_unhandled_error_into_the_envelope(quiet_client, valid_request, monkeypatch, caplog):
    monkeypatch.setattr(optimize_api, "run_optimization", boom)

    with caplog.at_level(logging.ERROR, logger="shaadise.optimizer"):
        response = quiet_client.post("/v1/optimize", json=valid_request)

    assert_generic_500(response)
    [record] = [r for r in caplog.records if "event=unhandled_error" in r.getMessage()]
    assert f"requestId={response.headers['x-request-id']}" in record.getMessage()
    assert "errorName=KeyError" in record.getMessage()


def test_catch_all_also_works_through_the_gateway(valid_request, monkeypatch):
    monkeypatch.setattr(optimize_api, "run_optimization", boom)

    response = handler(http_api_event("POST", "/v1/optimize", valid_request), FakeContext())

    assert response["statusCode"] == 500
    assert '"INTERNAL_SERVER_ERROR"' in response["body"] and SECRET not in response["body"]


# --- other HTTP errors use the same envelope --------------------------------------------------------------------------


def test_unknown_route_gets_the_not_found_envelope(client):
    response = client.get("/nope")

    assert response.status_code == 404
    assert response.json()["error"]["code"] == "NOT_FOUND"
    assert response.json()["requestId"] == response.headers["x-request-id"]
    assert "detail" not in response.json()


def test_wrong_method_gets_the_method_not_allowed_envelope(client):
    response = client.get("/v1/optimize")

    assert response.status_code == 405
    assert response.json()["error"]["code"] == "METHOD_NOT_ALLOWED"
    assert response.json()["requestId"] == response.headers["x-request-id"]


@pytest.mark.parametrize("body", [b"[]", b"null", b"42", b'"text"', b"{}"])
def test_json_that_is_not_an_optimization_request_is_a_400(client, body):
    response = client.post("/v1/optimize", content=body, headers={"content-type": "application/json"})

    assert response.status_code == 400
    assert response.json()["error"]["code"] == "VALIDATION_ERROR"


# --- request ids -------------------------------------------------------------------------------------------------------


def test_a_forged_request_id_is_ignored_over_http(client, valid_request):
    response = client.post("/v1/optimize", json=valid_request, headers={"x-request-id": "forged\nevent=fake"})

    assert response.headers["x-request-id"] != "forged\nevent=fake"
    assert len(response.headers["x-request-id"]) == 36  # server-made uuid


def test_every_request_gets_a_different_id_locally(client, valid_request):
    ids = {client.post("/v1/optimize", json=valid_request).headers["x-request-id"] for _ in range(3)}

    assert len(ids) == 3


def test_the_id_used_while_working_is_the_id_in_the_error_response(quiet_client, valid_request, monkeypatch):
    """One request, one id: the log lines written before a crash must carry the id the caller gets back."""
    seen = []

    def record_then_crash(payload, *, request_id, entry):
        seen.append(request_id)
        raise KeyError(SECRET)

    monkeypatch.setattr(optimize_api, "run_optimization", record_then_crash)

    response = quiet_client.post("/v1/optimize", json=valid_request)

    assert seen == [response.headers["x-request-id"]]
