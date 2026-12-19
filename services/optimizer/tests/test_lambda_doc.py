"""The examples and names in LAMBDA.md must stay true: Mann builds against that file."""

import json
import re
from pathlib import Path

import pytest

from app.core.contracts import validate_result
from app.handler import InvalidOptimizationRequest, OptimizerFailure, handler
from tests.events import FakeContext

OPTIMIZER = Path(__file__).resolve().parents[1]
DOC = (OPTIMIZER / "LAMBDA.md").read_text(encoding="utf-8")


def example(name):
    match = re.search(rf"<!-- example:{name} -->\n```json\n(.*?)\n```", DOC, re.S)
    assert match, f"LAMBDA.md lost its '{name}' example"
    return json.loads(match.group(1))


def test_the_example_request_is_accepted_and_everyone_is_seated():
    result = handler(example("request"), FakeContext())

    validate_result(result)
    assert result["status"] == "completed"
    assert result["metrics"]["assignedCount"] == 2 and result["metrics"]["unassignedCount"] == 0


def test_wrapping_the_request_is_rejected_as_the_doc_says():
    with pytest.raises(InvalidOptimizationRequest):
        handler({"request": example("request")}, FakeContext())


def test_the_execution_input_reference_matches_the_shared_schema():
    from app.core.contracts import validate_execution_input

    reference = {
        "schemaVersion": "1.0",
        "optimizationRunId": "80000000-0000-4000-8000-000000000101",
        "eventId": "20000000-0000-4000-8000-000000000101",
        "snapshot": {
            "bucket": "synthetic-bucket",
            "key": "events/20000000-0000-4000-8000-000000000101/snapshots/run.json",
            "sha256": "a" * 64,
        },
    }

    validate_execution_input(reference)


def test_the_state_example_names_the_errors_the_handler_really_raises():
    state = example("state")
    named = {e for rule in state["Retry"] + state["Catch"] for e in rule["ErrorEquals"]}

    assert {
        f"Lambda.{InvalidOptimizationRequest.__name__}",
        f"Lambda.{OptimizerFailure.__name__}",
    } <= named
    retried = {e for rule in state["Retry"] for e in rule["ErrorEquals"]}
    assert f"Lambda.{InvalidOptimizationRequest.__name__}" not in retried  # bad input can never succeed on retry


def test_documented_handler_and_settings_match_the_build():
    assert "`app.handler.handler`" in DOC
    build = (OPTIMIZER / "scripts" / "build_lambda_zip.py").read_text(encoding="utf-8")
    assert "optimizer-lambda-x86_64.zip" in build and "optimizer-lambda-x86_64.zip" in DOC


def test_the_documented_log_query_matches_a_real_log_line(caplog):
    with caplog.at_level("INFO", logger="shaadise.optimizer"):
        handler(example("request"), FakeContext())

    [line] = [r.getMessage() for r in caplog.records if "event=optimize" in r.getMessage()]
    pattern = re.search(r'parse @message "(.*?)" as', DOC).group(1)
    regex = re.escape(pattern).replace(r"\*", r"(\S+)")
    assert re.search(regex, line), line


def test_no_account_id_or_secret_is_written_in_the_doc():
    assert not re.search(r"(?<![-\w])\d{12}(?![-\w])", DOC), "a 12-digit AWS account id must not be committed"
    assert "password" not in DOC.lower()
