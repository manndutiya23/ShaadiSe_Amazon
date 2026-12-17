"""Hand-written Lambda events and a context stub for tests and tools/smoke_local.py (synthetic ids only)."""

from __future__ import annotations

import base64
import json
from dataclasses import dataclass
from typing import Any

REQUEST_ID = "c6af9ac6-7b61-11e6-9a41-93e8deadbeef"


@dataclass
class FakeContext:
    aws_request_id: str = REQUEST_ID
    function_name: str = "shaadise-optimizer-test"
    memory_limit_in_mb: int = 1024
    invoked_function_arn: str = "arn:aws:lambda:ap-south-1:123456789012:function:shaadise-optimizer-test"

    def get_remaining_time_in_millis(self) -> int:
        return 30000


def http_api_event(method: str, path: str, body: Any = None, *, base64_body: bool = False, headers: dict | None = None) -> dict:
    """API Gateway HTTP API (payload format 2.0). Lambda Function URLs use the same shape."""
    raw = "" if body is None else json.dumps(body)
    if base64_body:
        raw = base64.b64encode(raw.encode()).decode()
    return {
        "version": "2.0",
        "routeKey": f"{method} {path}",
        "rawPath": path,
        "rawQueryString": "",
        "headers": {"content-type": "application/json", **(headers or {})},
        "requestContext": {
            "accountId": "123456789012",
            "apiId": "api-id",
            "domainName": "example.invalid",
            "requestId": "gateway-request-id",
            "stage": "$default",
            "http": {"method": method, "path": path, "protocol": "HTTP/1.1", "sourceIp": "127.0.0.1", "userAgent": "test"},
        },
        "body": raw or None,
        "isBase64Encoded": base64_body,
    }


def rest_api_event(method: str, path: str, body: Any = None, *, headers: dict | None = None) -> dict:
    """API Gateway REST API (payload format 1.0)."""
    merged = {"content-type": "application/json", **(headers or {})}
    return {
        "resource": path,
        "path": path,
        "httpMethod": method,
        "headers": merged,
        "multiValueHeaders": {k: [v] for k, v in merged.items()},
        "queryStringParameters": None,
        "multiValueQueryStringParameters": None,
        "pathParameters": None,
        "stageVariables": None,
        "requestContext": {
            "accountId": "123456789012",
            "stage": "prod",
            "requestId": "gateway-request-id",
            "resourcePath": path,
            "httpMethod": method,
            "path": f"/prod{path}",
            "identity": {"sourceIp": "127.0.0.1", "userAgent": "test"},
        },
        "body": None if body is None else json.dumps(body),
        "isBase64Encoded": False,
    }
