# ShaadiSe — Prototype Status

**Last updated:** 20 December 2026. Update this file only when evidence exists. A mock, scaffold or architecture diagram does not prove an AWS integration.

## Status definitions

- **Planned:** in scope, not yet implemented.
- **Partially implemented:** behavior exists, but coverage or integration is incomplete.
- **Build verified:** install, type-check and production build pass.
- **Local verified:** runs locally and passes component checks.
- **AWS verified:** the actual AWS service path has been exercised in the target account/region.
- **Integrated:** connected components work together through the real product path.
- **Demo verified:** works in the release build and repeatable demo.

## Current phase

**Deployed web workflow verified on 20 December 2026 (450 synthetic guests).** The React app is hosted on AWS Amplify at https://main.d2vfurqsygpa77.amplifyapp.com and calls API Gateway directly; its origin is in the API Gateway and S3 CORS allowlists (Terraform `hosting.tf`, applied 20 Dec). Browser preflight from that origin returns 204 with the exact origin; other origins are not allowed; unauthenticated API calls return 401. On the deployed site, signed in through Cognito, a fresh event "Aarav & Ananya Wedding - Demo" (`c51663dd-9f03-4026-bb81-50fa8b8ab11d`) completed the whole owner flow: CSV upload to S3 → `shaadise-csv-ingestion` Lambda (450 imported, 0 invalid) → venue saved → 2 Groq-proposed rules approved plus 2 quick rules → Step Functions execution `4060015d-0596-4cb2-a2cd-72b112812134` SUCCEEDED in 2.8 s (450/450 seated, 0 tables over capacity) → draft revision 1 → manual move and lock persisted → API review (0 errors, 5 acknowledged warnings) → published revision 1 → 450 guest invitations → five exports stored in S3 and checked → guest link opened without sign-in on the correct table. Details: `docs/DEMO_SCRIPT.md`. Not yet verified: a coordinator account on AWS, and a scan with a physical phone.

The C3 local seating flow has been implemented and merged. The AWS Phase 1 slice is implemented and deployed: the Hono Node Lambda now contains Cognito-protected event and optimization routes; the API Gateway health route is live; the S3 snapshot loader and Standard Step Functions workflow are deployed. The independent S3 → Step Functions → Python optimizer path has succeeded with a synthetic snapshot.

**First real end-to-end AWS smoke test passed on 19 December 2026 (10 synthetic guests).** Cognito SRP authentication succeeded; protected event creation returned HTTP 201 and readback returned HTTP 200. A Node-started optimization returned HTTP 202, then completed on the first status poll. The API returned a completed proposal with 10 assigned, 0 unassigned and 0 violations. This exercised Cognito → API Gateway → Node → DynamoDB/S3 → Step Functions → Python optimizer → Node result validation/proposal persistence.

**Phase 1's target-scale acceptance remains open.** The optimizer workflow has been verified directly in Step Functions with 400, 450 and 500 synthetic guests (see `services/optimizer/PROGRESS.md`); a Node-started 400–500 guest run is still pending, and Mann will finish raw AWS record/authorization checks. The 10-guest test proves the integrated application path works; it does not alone prove target-scale reliability or all negative authorization cases. Direct audit also confirmed Step Functions execution `arn:aws:states:ap-south-1:962424860176:execution:shaadise-optimization-workflow:c7fb1af2-1323-498a-9fca-27eab49e67b5` reached `SUCCEEDED` (started 16:15:39 UTC, stopped 16:15:41 UTC); the exact S3 object version `gl6TnGSHQz34pSoDBrTyK06BZFzZeo0y` exists at `events/17f6bdbd-a2c1-4371-a49d-548ccbc7df02/snapshots/c7fb1af2-1323-498a-9fca-27eab49e67b5.json` (8,560 bytes, AES256); and downloading that version reproduced the recorded SHA-256 `f925a2941bbab37a74222542a82919dfb510ba9915c6eee2c704a14ed33f015f`.

## Evidence-based status

