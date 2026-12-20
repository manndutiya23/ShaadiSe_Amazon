# ShaadiSe — Integration Plan

**Last updated:** 19 December 2026. **Current focus:** close out the deployed AWS Phase 1 path with one real Cognito-authenticated end-to-end optimization. The Node AWS routes, optimizer snapshot loader and Step Functions workflow are implemented and deployed; only the independent component paths and API health path have AWS execution evidence so far. See `docs/AWS_PHASE1_HANDOFF.md` and `docs/PROTOTYPE_STATUS.md`.

## C0 — Product, architecture and contract baseline (complete)

- Product scope, three-tier delivery sequence and demo story reviewed.
- Architecture A selected and frozen.
- Workstream path ownership and shared-contract stewardship committed.
- JSON Schema Draft 2020-12 under `packages/contracts/schemas/` is canonical.
- Guest age input is `ageGroup` only.
- Venue coordinates and npm/Node/React/Hono/Python baselines are frozen.

## C1 — Runnable local workspace and independent foundations (complete enough to build on)

- Mann owns the root workspace/tooling, Node API, AWS application integration and shared-contract stewardship.
- Laksh owns `apps/web/**`.
- Gandharva owns `services/optimizer/**`.
- Root npm lockfile is committed. A clean WSL install, typecheck and production build passed on 19 Dec 2026.
- C3 browser/frontend work is merged; see the frontend PR evidence and current status table.

## C2 — Independently testable product components (partially complete)

- **Mann:** deployed application resources, Node AWS adapters and the first event/optimization orchestration routes are implemented. Protected-route live verification is the immediate API task.
- **Laksh:** 2D/3D venue components, guest import UI and the first seating planner are implemented. Manual seating edits/locks, complete guest CRUD, publication/revisions, lookup and exports remain.
- **Gandharva:** deterministic optimizer, canonical request/result validation, S3-reference execution support and Lambda packaging are implemented. Continue validating the deployed workflow against the current canonical contracts and representative guest counts.

## C3 — Local optimizer integration (implemented; local evidence recorded)

- Local Node routes call the Python FastAPI optimizer and expose asynchronous POST/GET run endpoints.
- Frontend submits a schema-shaped guest/venue snapshot, polls the local Node endpoint and renders the proposal in the seating planner and 3D venue.
- The local route validates result identity, assignment uniqueness, references, capacity and lock preservation.
- The Phase 1 branch's API test run passed 22 tests on 19 Dec 2026. Web/API typecheck and production build also passed.
- The local in-memory run store is a development adapter; production Lambda uses the AWS implementation.

## C4 — AWS-backed optimization slice (deployed; 10-guest end-to-end smoke passed, target-scale acceptance pending)

### Deployed components and verified evidence

- API Gateway HTTP API → `shaadise-api` Node.js 26 Lambda is deployed. Public `GET /health` returned HTTP 200 on 19 Dec 2026 at 14:06 IST.
- Cognito User Pool and JWT authorizer are provisioned. Node production routes read the verified Cognito `sub` claim and enforce event ownership/coordinator membership.
- DynamoDB event/run/proposal access patterns and S3 immutable snapshot adapters are implemented.
- Node `POST /events/{eventId}/optimizations` persists a snapshot/run and starts the Step Functions state machine; `GET /events/{eventId}/optimizations/{runId}` inspects execution status, validates successful output and persists a proposal.
- The deployed Python optimizer accepts the canonical S3-reference envelope, reads only the event snapshot prefix, verifies SHA-256 and event/run identity, and returns a proposal.
- The Standard Step Functions state machine is deployed. A manual synthetic S3 snapshot execution `manual-synthetic-smoke-test-3` succeeded independently of Node.
- **New end-to-end evidence (19 Dec 2026):** real Cognito SRP login succeeded; protected event create/read returned HTTP 201/200. Authenticated `POST /events/17f6bdbd-a2c1-4371-a49d-548ccbc7df02/optimizations` returned HTTP 202 and the first status poll returned `completed`.
- Node returned a valid proposal for the 10-guest canonical fixture: **10 assigned, 0 unassigned, 0 violations**. Event ID: `17f6bdbd-a2c1-4371-a49d-548ccbc7df02`; venue ID: `91fe3103-fa17-4389-b950-23bb1b3610b0`; optimization run ID: `c7fb1af2-1323-498a-9fca-27eab49e67b5`.
- This run was initiated by the Node API and exercised the production S3 snapshot, Step Functions, Python optimizer and Node proposal-validation/persistence path. It is an integrated smoke test, not yet a target-scale benchmark.
- A separate real Lambda test with 450 synthetic guests produced 441 assignments and an approximately 83 KiB result.
- Node API package was uploaded to the existing Lambda. Root npm install/typecheck/build and all 22 API tests passed. The ZIP was 4,801,182 bytes; SHA-256 is recorded in `docs/AWS_PHASE1_HANDOFF.md`.

