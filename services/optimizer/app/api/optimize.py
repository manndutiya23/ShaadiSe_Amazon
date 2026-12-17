"""POST /v1/optimize — validate request, compute proposal, validate result.

Errors follow the shared envelope in docs/API_CONTRACT.md (see ``app/api/errors.py``). No stack traces, no submitted
values and no raw exception text are ever returned.
"""

from __future__ import annotations

import json
import logging

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from app.api.errors import error_response, request_id_for
from app.core.service import OptimizerFault, RequestRejected, run_optimization

logger = logging.getLogger("shaadise.optimizer")

router = APIRouter()


@router.post("/v1/optimize")
async def optimize_endpoint(request: Request):
    request_id = request_id_for(request)

    try:
        payload = json.loads(await request.body())
    except (ValueError, UnicodeDecodeError):
        logger.info("event=optimize outcome=rejected entry=http requestId=%s reason=not_json", request_id)
        return error_response(400, "VALIDATION_ERROR", "The request body is not valid JSON.", request_id)

    try:
        result = run_optimization(payload, request_id=request_id, entry="http")
    except RequestRejected as exc:
        return error_response(400, "VALIDATION_ERROR", "The request contains invalid fields.", request_id, exc.details)
    except OptimizerFault:
        return error_response(500, "INTERNAL_SERVER_ERROR", "An unexpected error occurred.", request_id)

    return JSONResponse(content=result, headers={"x-request-id": request_id})
