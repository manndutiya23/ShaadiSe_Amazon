"""POST /v1/optimize — validate request, compute proposal, validate result.

Errors follow the shared envelope in docs/API_CONTRACT.md:
``{"error": {"code", "message", "details"}, "requestId"}``. No stack traces, no
submitted values and no raw exception text are ever returned.
"""

from __future__ import annotations

import json
import logging
import uuid
from typing import Any

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from app.core.service import RequestRejected, ResultInvalid, run_optimization

logger = logging.getLogger("shaadise.optimizer")

router = APIRouter()


def _request_id(request: Request) -> str:
    supplied = request.headers.get("x-request-id", "").strip()
    if supplied:
        return supplied[:128]
    aws = request.scope.get("aws.context")  # set by Mangum on Lambda: lets API logs match CloudWatch's request id
    return str(getattr(aws, "aws_request_id", "") or uuid.uuid4())


def _error(status: int, code: str, message: str, request_id: str, details: list[Any] | None = None):
    body = {"error": {"code": code, "message": message, "details": details or []}, "requestId": request_id}
    return JSONResponse(status_code=status, content=body, headers={"x-request-id": request_id})


@router.post("/v1/optimize")
async def optimize_endpoint(request: Request):
    request_id = _request_id(request)

    try:
        payload = json.loads(await request.body())
    except (ValueError, UnicodeDecodeError):
        logger.info("event=optimize outcome=rejected entry=http requestId=%s reason=not_json", request_id)
        return _error(400, "VALIDATION_ERROR", "The request body is not valid JSON.", request_id)

    try:
        result = run_optimization(payload, request_id=request_id, entry="http")
    except RequestRejected as exc:
        return _error(400, "VALIDATION_ERROR", "The request contains invalid fields.", request_id, exc.details)
    except ResultInvalid:
        return _error(500, "INTERNAL_ERROR", "The optimizer could not produce a valid result.", request_id)

    return JSONResponse(content=result, headers={"x-request-id": request_id})