| Capability / artifact | Status | Owner | Evidence / limitation |
|---|---|---|---|
| Product brief, architecture and shared contracts | Implemented | Team / Mann steward | Product scope and canonical Draft 2020-12 schemas are committed. |
| React app shell and dashboard | Demo verified (deployed) | Laksh | Hosted on Amplify (manual deployment via `infrastructure/aws/deploy-web.sh`); AWS-only build; owner flow verified on 20 Dec 2026. |
| 2D venue editor | Partially implemented | Laksh | React Konva editor and shared venue model are implemented. |
| 3D venue walkthrough | Partially implemented | Laksh | React Three Fiber reads the shared venue model; full walkthrough polish remains. |
| Guest CSV import | AWS verified | Laksh / Mann | Deployed site: presigned S3 upload → ingestion Lambda → DynamoDB, 450/450 imported; row errors shown for a broken file; guests reload after refresh. |
| Local seating planner | Local verified (per team evidence) | Laksh / Mann | C3 frontend submits and polls the local Node → Python optimizer path and renders assignments and explanations; manual edits, publish/revisions remain. |
| Python optimizer and canonical validation | Local verified | Gandharva | Optimizer tests and local smoke checks are recorded in `services/optimizer/PROGRESS.md`. |
| Python optimizer Lambda | AWS verified | Gandharva | Deployed in `ap-south-1`; a 450-guest synthetic invocation was recorded (441 assigned, 83 KiB result). |
| S3 snapshot loader | AWS verified (independent path) | Gandharva | Deployed optimizer accepts the S3-reference execution envelope, verifies the snapshot and returns a proposal. |
| Step Functions workflow | AWS verified | Gandharva / Mann | Manual synthetic execution `manual-synthetic-smoke-test-3` succeeded; additionally, Node initiated run `c7fb1af2-1323-498a-9fca-27eab49e67b5` completed through the deployed workflow. Direct executions with 400, 450 and 500 synthetic guests also succeeded; a Node-started 400–500 guest run is still pending. |
| Node AWS API implementation | Build verified; deployed | Mann | AWS routes, DynamoDB/S3/Step Functions adapters, event ownership checks and result validation are implemented. |
| Node API unit tests | Build verified | Mann | 22 API tests passed on 19 Dec 2026, including Cognito-claim handling, ownership, S3/SFN orchestration, idempotency and proposal persistence behavior using test adapters. |
| Production Node Lambda package | Deployed | Mann | `npm ci`, typecheck and production build passed; Lambda ZIP was 4,801,182 bytes. SHA-256: `efe8628658e4a6b99b4a2f2a3b2a41de4d8a9639890259ca02bb06e0a814fe45`. |
| API Gateway → Node Lambda health | AWS verified | Mann | `GET /health` returned HTTP 200 on 19 Dec 2026 at 14:06 IST with a JSON health response and request ID. |
| Cognito-authenticated event creation/read | AWS verified | Mann | Real Cognito SRP sign-in succeeded. `PUT /events/17f6bdbd-a2c1-4371-a49d-548ccbc7df02` returned HTTP 201 and `GET /events/17f6bdbd-a2c1-4371-a49d-548ccbc7df02` returned HTTP 200. |
| Node → DynamoDB event/run/proposal persistence | AWS verified (10-guest run) | Mann | Direct consistent reads confirmed the event metadata, completed run record and proposal item. Proposal contains 10 assignments and 0 violations. |
| Node → S3 snapshot → Step Functions | AWS verified (10-guest run) | Mann / Gandharva | Direct `describe-execution` returned `SUCCEEDED` (16:15:39–16:15:41 UTC). `head-object` confirmed the exact version (8,560 bytes, `application/json`, AES256); downloaded object SHA-256 matched the DynamoDB record. |
| Node proposal persistence | AWS verified (10-guest run) | Mann | Node returned the completed result after its status handler validated optimizer output and saved the proposal. Result: 10 assignments, 0 unassigned, 0 violations. |
| AI constraint preview (Groq, not Bedrock) | AWS verified | Joint | Node Lambda calls Groq; rules are saved `pending_approval` and become active only after approval. Verified on the deployed site 20 Dec 2026. Bedrock is not used (see `docs/DECISIONS.md`). |
| Manual seating edits, publication, revisions, guest lookup and exports | AWS verified (owner path) | Laksh / Mann | Deployed site 20 Dec 2026: move and lock saved to the draft; review, warning acknowledgement and publish; guest link shows only name/table/seat/directions; invalid and revoked links return 404; five exports stored in S3 and match the published revision. Rollback verified on AWS on 20 Dec (PR #28 test). Coordinator path not tested. |
| Authenticated Node → AWS workflow smoke test | AWS verified (10 guests) | Mann | Real Cognito-authenticated Node request completed through S3, Step Functions, optimizer and proposal persistence. A direct unauthenticated event read returned HTTP 401. Full browser path and target-scale run remain. |

## Current work split

- **Mann — API and AWS application integration:** completed Cognito SRP sign-in, protected event create/read and one Node-started 10-guest optimization through proposal response. Direct DynamoDB inspection confirmed the event record, completed run and persisted proposal (10 assignments, 0 violations). An unauthenticated event read returned HTTP 401. Direct Step Functions describe and S3 head-object metadata checks are done.
- **Gandharva — optimizer and workflow:** completed S3 snapshot compatibility and 400/450/500 guest Step Functions runs with result and CloudWatch log checks. Lock preservation is verified on AWS too; the joint run remains.
- **Laksh — frontend:** continue frontend/product workflow work and coordinate with Mann on connecting the deployed API when the authenticated path is ready.
- **Joint acceptance:** extend the successful 10-guest authenticated smoke test to a representative 400–500 guest Node-started optimization; retain request/execution IDs, raw record evidence, result validation and CloudWatch logs.

## Next acceptance gate

The 10-guest authenticated end-to-end smoke test has passed. Phase 1 target-scale acceptance remains open until the joint flow succeeds with a representative 400–500 guest snapshot, with:
1. event ownership derived from the verified Cognito subject;
2. event, run and immutable snapshot records created in the correct AWS resources;
3. Step Functions invokes the deployed optimizer successfully;
4. the returned result passes canonical schema and assignment/lock/capacity validation;
5. Node persists and returns the proposal from DynamoDB; and
6. CloudWatch/API request IDs provide enough evidence to trace the run.

A green health check, passing unit tests or a console-started state-machine execution alone does not satisfy the target-scale gate. The completed 10-guest Node-started run is recorded as an initial integrated smoke test, not as evidence of 400–500 guest performance.
