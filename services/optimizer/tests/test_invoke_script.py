"""scripts/invoke_lambda.py against a fake AWS that runs the real handler. No network, no boto3."""

import base64
import io
import json
import logging

import pytest

from app.handler import handler
from scripts import invoke_lambda
from tests.events import FakeContext


class FakeLambda:
    """Answers like Lambda's Invoke API, with the real handler behind it."""

    def __init__(self, tamper=None, code_sha="sha"):
        self.calls = []
        self.tamper = tamper
        self.code_sha = code_sha

    def invoke(self, **kwargs):
        self.calls.append(kwargs)
        context = FakeContext()
        context.aws_request_id = f"req-{len(self.calls)}"
        stream = io.StringIO()
        log_handler = logging.StreamHandler(stream)
        logger = logging.getLogger("shaadise.optimizer")
        logger.addHandler(log_handler)
        logger.setLevel(logging.INFO)
        response = {"StatusCode": 200, "ResponseMetadata": {"RequestId": context.aws_request_id}}
        try:
            body = handler(json.loads(kwargs["Payload"]), context)
        except Exception as error:  # what the Lambda runtime does with a raised exception
            body = {"errorType": type(error).__name__, "errorMessage": str(error)}
            response["FunctionError"] = "Unhandled"
        finally:
            logger.removeHandler(log_handler)
        log = f"START RequestId: {context.aws_request_id}\n{stream.getvalue()}REPORT RequestId: {context.aws_request_id}\n"
        if self.tamper:
            body, log = self.tamper(body, log)
        response["Payload"] = io.BytesIO(json.dumps(body).encode())
        response["LogResult"] = base64.b64encode(log.encode()).decode()
        return response

    def get_function_configuration(self, FunctionName):
        return {"CodeSha256": self.code_sha}


class FakeLogs:
    def __init__(self, pages):
        self.pages = list(pages)
        self.queries = []

    def filter_log_events(self, **query):
        self.queries.append(query)
        return self.pages.pop(0) if self.pages else {"events": []}


def run(*args, fake=None, logs=None):
    fake = fake or FakeLambda()
    code = invoke_lambda.main(list(args), clients=lambda region, profile: (fake, logs or FakeLogs([])))
    return code, fake


def test_dry_run_is_the_default_and_touches_no_client(capsys):
    def no_clients(region, profile):
        raise AssertionError("a dry run must not create an AWS client")

    assert invoke_lambda.main([], clients=no_clients) == 0
    assert "DRY RUN" in capsys.readouterr().out


def test_a_good_run_passes_and_sends_exactly_one_tail_invocation(capsys):
    code, fake = run("--run")
    out = capsys.readouterr().out

    assert code == 0, out
    [call] = fake.calls
    assert call["FunctionName"] == "shaadise-optimizer"
    assert call["LogType"] == "Tail" and call["InvocationType"] == "RequestResponse"
    assert "event=optimize outcome=completed" in out and "ALL CHECKS PASSED" in out


def test_also_invalid_checks_the_rejection(capsys):
    code, fake = run("--run", "--also-invalid")

    assert code == 0, capsys.readouterr().out
    assert len(fake.calls) == 2


@pytest.mark.parametrize(
    "tamper",
    [
        lambda body, log: ({**body, "optimizationRunId": "someone-else"}, log),
        lambda body, log: ({k: v for k, v in body.items() if k != "assignments"}, log),
        lambda body, log: ({**body, "status": "failed"}, log),
        lambda body, log: (body, log.replace("event=optimize", "event=other")),
        lambda body, log: (body, log.replace("requestId=req-1", "requestId=req-9")),
        lambda body, log: (body, log.replace("outcome=completed", "outcome=failed")),
    ],
    ids=["other-run", "missing-field", "failed-status", "no-log-line", "other-request-id", "failed-outcome"],
)
def test_each_wrong_answer_fails_the_run(tamper, capsys):
    code, _ = run("--run", fake=FakeLambda(tamper=tamper))

    assert code == 1
    assert "SOME CHECKS FAILED" in capsys.readouterr().out


def test_a_function_error_fails_the_run(capsys):
    crash = lambda body, log: ({"errorType": "OptimizerFailure", "errorMessage": "x"}, log)

    class Failing(FakeLambda):
        def invoke(self, **kwargs):
            return {**super().invoke(**kwargs), "FunctionError": "Unhandled"}

    code, _ = run("--run", fake=Failing(tamper=crash))

    assert code == 1
    assert "FAIL  no function error: OptimizerFailure" in capsys.readouterr().out


def test_check_code_compares_the_zip_hash(tmp_path, capsys):
    zip_path = tmp_path / "optimizer.zip"
    zip_path.write_bytes(b"abc")
    right = "ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0="  # base64 SHA-256 of b"abc"

    assert run("--run", "--check-code", str(zip_path), fake=FakeLambda(code_sha=right))[0] == 0
    assert run("--run", "--check-code", str(zip_path), fake=FakeLambda(code_sha="stale"))[0] == 1


def test_cloudwatch_lines_waits_for_ingestion_and_follows_pages():
    logs = FakeLogs(
        [
            {"events": []},
            {"events": [{"message": "START RequestId: r1\n"}], "nextToken": "n"},
            {"events": [{"message": "REPORT RequestId: r1 Duration: 1 ms\n"}]},
        ]
    )
    naps = []

    lines = invoke_lambda.cloudwatch_lines(logs, "fn", "r1", 123, sleep=naps.append)

    assert lines == ["START RequestId: r1", "REPORT RequestId: r1 Duration: 1 ms"]
    assert naps == [5]
    assert logs.queries[0] == {"logGroupName": "/aws/lambda/fn", "startTime": 123, "filterPattern": '"r1"'}
    assert logs.queries[2]["nextToken"] == "n"


def test_missing_cloudwatch_lines_fail_the_run(capsys, monkeypatch):
    real = invoke_lambda.cloudwatch_lines
    monkeypatch.setattr(invoke_lambda, "cloudwatch_lines", lambda *a: real(*a, wait_seconds=0))

    code, _ = run("--run", "--cloudwatch", logs=FakeLogs([]))

    assert code == 1


def test_a_file_that_is_not_a_request_is_refused_before_any_call(tmp_path):
    path = tmp_path / "x.json"
    path.write_text('{"hello": 1}', encoding="utf-8")

    code, fake = run("--run", "--event", str(path))

    assert code == 2 and fake.calls == []
