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

- **Step 1 — contract validation and `POST /v1/optimize` skeleton** (2026-12-17)
  - `app/core/contracts.py` loads the 14 canonical schemas from `packages/contracts/schemas/`
    (nothing redefined) and validates with JSON Schema Draft 2020-12, `uuid` and `date-time` formats on.
    Lookup order: `SHAADISE_SCHEMA_DIR`, bundled `app/contract_schemas` (Lambda build will copy it), repo path.
  - `POST /v1/optimize`: validates request, calls `optimize()`, validates result before returning.
    Errors use the `docs/API_CONTRACT.md` envelope (`error.code/message/details`, `requestId`; `x-request-id`
    header is echoed or generated). Error details hold JSON pointers and rule names only, never submitted values.
  - `optimize()` is a **placeholder**: it returns a schema-valid `status: "failed"`, `errorCode: "NOT_IMPLEMENTED"`
    result. It is not a seating proposal.
  - Added synthetic fixture `tests/fixtures/optimization-request.valid.json` (10 guests, 4 tables, 3 venue objects,
    3 constraints) and `jsonschema==4.26.0` to `requirements.txt`.
  - Evidence: `pytest` 23 passed. Live check with uvicorn: valid fixture gives 200 with a schema-valid result;
    guest with numeric `age` gives 400 `VALIDATION_ERROR` pointing at `/guests/0`.
  - The 4 committed shared fixtures (guest, optimizer-guest, venue, constraint) all validate against their schemas.

- **Step 2 — baseline deterministic assignment** (2026-12-17)
  - `app/solver/assign.py`: pure, input-order independent. Active guests sorted by family then id; tables sorted by
    natural label order then id; each table filled up to `capacity`. Cancelled guests are never seated.
  - Not enough total capacity gives `status: "infeasible"`, a partial proposal, and an `INSUFFICIENT_CAPACITY`
    error violation listing the unseated guests. Otherwise `completed`. `metrics` are filled in.
  - `existingAssignments` (locks) are refused with `failed / NOT_IMPLEMENTED` until Step 5, so a lock is never
    silently ignored.
  - `app/core/semantics.py` rejects duplicate guest or table ids (400), which the schema cannot express.
  - Evidence: `pytest` 34 passed. Mutation check: allowing one seat over capacity made 4 tests fail; restored.
    Live uvicorn check on the fixture: `completed`, 10 assigned, 3 of 4 tables used, 0 violations.
  - This is **not** a good seating plan yet: it ignores families, constraints and venue geometry. The 450-guest test
    checks correctness only; no performance has been measured.

## Assumptions made (not decided by the contract; confirm with Mann)

- Validation failures return HTTP 400 (the API contract defines the error body but not the status code).
- Internal route name `POST /v1/optimize`.
- Table `capacity` is the seat limit; `chairs` is ignored and no `chairId` is assigned yet (capacity vs chairs is open).
- `infeasible` means a partial proposal plus an error violation; `changedGuestIds` is every placed guest when there
  are no existing assignments.
- Relationship strings in my fixture (`spouse`, `parent`, `child`) are my own guesses; no vocabulary is defined.

## Next

1. Step 3 — family grouping, oversized family splitting, couple and guardian preservation.
2. Steps 4-7 — core optimizer (capacity, families, constraints, locks, spatial, metrics).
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
