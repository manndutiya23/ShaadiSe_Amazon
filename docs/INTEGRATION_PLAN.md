# ShaadiSe — Integration Plan

**Current phase:** C1 — runnable local workspace and independent implementation skeletons (active). C0 is complete. Product, architecture, technology and contract baselines are frozen in `docs/PROJECT_BRIEF.md`, `docs/DECISIONS.md` and `packages/contracts/schemas/`.

## C0 — Product, architecture and contract baseline (complete)

- Product promise, scope, three-tier sequence and demo story reviewed.
- Architecture A selected and frozen.
- File ownership and shared-contract stewardship committed.
- JSON Schema Draft 2020-12 in `packages/contracts/schemas/` set as canonical.
- Guest age input restricted to `ageGroup` only.
- Venue coordinates frozen: metres, top-left origin, +X right, +Y down, clockwise `rotationDegrees` from +X; Three.js mapping is `(x,y) → (x,0,y)` with rotation `-rotationDegrees` about +Y (changed 18 Dec, see `DECISIONS.md`).
- npm workspaces, Node 26, React/Vite, Hono and Python 3.14/FastAPI/Mangum baseline selected.

**Exit:** complete. C0 is the approved product, architecture and contract baseline.

## C1 — Runnable local workspace and independent skeletons (active)

- Mann owns root npm workspace, root scripts/lockfile, Hono API scaffold, infrastructure boundary and shared-contract stewardship.
- Laksh owns React/Vite frontend in `apps/web/**`; uses shared fixtures and canonical venue geometry.
- Gandharva owns Python 3.14/FastAPI optimizer in `services/optimizer/**`; uses Mangum for Lambda adaptation and committed optimizer schemas.
- A clean clone installs all JavaScript workspaces with one root lockfile.
- Web and Node API run together; web displays API health.
- Python optimizer runs locally inside its isolated virtual environment and exposes its health endpoint.
- Keep product feature work inside each workstream; do not expand shared contracts without coordination.

**Exit:** clean local install; frontend and API start; optimizer starts independently; health endpoints respond. This does not prove AWS deployment.

## C2 — Independently testable components

- Mann: event persistence, S3 upload path/adapter, role checks and API contract tests.
- Laksh: guest import review UI, venue editing, seating view, locks and responsive states against fixtures.
- Gandharva: capacity, family/couple/guardian, dietary, lock and spatial constraints with deterministic tests.

**Exit:** reproducible artifact and known limitations per owner.

## C3 — Local end-to-end slice

Synthetic guests + venue persisted locally; Node starts optimization; Python returns a proposal; frontend renders it; uniqueness/capacity and lock invariants are validated.

**Exit:** local guest/venue → optimization → visible proposal.

## C4 — AWS-backed end-to-end slice

- Cognito owner path; S3 upload → Lambda ingestion → DynamoDB.
- API Gateway invokes Hono Node Lambda; Node starts Step Functions.
- **Gandharva** supplies and tests the Python 3.14 Lambda-ready optimizer artifact/handler through Mangum, preserving the local FastAPI path and canonical optimizer contracts.
- **Mann** owns provisioning/deployment configuration and least-privilege IAM for the optimizer function, Step Functions workflow and Node-side integration.
- Mann and Gandharva jointly verify a real optimizer Lambda invocation and inspect CloudWatch evidence. The optimizer returns a proposal only; Node-owned workflow logic validates and persists it.
- UI shows workflow status/result; CloudWatch captures useful logs.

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
