"""The verification tool must fail on wrong answers, or its PASS means nothing."""

import copy
import json
import shutil

import pytest

from tools import verify_workflow as verify
from tools.synthetic import make_request


@pytest.fixture(scope="module")
def pair():
    request = make_request(7, 100)
    result, _ = verify.invoke_like_workflow(request)
    return request, result


@pytest.fixture(scope="module")
def locked_pair(pair):
    request = verify.reoptimization(*pair)
    result, _ = verify.invoke_like_workflow(request)
    return request, result


def test_a_real_answer_through_the_s3_path_passes(pair, locked_pair):
    assert verify.find_problems(*pair) == []
    assert verify.find_problems(*locked_pair) == []
    assert any(a["locked"] for a in locked_pair[1]["assignments"])


def _double_seat(request, result):
    result["assignments"].append(dict(result["assignments"][0]))


def _overfill(request, result):
    table = result["assignments"][0]["tableId"]
    for item in result["assignments"]:
        item["tableId"] = table


def _drop_one_silently(request, result):
    result["assignments"].pop()
    result["metrics"]["unassignedCount"] = 1


def _seat_a_cancelled_guest(request, result):
    cancelled = next(g["id"] for g in request["guests"] if g["status"] == "cancelled")
    result["assignments"][0]["guestId"] = cancelled


def _wrong_status(request, result):
    result["status"] = "infeasible"


def _other_run(request, result):
    result["optimizationRunId"] = "00000000-0000-4000-8000-000000000999"


def _break_schema(request, result):
    del result["violations"]


@pytest.mark.parametrize(
    "break_it",
    [_double_seat, _overfill, _drop_one_silently, _seat_a_cancelled_guest, _wrong_status, _other_run, _break_schema],
)
def test_each_wrong_answer_is_reported(pair, break_it):
    request, result = pair[0], copy.deepcopy(pair[1])
    break_it(request, result)

    assert verify.find_problems(request, result)


def test_a_moved_lock_is_reported(locked_pair):
    request, result = locked_pair[0], copy.deepcopy(locked_pair[1])
    locked = next(a for a in result["assignments"] if a["locked"])
    locked["source"] = "optimizer"

    assert any("locked assignment" in p for p in verify.find_problems(request, result))


@pytest.mark.parametrize("kind", ["keep_together", "keep_apart"])
def test_a_broken_must_rule_without_a_violation_is_reported(pair, kind):
    request, result = copy.deepcopy(pair[0]), copy.deepcopy(pair[1])
    seats = {a["guestId"]: a["tableId"] for a in result["assignments"]}
    first, second = next(
        (a, b) for a in seats for b in seats if a != b and (seats[a] != seats[b]) == (kind == "keep_together")
    )
    request["constraints"] = [
        {"id": "c1", "type": kind, "subjectType": "guest", "subjectIds": [first, second], "priority": "must", "status": "active"}
    ]

    assert any(kind in p for p in verify.find_problems(request, result))


def test_the_saved_pair_check_accepts_a_wrapped_workflow_output(tmp_path, pair, capsys):

    (tmp_path / "request.json").write_bytes(verify.serialize(pair[0]))
    (tmp_path / "output.json").write_text(json.dumps({"result": pair[1]}), encoding="utf-8")

    assert verify.main(["--check", str(tmp_path / "request.json"), str(tmp_path / "output.json")]) == 0
    assert "PASS" in capsys.readouterr().out


def test_prepare_writes_a_snapshot_the_handler_accepts(tmp_path, monkeypatch):
    import io

    from app import handler as lambda_handler

    assert verify.prepare("example-bucket", guests=100, out=tmp_path) == 0
    body = (tmp_path / "aws-100.snapshot.json").read_bytes()
    envelope = json.loads((tmp_path / "aws-100.input.json").read_text(encoding="utf-8"))

    class S3:
        def get_object(self, **kwargs):
            assert kwargs == {"Bucket": "example-bucket", "Key": envelope["snapshot"]["key"]}
            return {"Body": io.BytesIO(body), "ContentLength": len(body)}

    monkeypatch.setattr(lambda_handler, "_get_s3_client", S3)
    result = lambda_handler.handler(envelope, None)

    assert verify.find_problems(json.loads(body), result) == []


def test_the_committed_known_good_result_still_matches():
    """examples/ is what the team compares a real run against. Regenerate it only for an intended change."""

    root = verify.OPTIMIZER
    request = json.loads((root / "tests" / "fixtures" / "optimization-request.valid.json").read_text(encoding="utf-8"))
    expected = json.loads((root / "examples" / "known-good.result.json").read_text(encoding="utf-8"))
    result, _ = verify.invoke_like_workflow(request)

    assert verify.find_problems(request, expected) == []
    assert {**result, "generatedAt": ""} == {**expected, "generatedAt": ""}


@pytest.mark.skipif(shutil.which("node") is None, reason="Node.js is not installed")
def test_the_web_app_builds_a_request_the_handler_accepts(tmp_path):
    """Runs the web app's own CSV import and request builder, so a change to their signatures shows up here."""
    csv = tmp_path / "guests.csv"
    csv.write_text(
        "Full name,Age group,Family group,Relationship to couple,Dietary preference\n"
        "Asha Test,adult,test-family,Bride's aunts and uncles,vegetarian\n"
        "Ravi Test,child,test-family,Bride's aunts and uncles,vegetarian\n",
        encoding="utf-8",
    )
    out = tmp_path / "request.json"

    built = verify._node("build", str(csv), str(out))

    assert built.returncode == 0, built.stderr
    request = json.loads(out.read_text(encoding="utf-8"))
    result, _ = verify.invoke_like_workflow(request)
    assert verify.find_problems(request, result) == []
    assert result["metrics"]["assignedCount"] == 2
