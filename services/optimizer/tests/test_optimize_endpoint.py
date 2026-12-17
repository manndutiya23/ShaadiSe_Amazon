from app.core.contracts import validate_result


def test_valid_request_returns_schema_valid_result(client, valid_request):
    response = client.post("/v1/optimize", json=valid_request)

    assert response.status_code == 200
    body = response.json()
    validate_result(body)
    assert body["optimizationRunId"] == valid_request["optimizationRunId"]
    assert body["eventId"] == valid_request["eventId"]
    # Step 1 placeholder: must be clearly marked as not a real proposal.
    assert body["status"] == "failed"
    assert body["errorCode"] == "NOT_IMPLEMENTED"
    assert body["assignments"] == []


def test_invalid_request_returns_error_envelope(client, valid_request):
    valid_request["guests"][0]["age"] = 34

    response = client.post("/v1/optimize", json=valid_request, headers={"x-request-id": "req-123"})

    assert response.status_code == 400
    body = response.json()
    assert body["error"]["code"] == "VALIDATION_ERROR"
    assert body["requestId"] == "req-123"
    assert response.headers["x-request-id"] == "req-123"
    assert any(d["path"] == "/guests/0" for d in body["error"]["details"])
    assert "Traceback" not in response.text


def test_invalid_values_are_not_echoed(client, valid_request):
    valid_request["guests"][0]["ageGroup"] = "SECRET-VALUE-123"
    response = client.post("/v1/optimize", json=valid_request)
    assert response.status_code == 400
    assert "SECRET-VALUE-123" not in response.text


def test_non_json_body_is_a_validation_error(client):
    response = client.post("/v1/optimize", content=b"not json", headers={"content-type": "application/json"})
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "VALIDATION_ERROR"
    assert response.json()["requestId"]


def test_request_id_is_generated_when_missing(client, valid_request):
    response = client.post("/v1/optimize", json=valid_request)
    assert response.headers["x-request-id"]


def test_internal_failure_never_leaks_details(client, valid_request, monkeypatch):
    import app.api.optimize as route

    monkeypatch.setattr(route, "optimize", lambda request: {"status": "completed"})
    response = client.post("/v1/optimize", json=valid_request)
    assert response.status_code == 500
    assert response.json()["error"]["code"] == "INTERNAL_ERROR"
    assert response.json()["error"]["details"] == []
