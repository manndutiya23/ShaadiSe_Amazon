# Final Sprint — Integration, Acceptance and Release

**Last updated:** 20 December 2026  
**Working baseline:** `main` after merge of PR #19 (`8df6c3a3`)  
**Purpose:** turn the separately implemented frontend, AWS backend and optimizer into one coherent, repeatable ShaadiSe product journey. This plan is the current integration task board; the Project Brief remains the product and contract specification.

## 1. The outcome we are shipping

A wedding organizer can sign in, import a realistic guest list, edit a venue in 2D and 3D, describe and approve seating preferences, generate a seating plan, review and publish it, and give guests a QR/link to find their own table. The same persisted plan can produce useful exports.

The final demo should prove this journey rather than attempt to demonstrate every screen or edge case. Do not add features unless they fix a core-flow blocker or materially improve user impact, judging evidence, reliability or demo clarity.

## 2. Honest status snapshot

Status labels mean:
- **Implemented:** code/UI/API exists.
- **Connected:** the relevant components call one another in the intended path.
- **Verified:** the connected path has been executed with recorded evidence.
- **Pending:** do not present it as complete until the acceptance test passes.

| Area | Current status | What is still needed |
|---|---|---|
| AWS foundation | **Deployed; basic verification passed** | Feature-level end-to-end acceptance and production-origin CORS |
| Cognito sign-in / API target | **Frontend foundation exists** | One consistent owner/coordinator event context across all stores |
| Node API, DynamoDB and S3 adapters | **Implemented and deployed** | Verify each new feature route with real event data |
| Guest CSV UI | **UI implemented; mock-backed** | Presigned S3 import flow, status polling and persisted guest refresh |
| Guest CRUD | **API implemented; UI mock-backed** | Connect list/create/update/cancel actions |
| Venue 2D/3D editor | **Visual sync implemented; save is mock-backed** | GET/PUT venue persistence against the same AWS event |
| Constraints and Groq interpretation | **AI request/preview exists; approved rules are local** | Persist rules and load approved rules before optimization |
| AWS optimizer orchestration | **10-guest Node-started end-to-end run verified** | 400–500 guest Node-started run using the actual integrated event data |
| Standalone optimizer scale | **450-guest Lambda run recorded** | Repeat through the full Node → S3 → Step Functions → optimizer → Node path |
| Seating draft / manual edits / publication | **UI and backend APIs implemented separately** | Connect store and screens to persistent draft, assignments, validation and revisions |
| Coordinator/team | **Frontend calls live APIs** | Verify invite → first login → role restrictions → revocation |
| Guest QR issuance | **Invitation manager calls live APIs** | Verify using persisted guests and a published AWS revision |
| Public guest lookup | **Token request path calls live API** | Verify a real issued token resolves only the published assignment |
| Exports | **AWS upload/download flow exists in frontend** | Verify against an AWS-persisted published revision |
| Public frontend URL | **Not deployed** | Deploy to Amplify (or selected host) after integration acceptance |

### Deployment evidence already recorded

- Terraform apply completed successfully: `0 added, 1 changed, 0 destroyed` on the recovery apply.
- API Gateway `$default` stage has the `POST /guest-lookup` throttling rule (5 requests/second, burst 20).
- Live `GET /health` returned HTTP 200 from `shaadise-api`.
- The API test suite passed 79/79 tests; root typecheck and production build passed before the infrastructure-only stage-ordering fix.
- The 10-guest authenticated optimization run used Cognito → Node → S3 → Step Functions → Python optimizer → Node proposal validation/persistence and returned 10 assigned, 0 unassigned and 0 violations.
- A separate 450-guest Lambda invocation returned 441 assignments. This is not equivalent to a 450-guest Node-started end-to-end acceptance run.

The above evidence proves the deployed foundation and the earlier optimization slice. It does **not** prove the newly added guest, venue, import, seating, publication, invitation or export paths end to end.

## 3. Workstream ownership

Ownership is accountability for a testable deliverable. Keep changes in each person's workstream and ask before changing another owner's files or a shared contract.

### Mann — integration lead, event/auth boundary, Node API and AWS

**Primary ownership**
- Establish one canonical event context for AWS mode. The same resolved `eventId` must be consumed by venue, guests, constraints, optimizer, seating draft, revisions, team and exports.
- Resolve owner versus coordinator access without accidentally creating an owner event for a coordinator or mixing demo/local IDs with AWS IDs.
- Own Cognito/API configuration, shared API contracts, backend route/adaptor defects, authorization, DynamoDB/S3 behavior and deployment configuration.
- Provide and review the frontend's agreed service/API boundary. Do not let frontend pages invent request/response shapes.
- Keep local mode usable, but make AWS mode explicit and prevent mock data from appearing as if it were persisted.
- Own production API configuration, CloudWatch evidence, CORS allowlist and final AWS release verification.

