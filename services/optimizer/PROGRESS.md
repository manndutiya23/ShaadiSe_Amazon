# Optimizer progress (Gandharva)

Owner: Gandharva. Path: `services/optimizer/**`. Branch: `feat/optimizer-core-and-lambda`.
Only evidence-backed statements go here. Nothing here is deployed to AWS.

## Done

- **Step 0 — local setup baseline** (2026-12-17)
  - Python 3.14.11 installed (user scope) and `services/optimizer/.venv` created.
  - Pinned runtime deps from `requirements.txt` install cleanly on Python 3.14.11
    (fastapi 0.168.1, uvicorn 0.58.0, mangum 0.22.0, pydantic 2.14.4).
  - `GET /health` verified locally: HTTP 200, `{"status":"ok","service":"shaadise-optimizer"}`
    (uvicorn on 127.0.0.1:8000).
  - Added `requirements-dev.txt` (pytest 9.2.0, httpx2 2.18.1 (Starlette deprecates plain httpx for TestClient)), `pytest.ini`, `tests/test_health.py`.

## Next

1. Step 1 — request/result JSON Schema validation and `POST /v1/optimize` skeleton.
2. Steps 2-7 — core optimizer (capacity, families, constraints, locks, spatial, metrics).
3. Steps 8-12 — Lambda handler, reproducible zip, emulator smoke test, invoke script.
4. Steps 13-14 — real AWS invocation + CloudWatch evidence (needs Mann).
5. Steps 15-16 — constraint validator and Bedrock candidate-constraint support (offline only).

## Open questions (to Mann / Laksh)

Messages drafted for Gandharva to send; no answers received yet.

- Mann: invocation payload shape (HTTP-style event vs raw `OptimizationRequest`), S3 pointer vs inline
  request, Lambda region/architecture/memory/timeout, who uploads the zip, IAM/profile for invoke test,
  copying schemas into the zip at build time, route name `POST /v1/optimize`, contract gaps
  (relationship vocabulary, `mode`, `objectiveWeights`, constraint `parameters`, `relationship_group` IDs,
  `infeasible` meaning, capacity vs chairs), candidate-constraint schema for Bedrock.
- Laksh: is `position` a centre or top-left, and rotation pivot; how violation codes/explanations are shown.
