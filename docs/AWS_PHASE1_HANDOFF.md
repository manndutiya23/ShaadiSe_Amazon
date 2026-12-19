# AWS Phase 1 — Deployment and Ownership Handoff

**Last updated:** 19 December 2026  
**Merged into:** `main` via PR #15 (`feat/aws-node-optimization-api`)  
**Region:** `ap-south-1` (Mumbai)

This document records the deployed AWS optimization slice and its evidence. A first real Cognito-authenticated 10-guest run through Node → S3 → Step Functions → optimizer → Node proposal response succeeded on 19 December 2026. The optimizer workflow was also checked directly in Step Functions with 400, 450 and 500 synthetic guests. The Node-started 400–500 guest run and the remaining authorization checks are still open.

## 1. Current implementation

### Node application API (Mann)

The deployed `shaadise-api` Lambda uses the AWS Hono app and AWS SDK v3 adapters. Production routes are implemented for:

- `PUT /events/{eventId}`: create an event with owner identity taken from the API Gateway Cognito JWT claims.
- `GET /events/{eventId}`: read an event for its owner or an authorized coordinator.
- `POST /events/{eventId}/optimizations`: validate the request, authorize the event, write an immutable versioned snapshot to S3, create a DynamoDB run record and start Step Functions.
- `GET /events/{eventId}/optimizations/{runId}`: inspect execution status; on success read the exact S3 snapshot version, verify its SHA-256, validate the optimizer result and assignment invariants, persist the proposal and return it.

The local in-memory optimizer routes remain a development adapter. Lambda uses the AWS adapter and does not use the local in-memory run store.

### Optimizer and workflow (Gandharva)

- Python optimizer Lambda: `shaadise-optimizer` in `ap-south-1`.
- The handler supports both the existing inline optimization request and the canonical S3-reference `OptimizationExecutionInput`.
- Snapshot reads are limited to `events/{eventId}/snapshots/`, capped at 8 MiB, version-aware and SHA-256 verified.
- The deployed Standard state machine is `shaadise-optimization-workflow`.
- The optimizer is read-only with respect to application state. It returns a proposal; Node owns validation, DynamoDB persistence and publication boundaries.

## 2. AWS resources in the deployed slice

| Resource | Name / role |
|---|---|
| Application API Lambda | `shaadise-api` |
| API Gateway HTTP API | `https://famg9qopkl.execute-api.ap-south-1.amazonaws.com` |
| Optimizer Lambda | `shaadise-optimizer` |
| Step Functions Standard workflow | `shaadise-optimization-workflow` |
| Application DynamoDB table | `shaadise-app-data-<account>-ap-south-1` |
| Application S3 bucket | `shaadise-app-<account>-ap-south-1` |
| Cognito User Pool | `ap-south-1_p2qWkse7E` |

The API Lambda requires `SHAADISE_TABLE_NAME`, `SHAADISE_BUCKET_NAME` and `SHAADISE_OPTIMIZATION_STATE_MACHINE_ARN`. The production JWT authorizer is configured on API Gateway; `GET /health` remains public for liveness.

## 3. Evidence collected on 19 December 2026

| Check | Result | What it proves / does not prove |
|---|---|---|
| Python optimizer tests | 268 passed (254 before the workflow verification tests) | Local optimizer suite; not the entire cloud path. |
| Optimizer Lambda, 450 synthetic guests | Successful; 441 assigned; result about 83 KiB | Real Lambda computation at target guest scale. |
| S3 → Step Functions → optimizer | Manual synthetic execution `manual-synthetic-smoke-test-3` reached `SUCCEEDED` | Independent workflow and S3 loader work; this execution was not started by Node. |
| Node API tests | 22 passed | Auth/ownership/orchestration/status/proposal behavior with test adapters. |
| WSL install/typecheck/build | `npm ci`, `npm run typecheck`, `npm run build` passed; no npm vulnerabilities reported | JavaScript dependencies and production builds are valid. |
| Node Lambda ZIP | 4,801,182 bytes | Deployable package was generated and uploaded. |
| Deployed API health | `GET /health` returned HTTP 200 at 14:06 IST | API Gateway reaches the deployed Node Lambda. |
| Cognito SRP + protected event create/read | Successful | SRP authentication succeeded; event create returned HTTP 201 and readback returned HTTP 200. |
| Node-started optimization | Successful, 10 synthetic guests | `POST` returned HTTP 202; first status poll returned `completed`. |
| End-to-end proposal result | Successful, 10 synthetic guests | 10 assignments, 0 unassigned, 0 violations. Node validated the output and returned the proposal from its status path. |
| Event / venue / run identifiers | Recorded | Event `17f6bdbd-a2c1-4371-a49d-548ccbc7df02`; venue `91fe3103-fa17-4389-b950-23bb1b3610b0`; run `c7fb1af2-1323-498a-9fca-27eab49e67b5`. |
| Direct DynamoDB audit | Successful | Consistent reads confirmed event `17f6bdbd-a2c1-4371-a49d-548ccbc7df02`, completed run `c7fb1af2-1323-498a-9fca-27eab49e67b5`, and proposal with 10 assignments / 0 violations. |
| Authorization negative test | Successful | Unauthenticated `GET /events/17f6bdbd-a2c1-4371-a49d-548ccbc7df02` returned HTTP 401 from API Gateway. A second-user ownership-denial test is still optional follow-up. |
| Step Functions execution audit | Successful | `arn:aws:states:ap-south-1:962424860176:execution:shaadise-optimization-workflow:c7fb1af2-1323-498a-9fca-27eab49e67b5` returned `SUCCEEDED`; started `2026-12-19T16:15:39.102Z`, stopped `2026-12-19T16:15:41.326Z`. |
| S3 snapshot integrity audit | Successful | `events/17f6bdbd-a2c1-4371-a49d-548ccbc7df02/snapshots/c7fb1af2-1323-498a-9fca-27eab49e67b5.json`, VersionId `gl6TnGSHQz34pSoDBrTyK06BZFzZeo0y`, 8,560 bytes, `application/json`, AES256. Downloaded object SHA-256 `f925a2941bbab37a74222542a82919dfb510ba9915c6eee2c704a14ed33f015f` exactly matches the run record. |
| Optimizer workflow, 400 / 450 / 500 synthetic guests | All `SUCCEEDED`; 392 / 441 / 490 assigned, 0 unassigned | Direct Step Functions executions, not started by the Node API. Details below. |
| Target-scale Node-started run | Pending | Gandharva and Mann still need to complete the representative 400–500 guest joint acceptance test. |

