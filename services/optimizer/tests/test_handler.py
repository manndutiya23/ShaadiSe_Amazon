"""Lambda handler: HTTP-style events go through Mangum, a raw OptimizationRequest is the event itself."""

import copy
import json
import logging
import socket

import pytest

from app.core.contracts import validate_result
from app.handler import InvalidOptimizationRequest, OptimizerFailure, handler, is_http_event
from tests.events import REQUEST_ID, FakeContext, http_api_event, rest_api_event

PINNED = "generatedAt"


def body_of(response):
    return json.loads(response["body"])


def without_time(result):
    return {k: v for k, v in result.items() if k != PINNED}


# --- raw invocation (Step Functions task, `aws lambda invoke`) ---------------------------------------------------


def test_raw_request_returns_the_result_itself(valid_request):
    result = handler(valid_request, FakeContext())

    validate_result(result)
    assert result["status"] == "completed"
    assert result["optimizationRunId"] == valid_request["optimizationRunId"]
    assert result["metrics"]["assignedCount"] == 10


def test_raw_and_http_paths_give_the_same_plan(valid_request, client):
    raw = handler(copy.deepcopy(valid_request), FakeContext())
    over_http = client.post("/v1/optimize", json=valid_request).json()

    assert without_time(raw) == without_time(over_http)


def test_raw_request_works_without_a_context_object(valid_request):
    assert handler(valid_request, None)["status"] == "completed"


def test_rejected_raw_request_raises_a_named_error_without_echoing_values(valid_request):
    valid_request["guests"][0]["id"] = "SECRET-GUEST-VALUE"
    del valid_request["venueId"]

    with pytest.raises(InvalidOptimizationRequest) as caught:
        handler(valid_request, FakeContext())

    message = str(caught.value)
    assert "schema violation(s)" in message and "(required)" in message  # pointers and rule names only
    assert "SECRET-GUEST-VALUE" not in message
    assert type(caught.value).__name__ == "InvalidOptimizationRequest"  # Step Functions matches on this name


@pytest.mark.parametrize("event", [None, "text", [1, 2], 42])
def test_raw_event_that_is_not_an_object_is_rejected(event):
    with pytest.raises(InvalidOptimizationRequest, match="JSON object"):
        handler(event, FakeContext())


def test_semantic_problems_are_rejected_too(valid_request):
    valid_request["venue"]["tables"].append(copy.deepcopy(valid_request["venue"]["tables"][0]))

    with pytest.raises(InvalidOptimizationRequest):
        handler(valid_request, FakeContext())


def test_internal_fault_raises_optimizer_failure_without_details(valid_request, monkeypatch):
    import app.core.service as service

    monkeypatch.setattr(service, "optimize", lambda request: {"status": "completed"})

    with pytest.raises(OptimizerFailure) as caught:
        handler(valid_request, FakeContext())

    assert str(caught.value) == "The optimizer could not produce a valid result."


def test_invocation_opens_no_network_connection(valid_request, monkeypatch):
    def refuse(*args, **kwargs):
        raise AssertionError("the optimizer must not open network connections")

    monkeypatch.setattr(socket.socket, "connect", refuse)
    monkeypatch.setattr(socket, "create_connection", refuse)

    assert handler(valid_request, FakeContext())["status"] == "completed"


# --- HTTP-style events (API Gateway, Function URL) -----------------------------------------------------------------


def test_http_api_v2_post_returns_a_valid_result(valid_request):
    response = handler(http_api_event("POST", "/v1/optimize", valid_request), FakeContext())

    assert response["statusCode"] == 200
    validate_result(body_of(response))
    assert body_of(response)["status"] == "completed"


def test_rest_api_v1_post_returns_a_valid_result(valid_request):
    response = handler(rest_api_event("POST", "/v1/optimize", valid_request), FakeContext())

    assert response["statusCode"] == 200
    validate_result(body_of(response))


def test_base64_encoded_body_is_decoded(valid_request):
    response = handler(http_api_event("POST", "/v1/optimize", valid_request, base64_body=True), FakeContext())

    assert response["statusCode"] == 200


def test_invalid_http_body_gets_the_shared_error_envelope(valid_request):
    del valid_request["eventId"]

    response = handler(http_api_event("POST", "/v1/optimize", valid_request), FakeContext())

    assert response["statusCode"] == 400
    assert body_of(response)["error"]["code"] == "VALIDATION_ERROR"


def test_http_request_id_comes_from_the_lambda_context_when_no_header_is_sent(valid_request):
    response = handler(http_api_event("POST", "/v1/optimize", valid_request), FakeContext())

    assert response["headers"]["x-request-id"] == REQUEST_ID


def test_a_caller_supplied_request_id_is_not_trusted(valid_request):
    event = http_api_event("POST", "/v1/optimize", valid_request, headers={"x-request-id": "from-caller"})

    assert handler(event, FakeContext())["headers"]["x-request-id"] == REQUEST_ID


@pytest.mark.parametrize("make", [http_api_event, rest_api_event])
def test_health_check_works_through_both_gateways(make):
    response = handler(make("GET", "/health"), FakeContext())

    assert response["statusCode"] == 200
    assert body_of(response) == {"status": "ok", "service": "shaadise-optimizer"}


def test_unknown_route_is_a_404_not_a_crash():
    assert handler(http_api_event("GET", "/nope"), FakeContext())["statusCode"] == 404


def test_wrong_method_is_a_405():
    assert handler(http_api_event("GET", "/v1/optimize"), FakeContext())["statusCode"] == 405


# --- how the two kinds are told apart -----------------------------------------------------------------------------------


def test_a_real_request_is_never_mistaken_for_an_http_event(valid_request):
    assert not is_http_event(valid_request)
    assert is_http_event(http_api_event("GET", "/health"))
    assert is_http_event(rest_api_event("GET", "/health"))
    assert not is_http_event(None) and not is_http_event("x") and not is_http_event({})


# --- logging ----------------------------------------------------------------------------------------------------------------


def test_one_log_line_per_invocation_holds_counts_and_ids_but_no_guest_data(valid_request, caplog):
    with caplog.at_level(logging.INFO, logger="shaadise.optimizer"):
        handler(valid_request, FakeContext())

    [line] = [r.getMessage() for r in caplog.records if "event=optimize" in r.getMessage()]
    assert "outcome=completed" in line and "entry=invoke" in line and f"requestId={REQUEST_ID}" in line
    assert f"runId={valid_request['optimizationRunId']}" in line
    assert "guests=10" in line and "tables=4" in line and "durationMs=" in line
    for guest in valid_request["guests"]:
        assert guest["id"] not in line
        assert guest["relationshipToCouple"] not in line  # guests carry no names; their attributes must stay out too


def test_a_rejected_request_logs_a_count_not_the_values(valid_request, caplog):
    valid_request["guests"][0]["id"] = "SECRET-GUEST-VALUE"
    del valid_request["venueId"]

    with caplog.at_level(logging.INFO, logger="shaadise.optimizer"):
        with pytest.raises(InvalidOptimizationRequest):
            handler(valid_request, FakeContext())

    text = " ".join(r.getMessage() for r in caplog.records)
    assert "outcome=rejected" in text and "violations=" in text
    assert "SECRET-GUEST-VALUE" not in text


def test_handler_module_logger_is_at_info_level():
    """Lambda's root logger starts at WARNING; our logger sets itself to INFO or the lines would never reach CloudWatch."""
    assert logging.getLogger("shaadise.optimizer").level == logging.INFO
