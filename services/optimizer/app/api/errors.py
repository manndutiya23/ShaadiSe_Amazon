"""Shared HTTP error plumbing: the error envelope, request ids and catch-all handlers.

Envelope (docs/API_CONTRACT.md): ``{"error": {"code", "message", "details"}, "requestId"}``. Codes match the Node API
(``VALIDATION_ERROR``, ``NOT_FOUND``, ``INTERNAL_SERVER_ERROR``). Stack traces, exception text and submitted values are
never returned; they stay in the server log, tied to the request id.
"""

from __future__ import annotations

import logging
import uuid
from typing import Any

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

logger = logging.getLogger("shaadise.optimizer")

_HTTP_ERRORS = {
    404: ("NOT_FOUND", "The requested resource was not found."),
    405: ("METHOD_NOT_ALLOWED", "The method is not allowed for this resource."),
}


def request_id_for(request: Request) -> str:
    """Server-generated id, the same for the whole request. A caller-supplied ``x-request-id`` is NOT trusted (same
    rule as the Node API); it could be forged or carry log-breaking characters. On Lambda behind API Gateway the id is
    the Lambda request id, so the response, the log line and CloudWatch's own ``RequestId`` match."""
    cached = getattr(request.state, "request_id", None)
    if cached:
        return cached
    aws = request.scope.get("aws.context")  # set by Mangum
    request_id = str(getattr(aws, "aws_request_id", "") or uuid.uuid4())
    request.state.request_id = request_id
    return request_id


def error_response(status: int, code: str, message: str, request_id: str, details: list[Any] | None = None):
    body = {"error": {"code": code, "message": message, "details": details or []}, "requestId": request_id}
    return JSONResponse(status_code=status, content=body, headers={"x-request-id": request_id})


def install_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(StarletteHTTPException)
    async def http_error(request: Request, exc: StarletteHTTPException):
        code, message = _HTTP_ERRORS.get(exc.status_code, ("REQUEST_ERROR", "The request could not be processed."))
        return error_response(exc.status_code, code, message, request_id_for(request))

    @app.exception_handler(Exception)
    async def unexpected_error(request: Request, exc: Exception):
        request_id = request_id_for(request)
        # Safety net for a bug outside run_optimization. Diagnostics go to the log only.
        logger.error(
            "event=unhandled_error entry=http requestId=%s errorName=%s", request_id, type(exc).__name__, exc_info=exc
        )
        return error_response(500, "INTERNAL_SERVER_ERROR", "An unexpected error occurred.", request_id)
