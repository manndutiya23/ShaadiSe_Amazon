# ShaadiSe — Integration Plan

**Current focus:** C3 local optimizer integration is wired across the Node API, Python optimizer and React seating planner; local verification remains outstanding. Remaining C2 components continue independently. C0 is complete; C1 foundations are committed. Product, architecture, technology and contract baselines are frozen in `docs/PROJECT_BRIEF.md`, `docs/DECISIONS.md` and `packages/contracts/schemas/`.

## C0 — Product, architecture and contract baseline (complete)

- Product promise, scope, three-tier sequence and demo story reviewed.
- Architecture A selected and frozen.
- File ownership and shared-contract stewardship committed.
- JSON Schema Draft 2020-12 in `packages/contracts/schemas/` set as canonical.
- Guest age input restricted to `ageGroup` only.
- Venue coordinates frozen: metres, top-left origin, +X right, +Y down, clockwise `rotationDegrees` from +X; Three.js mapping is `(x,y) → (x,0,y)` with rotation `-rotationDegrees` about +Y (changed 18 Dec, see `DECISIONS.md`).
- npm workspaces, Node 26, React/Vite, Hono and Python 3.14/FastAPI/Mangum baseline selected.

**Exit:** complete. C0 is the approved product, architecture and contract baseline.

## C1 — Runnable local workspace and independent foundations (substantially committed)

- Mann owns root npm workspace, root scripts/lockfile, Hono API scaffold, infrastructure boundary and shared-contract stewardship.
- Laksh owns React/Vite frontend in `apps/web/**`; the app shell, dashboard and venue workspace/2D/3D components are committed.
- Gandharva owns Python 3.14/FastAPI optimizer in `services/optimizer/**`; deterministic optimizer, shared-schema validation and Lambda adapter are committed.
- A clean clone installs all JavaScript workspaces with one root lockfile.
- Local combined startup and service health checks still need a fresh verification run in the integrated branch.

**Exit:** record clean setup and runtime health evidence for the three services.

## C2 — Independently testable product components (partially complete)

- Mann: event persistence, S3 upload path/adapter, role checks and complete API contract tests remain future tasks.
- Laksh: venue editing and 2D/3D components exist. Guest CSV import and the first seating planner/results UI are committed; manual assignment editing, custom constraints and a full publish/review workflow remain incomplete.
- Gandharva: capacity, family/couple/guardian, dietary, lock and spatial behavior has substantial deterministic test coverage; see `services/optimizer/PROGRESS.md`.

**Exit:** each owner demonstrates a reproducible artifact with known limitations.

## C3 — Local optimizer integration (in progress)

- The local server composes the local-only optimization router through `apps/api/src/local-app.ts`.
- `POST /events/{eventId}/optimizations` accepts the optimization request and starts a local run.
- Node calls FastAPI `POST /v1/optimize`, checks the response envelope/run identity and stores the proposal in process memory.
- `GET /events/{eventId}/optimizations/{runId}` exposes status and the optimizer proposal for polling.
- The Lambda entrypoint imports the plain `app`; it does not mount the process-local route or store.
- API tests cover request acceptance, optimizer response/failure, malformed input, duplicate run IDs and the Lambda route boundary.

**Frontend wiring now committed:** the Seating planner builds a schema-shaped guest projection, submits through Vite's `/api` proxy, polls the run status and renders assignments, unseated guests, violations and explanations. The current proposal also feeds the shared 3D figurines and selected-table guest list. The request sends `mode: mixed` because the schema requires it; the current optimizer's solver does not branch on that field. Explicit custom constraints are currently sent as an empty array.

**Not yet verified:** the API tests and web/API typecheck/build still need to run in a clean checkout; a real Node → FastAPI process run and browser walkthrough are pending. Guest and venue persistence remain browser-local mocks, and this workflow is not AWS-backed.

**Exit:** clean local install; all three services start; local guest/venue request → Python optimizer → Node proposal endpoint → visible frontend result; assignment uniqueness, table/chair references, lock preservation and table-capacity invariants are checked.

## C4 — AWS-backed end-to-end slice

- Cognito owner path; S3 upload → Lambda ingestion → DynamoDB.
- API Gateway invokes Hono Node Lambda; Node starts Step Functions.
- **Gandharva** supplies and tests the Python 3.14 Lambda-ready optimizer artifact/handler through Mangum, preserving the local FastAPI path and canonical optimizer contracts.
- **Mann** owns provisioning/deployment configuration and least-privilege IAM for the optimizer function, Step Functions workflow and Node-side integration.
- Mann and Gandharva jointly verify a real optimizer Lambda invocation and inspect CloudWatch evidence. The optimizer returns a proposal only; Node-owned workflow logic validates and persists it.
- UI shows workflow status/result; CloudWatch captures useful logs.

**Existing evidence:** the optimizer Lambda itself was deployed and invoked manually in `ap-south-1`; this is not the C4 workflow. API Gateway, Step Functions, Node Lambda, DynamoDB and S3 ingestion remain unconnected/unverified.

**Exit:** repeatable deployed workflow from a clean browser, with no manual database edits.

## C5 — Differentiators

Bedrock preview/approval; approved constraint feeds optimizer; 2D/3D sync; coordinator permissions; published guest lookup; exports.

**Exit:** Tier 2 demonstrable and truthful.

## C6 — Release and demo freeze

No new features; release blockers/high-ROI polish only. Clean-browser demo; synthetic data repeatable; test invalid CSV, optimizer failure, duplicate start, capacity/assignment, revoked coordinator, invalid guest token and stale revision. Verify AWS claims/logs; prepare backup recording and clearly labelled fallback.

**Exit:** stable release, repeatable demo, all three owners sign off.

## Integration rules

- Integrate early; do not wait for a final mega-merge.
- Use shared fixtures and canonical schemas.
- No silent interface/schema changes.
- A contract change updates schema, types/validators, fixtures, tests and docs together.
- If an upstream component is late, use the committed fixture and label it as a mock.
- Reserve deployment, end-to-end QA and demo/video time.