**Known integration risks to resolve**
- `GuestProvider` currently resolves an AWS event while `VenueProvider` still loads `DEMO_EVENT_ID` through the mock venue service. Event identity must be centralized before live persistence is enabled.
- The web Cognito client configuration requires `VITE_COGNITO_CLIENT_ID`; the code's fallback is empty.
- The current Terraform CORS allowlist defaults to local development origins. Add the exact final frontend origin before Amplify deployment; do not use a wildcard for credentials.
- Check the deployed Lambda environment and route registration without exposing secret values.

**Deliverables**
1. Short event-context/API contract note and a single event-resolution implementation or agreed interface.
2. Authenticated owner and coordinator event-resolution tests.
3. Backend/API fixes required by the connected frontend, with route tests.
4. An integration smoke-test checklist and recorded evidence (request IDs/run IDs, aggregate counts only).
5. Production environment/CORS/Amplify configuration and final AWS verification.

**Acceptance**
- Owner and coordinator both resolve the intended event consistently.
- No AWS screen silently falls back to demo guests or demo venue.
- API rejects unauthorized event access server-side.
- A real feature workflow can be traced through API Gateway, Node Lambda, DynamoDB/S3 and the relevant worker.
- Production CORS allows only the actual frontend origin(s).

### Laksh — frontend service integration and complete user journey

**Primary ownership:** `apps/web/**`, including typed browser service clients and feature stores. Coordinate event identity and API shapes with Mann before wiring.

**Deliverables in dependency order**
1. **Guest import and CRUD**
   - Connect `GuestsPage` / `guestStore` to `GET/POST /events/{eventId}/guests` and `PATCH/DELETE /events/{eventId}/guests/{guestId}`.
   - Implement `POST /events/{eventId}/imports`, exact-header presigned S3 PUT, `GET /events/{eventId}/imports/{importId}` polling and visible row-level imported/skipped/error results.
   - Refresh guests from DynamoDB after completion and after a browser reload.
   - The AWS importer is append-oriented and guest deletion is a soft cancellation. Do not present mock-only “replace all” or “clear list” behavior as a live destructive operation unless it is deliberately mapped to safe, explicit server operations.

2. **Venue persistence**
   - Replace `mockVenueService` in AWS mode with `GET/PUT /events/{eventId}/venue`.
   - Preserve the single canonical venue model and 2D/3D live synchronization.
   - Respect geometry versions and show save/loading/error states.
   - Confirm changes survive refresh and appear identically in both renderers.

3. **Constraint persistence and AI approval**
   - Load/create/update constraints through `GET/POST/PATCH /events/{eventId}/constraints`.
   - Keep Groq output as candidates only. User review/approval is required before persisting an active rule.
   - Ensure pending/rejected candidates are never sent as active optimizer constraints.

4. **Persistent seating lifecycle**
   - Load/create the draft with `GET/POST /events/{eventId}/seating/draft`.
   - Persist moves, swaps, family moves and locks via `PATCH /events/{eventId}/seating/assignments` using revision ID and expected version.
   - Apply a completed optimizer proposal to the server draft; do not leave the only copy in React state/localStorage.
   - Connect validate, reopen, publish, revisions and rollback endpoints.
   - Reload the current draft/revision from AWS after refresh.

5. **Finish the AWS user-facing flow**
   - Update `PublishPage`: AWS mode must not replace the review/publish experience with only `GuestInvitationManager`. Show the real AWS review/publish flow and invitation controls together.
   - Verify invitation issuance/revocation, token QR/link and public lookup against a persisted published revision.
   - Regression-test the existing AWS export upload/completion/download flow against a persisted revision.
   - Regression-test `TeamPage` with owner and coordinator roles.
   - Keep honest loading, empty, error, stale and permission-denied states.

**Acceptance**
- AWS mode reads/writes the same event records across screens; refreshing does not lose guests, venue, constraints, draft edits or published state.
- CSV outcomes are visible and no invalid row is silently imported.
- 2D edits remain synchronized with 3D after reload.
- The optimizer result is applied to a persistent draft, manually editable, validated and publishable.
- Guest QR lookup returns only the token holder's permitted published seating information.
- PDF/CSV exports download from the exact persisted revision and are correctly labelled.

