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

from app.core.contracts import ContractValidationError, validate_request, validate_result
from app.core.optimizer import optimize
from app.core.semantics import validate_request_semantics

logger = logging.getLogger("shaadise.optimizer")

router = APIRouter()


def _request_id(request: Request) -> str:
    supplied = request.headers.get("x-request-id", "").strip()
    return supplied[:128] if supplied else str(uuid.uuid4())


def _error(status: int, code: str, message: str, request_id: str, details: list[Any] | None = None):
    body = {"error": {"code": code, "message": message, "details": details or []}, "requestId": request_id}
    return JSONResponse(status_code=status, content=body, headers={"x-request-id": request_id})


@router.post("/v1/optimize")
async def optimize_endpoint(request: Request):
    request_id = _request_id(request)

    try:
        payload = json.loads(await request.body())
    except (ValueError, UnicodeDecodeError):
        return _error(400, "VALIDATION_ERROR", "The request body is not valid JSON.", request_id)

    try:
        validate_request(payload)
        validate_request_semantics(payload)
    except ContractValidationError as exc:
        logger.info("request rejected: %d schema violation(s) requestId=%s", exc.total, request_id)
        return _error(400, "VALIDATION_ERROR", "The request contains invalid fields.", request_id, exc.details)

    result = optimize(payload)

    try:
        validate_result(result)
    except ContractValidationError as exc:
        # Our own bug, not the caller's. Log rule names only; never return internals.
        logger.error("optimizer produced an invalid result: %s requestId=%s", exc.details[:3], request_id)
        return _error(500, "INTERNAL_ERROR", "The optimizer could not produce a valid result.", request_id)

    return JSONResponse(content=result, headers={"x-request-id": request_id})
