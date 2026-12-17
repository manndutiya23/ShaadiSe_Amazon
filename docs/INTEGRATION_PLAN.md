# ShaadiSe — Integration Plan

**Current phase:** Documentation and contract refinement only. The checkpoints below are the future 72-hour implementation sequence; they are not a request to start coding or deploying now. Preserve the order when implementation begins.

## C0 — Documentation and contract baseline (current)

- Align README, project brief, architecture, API contract, data model, decisions log, service map and workstream handoffs.
- Record Architecture A (serverless) as the selected design.
- Keep all decision statuses Pending until implementation/verification; record unresolved implementation choices separately.
- Ensure the guest contract accepts `ageGroup` only; numeric `age` is not collected, imported or stored.
- Accurately classify committed schemas and fixtures as draft artifacts; identify missing fixtures and validation tooling without claiming they are complete.
- Keep this phase documentation-only. Do not require an AWS deployment, live credentials, runtime setup or application code to exit C0.

**Exit:** documentation is internally consistent, committed artifacts are accurately described, and open implementation decisions are visible. No code or AWS proof is required for this documentation checkpoint.

## C1 — Independent implementation skeletons (future)

- Mann: Node API Lambda handler, API Gateway route, health/auth path and local development setup.
- Laksh: web shell, 2D venue editor using a shared fixture, 3D view reading the same fixture.
- Gandharva: FastAPI optimizer runnable locally and packaged for Python Lambda through an ASGI adapter.

**Exit:** all three workstreams run/test independently; frontend and optimizer can be exercised without the full backend.

## C2 — Independently testable components (future)

- Mann: event persistence, S3 upload, role checks and contract tests.
- Laksh: import review UI, venue editing, seating view, locks and responsive states.
- Gandharva: capacity, family/couple, dietary, lock and spatial tests.

**Exit:** reproducible artifact and known limitations per owner.

## C3 — Local end-to-end slice (future)

Synthetic guests + venue persisted locally; Node starts optimization; Python returns a proposal; frontend renders it; uniqueness/capacity and lock invariants are validated.

**Exit:** local guest/venue → optimization → visible proposal.

## C4 — AWS-backed end-to-end slice (future)

Cognito owner path; S3 upload → Lambda ingestion → DynamoDB; API Gateway invokes Node Lambda; Node starts Step Functions; workflow invokes Python optimizer Lambda, validates and persists the proposal; UI shows status/result; CloudWatch captures useful logs.

**Exit:** repeatable deployed workflow from a clean browser, with no manual database edits.

## C5 — Differentiators (future)

Bedrock preview and approval; approved constraint feeds optimizer; 2D/3D sync; coordinator permissions; published guest lookup; exports.

**Exit:** Tier 2 demonstrable and truthful.

## C6 — Release and demo freeze (future)

No new features; release blockers/high-ROI polish only. Clean-browser demo; synthetic data repeatable; test invalid CSV, optimizer failure, duplicate start, capacity/assignment, revoked coordinator, invalid guest token and stale revision. Verify AWS claims/logs; prepare backup recording and clearly labelled fallback.

**Exit:** stable release, repeatable demo, all three owners sign off.

## Integration rules

Integrate early once implementation starts; use shared fixtures; no silent interface changes; update schema/types/fixtures/tests/docs together; no final-night mega-merge; reserve deployment/QA/video time.