### Gandharva — optimizer contract, quality, scale and reproducible acceptance

**Primary ownership:** `services/optimizer/**`, optimizer fixtures, repeatable test/benchmark evidence. Do not independently change Terraform, IAM, Step Functions definitions or Node-owned persistence.

**Deliverables**
1. Confirm the deployed optimizer's S3-reference input/output matches the canonical schemas in `packages/contracts/schemas/`.
2. Prepare a labelled, reproducible synthetic dataset of approximately 400–500 guests with meaningful family groups, relationships, dietary preferences, VIPs, venue objects and representative constraints. Do not use real guest personal data.
3. Verify determinism and result invariants: one assignment per guest, one guest per chair, table capacity, valid references, cancelled guest handling, locked table/chair/guest preservation and hard-constraint reporting.
4. Exercise infeasible and soft-compromise cases. The optimizer must explain compromises and must not silently relax hard constraints.
5. Run local/unit/scale tests and record dataset characteristics, runtime, assignment/unassigned counts, violations and limitations.
6. Pair with Mann for the full Cognito-authenticated, Node-started 400–500 guest AWS run after live guest/venue/constraint integration is ready.
7. Inspect Step Functions and optimizer CloudWatch evidence for the joint run; provide a known-good input/result reference and a concise demo explanation.

**Acceptance**
- The large run is initiated through the Node API, not only by invoking the optimizer Lambda directly.
- The returned proposal is persisted and readable through Node for the correct event/run.
- Counts and invariants are recorded; no unsupported “perfect” or production-scale claims are made.
- Locked assignments and hard constraints are demonstrably respected or reported infeasible.

## 4. Integration sequence and exit gates

Work can proceed in parallel within the ownership boundaries, but do not skip the gates.

### Gate 0 — shared baseline and contract freeze

- Everyone syncs from the merged `main` and works on short-lived feature branches/PRs.
- Mann publishes the event-context contract and confirms required web environment keys.
- Laksh and Gandharva confirm their API/schema expectations against `packages/contracts/`.
- No silent schema or route changes. Update schema, types/validators, fixtures, tests and docs together.

**Exit:** one event identity and stable guest/venue/constraint/optimization/seating contracts are agreed.

### Gate 1 — persistent data spine

Parallel work:
- Laksh + Mann: live guest CRUD/import and venue GET/PUT.
- Laksh: constraints GET/POST/PATCH and AI approval persistence.
- Gandharva: prepare and validate the 400–500 guest synthetic fixture and optimizer invariant report.

**Exit:** guests, venue and approved constraints are persisted in one AWS event, survive refresh, and can be read back by the optimizer path.

### Gate 2 — optimizer to persistent draft

- Feed persisted guests, venue, active constraints and authoritative existing locks to the AWS optimization endpoint.
- Poll run status and display failure/success clearly.
- Apply the completed proposal through `POST /seating/draft`.
- Reload the draft from AWS and verify IDs, versions and assignments.

**Exit:** an AWS-generated proposal becomes the current persistent seating draft.

### Gate 3 — edit, validate and publish

- Connect manual move/swap/unassign/lock operations to the versioned assignment API.
- Validate draft and surface blockers/warnings.
- Submit/reopen review and publish through owner-authorized APIs.
- Load revision history and verify published snapshots remain immutable.
- Ensure AWS `PublishPage` presents review/publish plus invitations.

**Exit:** the owner can edit, validate and publish a persistent revision without browser-local revision state being the source of truth.

### Gate 4 — guest and operations experience

- Issue and revoke one-time guest invitations from the persisted active guest list.
- Scan/open an issued token and resolve the correct published seat through public `POST /guest-lookup`.
- Generate and download at least one PDF and one CSV from the persisted published revision.
- Verify owner/coordinator access differences and revocation.

**Exit:** an organizer can publish and share a usable guest experience, and coordinators have only their allowed operations.

### Gate 5 — release candidate, hosting and demo freeze

- Run the complete acceptance path in a clean browser against AWS.
- Run the Node-started 400–500 guest optimizer case and record CloudWatch/Step Functions evidence.
- Fix only high-impact bugs in the core path; stop feature expansion.
- Configure the final frontend environment: API base URL, Cognito region, user pool ID and app client ID.
- Add the exact Amplify-hosted origin to the API/S3 CORS configuration and verify SPA routing for `/#/find`.
- Deploy the frontend to Amplify (or the selected public host) only after local-to-AWS integration passes; repeat the core flow on the hosted URL.
- Prepare a clearly labelled fallback recording and a concise demo script.

