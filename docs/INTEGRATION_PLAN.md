# ShaadiSe — Integration Plan

Checkpoints are relative to the 72-hour window; adjust clock times, not sequence or exit conditions.

## C0 — Contract and environment freeze

Freeze repo/package manager/branching; guest, venue, table/chair, constraint, assignment, optimizer and revision schemas; coordinate units/origin/rotation; IDs/timestamps/errors/snapshot semantics; fixtures/mock mode; AWS account/region/quotas/Cognito/Bedrock/S3/DynamoDB/Lambda/Step Functions/deployment feasibility. Verify Amplify/App Runner and fallback. Deploy one minimal AWS path. Confirm seed dataset/demo.

**Exit:** all workstreams can begin against committed contracts/fixtures; at least one AWS path deployed and verified.

## C1 — Independent skeletons

- Mann: Node API, health, auth verification and AWS environment.
- Laksh: web shell, 2D from fixture, 3D reads same fixture.
- Gandharva: FastAPI skeleton, JSON Schema validation and deterministic fixture response.

**Exit:** all three run independently.

## C2 — Independently testable components

- Mann: event persistence, S3 upload, role checks and contract tests.
- Laksh: import review UI, venue editing, seating view, locks and responsive states.
- Gandharva: capacity, family/couple, dietary, lock and spatial tests.

**Exit:** reproducible artifact and known limitations per owner.

## C3 — Local end-to-end slice

Synthetic guests + venue persisted; Node starts optimization; Python returns proposal; frontend renders; user reviews; uniqueness/capacity validated.

**Exit:** local guest/venue → optimization → visible proposal.

## C4 — AWS-backed end-to-end slice

Cognito owner path; S3 upload → Lambda ingestion → DynamoDB; Node starts Step Functions; workflow calls Python and validates/persists proposal; UI status/result; CloudWatch logs.

**Exit:** repeatable deployed workflow from clean browser, no manual DB edits.

## C5 — Differentiators

Bedrock preview and approval; approved constraint feeds optimizer; 2D/3D sync; coordinator permissions; published guest lookup; exports.

**Exit:** Tier 2 demonstrable and truthful.

## C6 — Release and demo freeze

No new features; release blockers/high ROI polish only. Clean-browser demo; synthetic data repeatable; test invalid CSV, optimizer failure, duplicate start, capacity/assignment, revoked coordinator, invalid guest token and stale revision. Verify AWS claims/logs; backup recording and labelled fallback.

**Exit:** stable release, repeatable demo, all three owners sign off.

## Integration rules

Integrate early; use shared fixtures; no silent interface changes; update schema/types/fixtures/tests/docs together; no final-night mega-merge; reserve deployment/QA/video time.