### Remaining C4 work and ownership

**Mann — Node API, Cognito and application persistence**

Completed:
- Real Cognito SRP authentication using the provisioned test owner.
- Protected event create/read through API Gateway and Node; create returned 201 and read returned 200.
- Node-started 10-guest optimization; accepted with 202 and completed on the first status poll.
- Proposal returned by the API: 10 assigned, 0 unassigned, 0 violations.

Remaining:
1. Completed: direct DynamoDB consistent reads confirm event/run/proposal; `describe-execution` confirms `SUCCEEDED`; S3 `head-object` and version-specific download confirm metadata and matching SHA-256.
2. Completed: unauthenticated `GET /events/{eventId}` returned HTTP 401 from API Gateway. A second-user ownership-denial test is optional additional coverage.
3. Capture relevant CloudWatch logs/request IDs and keep the live console configuration aligned with IaC.

**Gandharva — Python optimizer and Step Functions**
1. Verify the deployed S3-reference loader and workflow match the canonical `OptimizationExecutionInput` and `OptimizationResult` schemas.
2. Run representative 400–500 guest cases through Step Functions, preferably using the Node-started path for the final joint run.
3. Check assigned/unassigned counts, capacity, duplicate guests/chairs, locked table/chair/guest assignments and all hard-constraint violations.
4. Inspect Step Functions and optimizer CloudWatch logs; resolve optimizer/workflow failures and document a known-good large input/output.
5. Gandharva has a working scoped IAM role; use that role for optimizer/workflow operations. Do not exchange root credentials or access keys.

**Joint acceptance**
- Extend the successful 10-guest smoke test to a representative 400–500 guest request through Cognito → Node → S3 → Step Functions → Python optimizer → Node validation/proposal persistence.
- Confirm the final proposal can be read back through the Node API and the result is tied to the correct event/run IDs.
- Save reproducible evidence and update `docs/PROTOTYPE_STATUS.md`.

**C4 exit:** a repeatable real Cognito-authenticated Node-started run completes for 400–500 guests with valid output, persisted proposal, authorization checks and traceable logs. The 10-guest integrated smoke test is an important first pass but does not by itself satisfy target-scale acceptance.

## C5 — Differentiators

- Groq interprets instructions into a pending structured constraint preview; user approval is required before optimization.
- Owners can invite, list and revoke coordinators through Cognito and event-scoped DynamoDB membership records. Node enforces active membership on every coordinator-authorized operation; publishing and team management remain owner-only.
- Complete the published guest lookup, QR/share flow and exports.
- Complete manual seating edits, locks, review/publish/revision flows and 2D/3D synchronization.

**Exit:** Tier 2 capabilities work in the integrated product and are demonstrated truthfully.

## C6 — Release and demo freeze

- No new features unless they close a high-impact release blocker.
- Verify the clean-browser product path and realistic synthetic 400–500 guest dataset.
- Test optimizer failure, invalid requests, duplicate starts, capacity/assignment invariants, ownership denial and failed workflow status.
- Capture AWS evidence, prepare a clearly labelled fallback recording and confirm demo/video readiness.

**Exit:** repeatable release/demo; all three workstream owners sign off.

## Integration rules

- Integrate early; do not wait for a final mega-merge.
- Use the canonical schemas and shared fixtures.
- No silent contract changes; schema, types/validators, fixtures, tests and docs move together.
- Keep Node as the owner of application authorization and persistence. The Python optimizer returns proposals only and never writes application state.
- Mark component, local and AWS verification separately; never upgrade a status based only on committed source code.
