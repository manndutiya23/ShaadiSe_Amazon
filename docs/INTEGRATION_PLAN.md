# ShaadiSe — Integration Plan

**Last updated:** 20 December 2026  
**Current phase:** final sprint — connect the merged frontend, AWS backend and optimizer into one verified product journey.  
**Authoritative task board:** [Final Sprint — Integration, Acceptance and Release](FINAL_SPRINT_PLAN.md).

## Current release baseline

PR #19 (`feat/aws-persistent-event-data`) has been merged into `main`. The AWS infrastructure apply completed, API Gateway stage settings were verified, and the live `GET /health` endpoint returned HTTP 200.

Local validation recorded before deployment:
- `npm ci` passed.
- `npm run typecheck` passed.
- `npm run build` passed (Vite emitted bundle-size warnings, not build errors).
- `npm run test --workspace @shaadise/api` passed 79/79 tests.
- Terraform validation and the reviewed apply completed successfully.

Previously verified AWS optimizer evidence:
- A Cognito-authenticated, Node-started 10-guest run completed through S3, Step Functions, the Python optimizer and Node proposal persistence: 10 assigned, 0 unassigned, 0 violations.
- A separate direct optimizer Lambda run with 450 synthetic guests produced 441 assignments. The complete Node-started 400–500 guest path remains pending.

## What is built versus connected

| Area | Implementation status | Integration status |
|---|---|---|
| Cognito/API Gateway/Node Lambda | Deployed | Basic health verified; owner/coordinator flows need full regression |
| DynamoDB/S3/CSV ingestion Lambda | Deployed; API and worker code present | Real browser CSV import to persisted guests pending |
| Guests UI | Implemented | Still uses mock/local guest persistence |
| Venue 2D/3D | Implemented; shared in-memory venue model | Venue save/load still uses mock/local persistence |
| Constraints/Groq | Interpretation and preview code present | Approved constraints are still browser-side |
| Optimizer | Implemented and AWS-connected | 10-guest full path verified; 400–500 guest full path pending |
| Seating draft/assignments/revisions | UI and AWS APIs implemented | Browser stores/publication flow still need wiring |
| Team/invitations/exports | AWS API calls exist in frontend | Verify against the same persisted event and published revision |
| Public frontend hosting | Not deployed | Amplify/hosting comes after integration acceptance |

For file-level ownership, acceptance tests, sequencing and release requirements, use [the final sprint plan](FINAL_SPRINT_PLAN.md).

## Integration principles

- Use `packages/contracts/schemas/` as the canonical contract.
- Resolve one AWS event ID and use it across every feature.
- In AWS mode, DynamoDB-backed API state is authoritative; browser-local mock state must not appear as a successful save.
- Node owns authorization and application persistence. Python returns proposals only.
- AI produces candidates; the user approves; the deterministic optimizer assigns.
- Guests can see only the current published revision.
- Mark behavior as implemented, connected and verified separately.
- Do not add low-ROI features while core persistence and the end-to-end journey remain incomplete.