**Node Lambda package SHA-256:** `efe8628658e4a6b99b4a2f2a3b2a41de4d8a9639890259ca02bb06e0a814fe45`.

The browser build reported a non-blocking large-chunk warning for the 3D scene; the production build completed successfully.

### Target-scale workflow check (optimizer side)

- Executions `verify-400-044ef619`, `verify-450-59240022`, `verify-500-4c06b7ae` of `shaadise-optimization-workflow`, 16:38-16:40 UTC on 19 December 2026, with synthetic snapshots in the application bucket.
- Deployed optimizer Code SHA-256 `QB2ZfIkO8jFMQe1jyhY+NMAtQicnnt60xryJWGpYjec=` matches a Linux build of `main`.
- Each output equals the locally checked result for the same snapshot (only `generatedAt` differs). The Node API's four validation functions pass on offline results for the same guest sets.
- Lambda max memory 132 MB of 1024 MB; longest duration 835 ms plus 1456 ms cold start. No optimizer-side errors for these runs.
- Locks were verified on AWS in a fourth execution, `verify-locks-d866c347`: assignment, table and chair locks all unchanged, 437 of 437 active guests seated. Full table and log evidence: `services/optimizer/PROGRESS.md`. Known-good input and result summary: `services/optimizer/examples/known-good.aws-450.json`.
- The web demo venue has 386 usable seats, so the Node-started 400-500 guest run needs a bigger venue.

## 4. IAM and console operations

The Node API role needs only the permissions used by these routes:

- DynamoDB `GetItem` and `PutItem` on the application table.
- S3 `PutObject`, `GetObject` and `GetObjectVersion` on `events/*/snapshots/*`.
- Step Functions `StartExecution` on the named state machine and `DescribeExecution` on its executions.

The matching policy is represented in `infrastructure/aws/api.tf`. The team applied the current Lambda code/configuration and API role/environment configuration through the AWS Console for speed. Reconcile console changes with Terraform state/configuration before any subsequent Terraform apply; do not apply an old saved plan blindly.

Gandharva already has a working scoped IAM role for his optimizer/workflow work. Use that role. Do not share AWS root credentials or create root access keys. The earlier hackathon root-profile workaround is not the desired long-term access model.

## 5. Responsibility split

### Mann — Cognito, Node API and application persistence

- Completed: Cognito SRP login, protected event create/read, and Node-started 10-guest optimization returned a valid completed proposal (10 assigned, 0 unassigned, 0 violations).
- Completed: direct DynamoDB consistent reads confirmed event, completed run and persisted proposal; execution ARN, snapshot key/version/checksum recorded; unauthenticated GET rejected with HTTP 401.
- Completed: direct `describe-execution` confirmed `SUCCEEDED`; direct S3 `head-object` and version-specific download confirmed object metadata and a matching SHA-256 digest.
- Remaining optional hardening: test other-user ownership denial with a second Cognito test user.
- Coordinate the 400–500 guest joint acceptance run and keep API/IAM configuration aligned with IaC.

### Gandharva — optimizer and Step Functions

- Completed: the deployed S3-reference loader ran 400, 450 and 500 synthetic guest cases through the Step Functions state machine; all `SUCCEEDED`.
- Completed: results checked against the canonical schema, assignment uniqueness, table capacity and hard constraints; Step Functions and optimizer CloudWatch logs show no errors for these runs. No optimizer fix was needed.
- Completed: known-good request and result summary recorded; evidence in `services/optimizer/PROGRESS.md` and this handoff.
- Completed: preservation of guest, table and chair locks verified on AWS (`verify-locks-d866c347`).
- Remaining: the joint Node-started 400–500 guest run.

### Laksh — frontend

- Continue the frontend workstream and coordinate API connection once the authenticated production path is ready.
- Keep mock/local storage clearly distinguished from persisted AWS data.

### Joint acceptance

A 10-guest real request has already succeeded through:

`Cognito → API Gateway → Node API → DynamoDB/S3 → Step Functions → Python optimizer → Node result validation → DynamoDB proposal → Node API response`.

Next use a representative 400–500 guest request. Confirm event/run identity, result validity, proposal readback and authorization denial. Save the request ID, Step Functions execution ARN/status, relevant CloudWatch evidence and API response before marking target-scale Phase 1 acceptance complete.

## 6. Not part of this Phase 1 completion claim

Guest CSV S3 ingestion, full guest/venue CRUD, Bedrock preview/approval, manual assignment editing, publication/revisions, guest QR lookup, directions and exports remain separate product scope. Their presence in the architecture diagram must not be mistaken for implementation.