**Exit:** repeatable hosted demo, truthful AWS architecture explanation, no hidden mock dependency in the shown path, and team sign-off.

## 5. Critical integration contract

- **One event ID:** owner/coordinator context is resolved once and supplied to all feature stores/services. Do not mix `DEMO_EVENT_ID`, local IDs and AWS event IDs.
- **One source of truth in AWS mode:** DynamoDB-backed API reads are authoritative for guests, venue, constraints, drafts and revisions. LocalStorage may retain harmless UI preferences/cache only; it must not masquerade as persistence.
- **Node owns application state:** Node authorizes and persists; Python returns optimizer proposals only. The optimizer never writes DynamoDB or publishes.
- **Canonical schemas:** use `packages/contracts/schemas/`; do not add frontend-only properties to API payloads.
- **AI safety boundary:** Groq proposes structured candidates; user approves; deterministic optimizer assigns.
- **Publication boundary:** guests see only the current published revision; draft/review data stays private.
- **Privacy:** synthetic demo data only. Never send invitation tokens to external QR services or log tokens, guest names or private guest fields.
- **Failure honesty:** show a failed/pending workflow as failed/pending; never show stale local state as a successful AWS save.

## 6. Demo path to optimize

Use a preloaded, reproducible synthetic wedding scenario so the demo does not depend on typing hundreds of rows live.

1. Owner signs in and opens one event.
2. Import the synthetic guest CSV and show the processed/imported/error summary.
3. Open the venue; move a table in 2D and show the same change in 3D.
4. Enter a natural-language seating instruction, inspect the proposed rule, and explicitly approve it.
5. Start AWS optimization; show a real run status and the generated seating plan.
6. Make one meaningful manual change or lock, validate and publish.
7. Issue a guest QR/link, open it in a separate browser/device and show the guest's own published table/seat.
8. Generate a venue chart PDF or table-wise guest CSV from the same published revision.
9. Briefly explain the AWS path in context: Cognito/API Gateway → Node Lambda → DynamoDB/S3 → Step Functions → Python optimizer → persisted proposal/revision.

Do not force every capability into the recording. If a live step is unreliable, use a pre-recorded fallback labelled honestly. Do not claim the full 400–500 guest end-to-end run unless the Gate 5 evidence exists.

## 7. Feature freeze and priority rule

Priority order:
1. Fix broken data identity, persistence or authorization in the core journey.
2. Complete the import → optimize → publish → guest lookup path.
3. Prove the AWS workflow and optimizer invariants.
4. Improve feedback, loading/error states and visual clarity on the demo path.
5. Add optional polish only when it has clear judging/demo value and can be fully tested.

Do not spend final-sprint time on broad analytics, multi-event administration, decorative 3D effects, extra AI features, new AWS services for name-dropping, or low-value edge cases. Reliability, privacy, assignment invariants and truthful UI states are not optional polish.

## 8. Working agreements

- Each owner works from updated `main` on a focused branch and opens small PRs. No direct pushes to `main`.
- Integrate frequently; do not wait for one final mega-PR.
- Announce API/schema changes before consumers implement against them.
- Keep pull requests scoped to the assigned paths unless the owner agrees otherwise.
- Every handoff includes: changed paths, commands/tests run, evidence, known gaps and next dependency.
- Run root typecheck, production build and API tests after meaningful integration merges; run targeted tests for each feature.
- Never commit `.env.local`, access keys, Cognito tokens, Groq keys, Terraform plan files or real guest data.
- Update `docs/PROTOTYPE_STATUS.md` (if present) and this plan with verified evidence, not intended behavior.

## 9. Release definition

The sprint is done when all of the following are true:

- One owner can complete the core journey from guest import to published seating.
- Guests can resolve a valid published seat through a one-time invitation token.
- Venue, guest, constraint, draft and published revision state survive refresh and are event-scoped.
- The optimizer completes a Node-started 400–500 guest AWS run with recorded result invariants, or the demo explicitly uses a smaller verified run and clearly labels the larger standalone test.
- Coordinator permissions and invitation revocation are verified.
- At least one stored PDF and one CSV can be downloaded from the correct revision.
- The hosted frontend uses the deployed API with exact-origin CORS and required Cognito configuration.
- A clean-browser run and a backup recording are ready.

**North star:** ship one believable, reliable wedding-seating product journey. A smaller fully integrated demonstration is stronger than many disconnected screens.
