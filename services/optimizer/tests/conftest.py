import copy
import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.main import app

FIXTURES = Path(__file__).parent / "fixtures"
SHARED_FIXTURES = Path(__file__).resolve().parents[3] / "packages" / "contracts" / "fixtures"


def load_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


@pytest.fixture(scope="session")
def _valid_request_template():
    return load_json(FIXTURES / "optimization-request.valid.json")


@pytest.fixture()
def valid_request(_valid_request_template):
    """A fresh deep copy so tests can mutate it freely."""
    return copy.deepcopy(_valid_request_template)


@pytest.fixture(scope="session")
def client():
    return TestClient(app)
