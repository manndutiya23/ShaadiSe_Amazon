"""AWS Lambda entry point (handler path: ``app.handler.handler``).

One function accepts two kinds of invocation and runs the same pipeline for both (``app/core/service.py``):

1. **HTTP-style events** (API Gateway REST or HTTP API, Lambda Function URL, ALB): handed to Mangum, which runs the
   FastAPI app, so ``POST /v1/optimize`` and ``GET /health`` behave exactly as they do locally.
2. **A raw OptimizationRequest** (what a Step Functions task or ``aws lambda invoke`` would send): the event *is* the
   request. The return value is the OptimizationResult. A rejected request raises ``InvalidOptimizationRequest`` and an
   internal fault raises ``OptimizerFailure``, so a state machine can ``Catch`` them by error name.

How the two are told apart: HTTP-style events always carry ``requestContext`` (or ``httpMethod`` / ``rawPath``). An
OptimizationRequest has none of those keys (its schema forbids extra properties).

The handler only computes a proposal. It reads no database, writes nothing and publishes nothing.
"""

from __future__ import annotations

import uuid
from typing import Any

from mangum import Mangum

from app.core.service import OptimizerFault, RequestRejected, run_optimization
from app.main import app

_http = Mangum(app, lifespan="off")

_HTTP_KEYS = ("requestContext", "httpMethod", "rawPath")
_MAX_LISTED = 5


class InvalidOptimizationRequest(Exception):
    """The raw event is not a valid OptimizationRequest. The message lists JSON pointers and rule names only."""


class OptimizerFailure(Exception):
    """The optimizer failed on its own side (a result that broke the shared contract, or any unexpected exception).
    The message is always the same generic text; the real cause is in the CloudWatch log line for the same request id."""


def is_http_event(event: Any) -> bool:
    return isinstance(event, dict) and any(key in event for key in _HTTP_KEYS)


def handler(event: Any, context: Any = None) -> Any:
    if is_http_event(event):
        return _http(event, context)
    return _invoke(event, context)


def _invoke(event: Any, context: Any) -> dict[str, Any]:
    request_id = str(getattr(context, "aws_request_id", "") or uuid.uuid4())
    if not isinstance(event, dict):
        raise InvalidOptimizationRequest("The event must be a JSON object holding an OptimizationRequest.")
    try:
        return run_optimization(event, request_id=request_id, entry="invoke")
    except RequestRejected as exc:
        listed = "; ".join(f"{d.get('path', '/')} ({d.get('rule', '?')})" for d in exc.details[:_MAX_LISTED])
        more = f" and {exc.total - _MAX_LISTED} more" if exc.total > _MAX_LISTED else ""
        raise InvalidOptimizationRequest(f"{exc.total} schema violation(s): {listed}{more}") from None
    except OptimizerFault:
        raise OptimizerFailure("The optimizer could not produce a valid result.") from None
