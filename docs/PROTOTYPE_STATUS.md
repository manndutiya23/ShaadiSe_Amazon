# ShaadiSe — Prototype Status

**Last updated:** 19 December 2026. Update this file only when evidence exists. A mock, scaffold or architecture diagram does not prove an AWS integration.

## Status definitions

- **Planned:** in scope, not yet implemented.
- **Partially implemented:** behavior exists, but coverage or integration is incomplete.
- **Build verified:** install, type-check and production build pass.
- **Local verified:** runs locally and passes component checks.
- **AWS verified:** the actual AWS service path has been exercised in the target account/region.
- **Integrated:** connected components work together through the real product path.
- **Demo verified:** works in the release build and repeatable demo.

## Current phase

The C3 local seating flow has been implemented and merged. The AWS Phase 1 slice is implemented and deployed: the Hono Node Lambda now contains Cognito-protected event and optimization routes; the API Gateway health route is live; the S3 snapshot loader and Standard Step Functions workflow are deployed. The independent S3 → Step Functions → Python optimizer path has succeeded with a synthetic snapshot.

**Phase 1 is not yet end-to-end verified.** A real Cognito-authenticated request has not yet been run through Node to event persistence, S3 snapshot creation, Step Functions, optimizer result validation and proposal persistence. The API health check proves API Gateway → Node Lambda only.

## Evidence-based status

| Capability / artifact | Status | Owner | Evidence / limitation |
|---|---|---|---|
| Product brief, architecture and shared contracts | Implemented | Team / Mann steward | Product scope and canonical Draft 2020-12 schemas are committed. |
| React app shell and dashboard | Partially implemented | Laksh | App shell and workspace committed; full release/demo verification remains. |
| 2D venue editor | Partially implemented | Laksh | React Konva editor and shared venue model are implemented. |
| 3D venue walkthrough | Partially implemented | Laksh | React Three Fiber reads the shared venue model; full walkthrough polish remains. |
| Guest CSV import UI | Partially implemented | Laksh | Mapping, validation and browser-local guest records exist; live S3 ingestion/DynamoDB guest persistence is not implemented. |
| Local seating planner | Local verified (per team evidence) | Laksh / Mann | C3 frontend submits and polls the local Node → Python optimizer path and renders assignments and explanations; manual edits, publish/revisions remain. |
| Python optimizer and canonical validation | Local verified | Gandharva | Optimizer tests and local smoke checks are recorded in `services/optimizer/PROGRESS.md`. |
| Python optimizer Lambda | AWS verified | Gandharva | Deployed in `ap-south-1`; a 450-guest synthetic invocation was recorded (441 assigned, 83 KiB result). |
| S3 snapshot loader | AWS verified (independent path) | Gandharva | Deployed optimizer accepts the S3-reference execution envelope, verifies the snapshot and returns a proposal. |
| Step Functions workflow | AWS verified (independent path) | Gandharva / Mann | State machine is deployed. A manual synthetic S3 snapshot execution `manual-synthetic-smoke-test-3` reached `SUCCEEDED`. This was not started by the Node API. |
| Node AWS API implementation | Build verified; deployed | Mann | AWS routes, DynamoDB/S3/Step Functions adapters, event ownership checks and result validation are implemented. |
| Node API unit tests | Build verified | Mann | 22 API tests passed on 19 Dec 2026, including Cognito-claim handling, ownership, S3/SFN orchestration, idempotency and proposal persistence behavior using test adapters. |
| Production Node Lambda package | Deployed | Mann | `npm ci`, typecheck and production build passed; Lambda ZIP was 4,801,182 bytes. SHA-256: `efe8628658e4a6b99b4a2f2a3b2a41de4d8a9639890259ca02bb06e0a814fe45`. |
| API Gateway → Node Lambda health | AWS verified | Mann | `GET /health` returned HTTP 200 on 19 Dec 2026 at 14:06 IST with a JSON health response and request ID. |
| Cognito-authenticated event creation | Implemented; live verification pending | Mann | JWT-protected routes and verified-subject ownership logic are deployed. A real Cognito token has not yet been used against the protected API. |
| Node → DynamoDB event/run persistence | Implemented; live verification pending | Mann | DynamoDB resources and adapters exist. The deployed API path has not yet been exercised with an authenticated request. |
| Node → S3 snapshot → Step Functions | Implemented; live verification pending | Mann / Gandharva | Node upload/start/status logic is deployed; only the independent manual Step Functions path has AWS execution evidence. |
| Node proposal persistence | Implemented; live verification pending | Mann | Status polling validates successful workflow output and persists a proposal; not yet verified against live AWS through Node. |
| Bedrock constraint preview | Planned | Joint | Requires preview/approval UI and live response validation. |
| Manual seating edits, publication, revisions, guest lookup and exports | Partially implemented / planned | Laksh / Mann | These are remaining product capabilities; do not imply they are complete from the optimizer integration. |
| Full browser → authenticated AWS workflow | Pending | Team | Final acceptance test remains. |

## Current work split

- **Mann — API and AWS application integration:** Cognito test sign-in; verify protected event creation; confirm DynamoDB event/run records; start an optimization through Node; verify status polling and proposal persistence.
- **Gandharva — optimizer and workflow:** verify S3 snapshot compatibility and Step Functions execution; run 400–500 guest workflow tests; check canonical result schema, hard constraints, locks and assignment invariants; inspect CloudWatch logs and fix optimizer/workflow issues. Gandharva already has a working scoped AWS IAM role.
- **Laksh — frontend:** continue frontend/product workflow work and coordinate with Mann on connecting the deployed API when the authenticated path is ready.
- **Joint acceptance:** run one real Cognito → Node → S3 → Step Functions → optimizer → Node/DynamoDB flow and record the execution, result and persisted proposal.

## Next acceptance gate

Phase 1 is complete only when the joint acceptance flow succeeds using a real Cognito-authenticated request and a representative 400–500 guest snapshot, with:
1. event ownership derived from the verified Cognito subject;
2. event, run and immutable snapshot records created in the correct AWS resources;
3. Step Functions invokes the deployed optimizer successfully;
4. the returned result passes canonical schema and assignment/lock/capacity validation;
5. Node persists and returns the proposal from DynamoDB; and
6. CloudWatch/API request IDs provide enough evidence to trace the run.

A green health check, passing unit tests or a console-started state-machine execution alone does not satisfy this gate.
