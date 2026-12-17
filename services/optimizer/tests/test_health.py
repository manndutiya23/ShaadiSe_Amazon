from fastapi.testclient import TestClient

from app.handler import handler
from app.main import app


def test_health_returns_ok():
    response = TestClient(app).get("/health")

    assert response.status_code == 200
    assert response.json() == {"status": "ok", "service": "shaadise-optimizer"}


def test_lambda_handler_is_exposed():
    # Scaffold check only: the Mangum adapter exists and is callable.
    # Real handler behaviour is tested separately from the Lambda packaging step.
    assert callable(handler)
