"""Docker-free tests for the parts of scripts/smoke_lambda_rie.py that decide pass or fail."""

import importlib.util
import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import pytest

OPTIMIZER = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("smoke_lambda_rie", OPTIMIZER / "scripts" / "smoke_lambda_rie.py")
smoke = importlib.util.module_from_spec(spec)
spec.loader.exec_module(smoke)


def fake_emulator(reply_body, headers=None):
    """A tiny HTTP server standing in for the emulator's invoke endpoint."""

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            self.rfile.read(int(self.headers.get("Content-Length", 0)))
            self.send_response(200)
            for key, value in (headers or {}).items():
                self.send_header(key, value)
            self.end_headers()
            self.wfile.write(json.dumps(reply_body).encode())

        def log_message(self, *args):
            pass

    server = HTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    emulator = smoke.Emulator.__new__(smoke.Emulator)  # skip __init__: it needs Docker
    emulator.url = f"http://127.0.0.1:{server.server_port}/"
    return emulator, server


@pytest.mark.parametrize(
    "body, headers, expected",
    [
        ({"statusCode": 200, "body": "{}"}, None, False),
        ({"status": "completed"}, None, False),
        ({"errorType": "InvalidOptimizationRequest", "errorMessage": "x"}, None, True),  # emulator: no header
        ({"anything": 1}, {"X-Amz-Function-Error": "Unhandled"}, True),  # real Lambda: header
        ({"errorType": "OnlyType"}, None, False),  # a normal result that merely has a key called errorType is not an error
    ],
)
def test_a_raise_is_recognised_as_a_function_error(body, headers, expected):
    emulator, server = fake_emulator(body, headers)
    try:
        decoded, failed, _ = emulator.invoke({"event": 1})
    finally:
        server.shutdown()

    assert decoded == body and failed is expected


def block(request_id, *line_ids):
    lines = "".join(f"[INFO]\tT\t{request_id}\tevent=optimize outcome=completed entry=invoke requestId={i} durationMs=1\n" for i in line_ids)
    return f"START RequestId: {request_id} Version: $LATEST\n{lines}END RequestId: {request_id}\nREPORT RequestId: {request_id}\n"


def test_log_lines_that_match_their_invocation_are_consistent():
    logs = block("a", "a") + block("b") + block("c", "c")

    assert smoke.request_id_consistency(logs) == (2, 0, 3)


def test_a_log_line_with_another_invocations_id_is_counted_as_mismatched():
    logs = block("a", "a") + block("b", "a")

    assert smoke.request_id_consistency(logs) == (2, 1, 2)


def test_text_before_the_first_start_belongs_to_no_invocation():
    stray = "event=optimize outcome=completed requestId=zzz\n"

    assert smoke.request_id_consistency(stray + block("a", "a")) == (1, 0, 1)


def test_strip_time_removes_only_generated_at():
    assert smoke.strip_time({"generatedAt": "t", "status": "completed", "n": 1}) == {"status": "completed", "n": 1}
