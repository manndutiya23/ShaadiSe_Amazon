# AWS Phase 1 — Deployment and Ownership Handoff

**Last updated:** 19 December 2026  
**Repository branch at handoff:** `feat/aws-node-optimization-api`  
**Region:** `ap-south-1` (Mumbai)

This document records the currently implemented/deployed AWS optimization slice, the evidence collected so far, and the agreed ownership split for the final verification. It does not claim that the complete authenticated application workflow has passed.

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
| Python optimizer tests | 254 passed (recorded in team handoff) | Local optimizer suite; not the entire cloud path. |
| Optimizer Lambda, 450 synthetic guests | Successful; 441 assigned; result about 83 KiB | Real Lambda computation at target guest scale. |
| S3 → Step Functions → optimizer | Manual synthetic execution `manual-synthetic-smoke-test-3` reached `SUCCEEDED` | Independent workflow and S3 loader work; this execution was not started by Node. |
| Node API tests | 22 passed | Auth/ownership/orchestration/status/proposal behavior with test adapters. |
| WSL install/typecheck/build | `npm ci`, `npm run typecheck`, `npm run build` passed; no npm vulnerabilities reported | JavaScript dependencies and production builds are valid. |
| Node Lambda ZIP | 4,801,182 bytes | Deployable package was generated and uploaded. |
| Deployed API health | `GET /health` returned HTTP 200 at 14:06 IST | API Gateway reaches the deployed Node Lambda. |
| Authenticated Node → workflow → proposal | Not yet verified | This is the remaining Phase 1 acceptance test. |

**Node Lambda package SHA-256:** `efe8628658e4a6b99b4a2f2a3b2a41de4d8a9639890259ca02bb06e0a814fe45`.

The browser build reported a non-blocking large-chunk warning for the 3D scene; the production build completed successfully.

## 4. IAM and console operations

The Node API role needs only the permissions used by these routes:

- DynamoDB `GetItem` and `PutItem` on the application table.
- S3 `PutObject`, `GetObject` and `GetObjectVersion` on `events/*/snapshots/*`.
- Step Functions `StartExecution` on the named state machine and `DescribeExecution` on its executions.

The matching policy is represented in `infrastructure/aws/api.tf`. The team applied the current Lambda code/configuration and API role/environment configuration through the AWS Console for speed. Reconcile console changes with Terraform state/configuration before any subsequent Terraform apply; do not apply an old saved plan blindly.

Gandharva already has a working scoped IAM role for his optimizer/workflow work. Use that role. Do not share AWS root credentials or create root access keys. The earlier hackathon root-profile workaround is not the desired long-term access model.

## 5. Responsibility split

### Mann — Cognito, Node API and application persistence

- Create/use a Cognito test user and obtain a real JWT.
- Verify protected event create/read calls and owner enforcement.
- Verify DynamoDB event and optimization-run records.
- Start an optimization through the deployed Node API; verify S3 object version/checksum and Step Functions execution details.
- Poll the Node status endpoint; verify the result is validated, proposal persisted and proposal returned from the API.
- Coordinate the joint acceptance run and keep API/IAM configuration aligned with the IaC.

### Gandharva — optimizer and Step Functions

- Verify the deployed S3-reference loader against the canonical schemas.
- Run representative 400–500 guest cases through the Step Functions state machine.
- Validate output status, assignment uniqueness, table/chair capacity, hard constraints and preservation of guest/table/chair locks.
- Inspect Step Functions and optimizer CloudWatch logs; fix optimizer/workflow issues and provide a known-good request and result.
- Record test evidence in `services/optimizer/PROGRESS.md` and this handoff.

### Laksh — frontend

- Continue the frontend workstream and coordinate API connection once the authenticated production path is ready.
- Keep mock/local storage clearly distinguished from persisted AWS data.

### Joint acceptance

Run one real request through:

`Cognito → API Gateway → Node API → DynamoDB/S3 → Step Functions → Python optimizer → Node result validation → DynamoDB proposal → Node API response`.

Use a representative 400–500 guest request. Confirm event/run identity, result validity and proposal readback. Save the request ID, Step Functions execution ARN/status, relevant CloudWatch evidence and API response. Only then mark Phase 1 end-to-end integrated.

## 6. Not part of this Phase 1 completion claim

Guest CSV S3 ingestion, full guest/venue CRUD, Bedrock preview/approval, manual assignment editing, publication/revisions, guest QR lookup, directions and exports remain separate product scope. Their presence in the architecture diagram must not be mistaken for implementation.
