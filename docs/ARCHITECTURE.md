# ShaadiSe — Architecture

**Status (19 Dec 2026):** Architecture A is frozen. The Node AWS routes and adapters, Python S3 snapshot loader and Standard Step Functions workflow are implemented and deployed. API Gateway `GET /health` returned HTTP 200. A separate manual S3 → Step Functions → optimizer execution succeeded. The authenticated Node-started workflow and DynamoDB proposal readback have not yet passed the joint end-to-end acceptance test.

## Implemented AWS optimization slice (19 December 2026)

The deployed Node Lambda uses the AWS application adapter and exposes owner/coordinator-protected event and optimization routes: `PUT /events/{eventId}`, `GET /events/{eventId}`, `POST /events/{eventId}/optimizations` and `GET /events/{eventId}/optimizations/{runId}`. Node takes owner identity from the API Gateway-verified Cognito `sub` claim, writes immutable versioned request snapshots to S3, records event/run metadata in DynamoDB, starts Step Functions and validates/persists the returned proposal. The Python optimizer remains read-only with respect to application state.

The Node Lambda package was built and uploaded on 19 December 2026; 22 API tests, typecheck and production build passed. The public API health route is AWS-verified. The protected API path and proposal persistence are implemented but await a real Cognito-authenticated end-to-end run. See `docs/AWS_PHASE1_HANDOFF.md` for the evidence and owner split.

## System boundary

The browser runs React 19 + TypeScript 7 using Vite 8.4.4. React Konva renders 2D; React Three Fiber renders 3D. Both consume the same canonical venue geometry model. Owner/coordinator sign-in uses Cognito.

The browser calls the Node application API through API Gateway HTTP API in AWS. Locally, Vite proxies `/api/*` to the Hono Node server. The browser never accesses DynamoDB directly.

Node.js 26 + TypeScript remains the application backend and authorization boundary. Hono 5 defines the HTTP API; `@hono/node-server` serves it locally and `@hono/aws-lambda` adapts the same Hono app for AWS Lambda.

The deterministic Python 3.14 + FastAPI optimizer runs as a Python Lambda function through Mangum. In the AWS workflow it receives a versioned S3 snapshot reference, loads and validates the canonical optimization request, computes a proposal and returns structured results. Its backwards-compatible inline request path remains available for direct invocation and local testing. It never writes application state directly and has no DynamoDB write credentials.

## Architecture A — serverless deployment

```text
Browser: React + TypeScript
  ├── React Konva 2D editor
  ├── React Three Fiber 3D walkthrough
  └── Owner/coordinator workspace + guest lookup
          │
          ├── Cognito sign-in (owner/coordinator)
          ▼
AWS Amplify Hosting
          │
          ▼
Amazon API Gateway HTTP API
          │
          ▼
Hono 5 — Node.js 26 application API (AWS Lambda)
  ├── Cognito JWT verification + event authorization
  ├── Guest / venue / constraint / revision APIs
  ├── DynamoDB application access
  ├── S3 presigned upload/download operations
  ├── Bedrock constraint interpretation
  └── Start/inspect Step Functions executions
          │
          ├──────────────► Amazon DynamoDB
          │                 event-scoped application state
          ├──────────────► Amazon S3
          │                 CSVs, exports, assets and large snapshots
          └──────────────► Amazon Bedrock
                            natural-language → candidate constraints

AWS Step Functions Standard — optimization workflow
  ├── Invoke Python optimizer Lambda with S3 reference
  ├── Retry transient invocation / snapshot-load errors
  └── Return proposal or fail with a structured error
          │
          ▼
Python 3.14 + FastAPI optimizer (AWS Lambda + Mangum)
  ├── Load + verify the event-scoped S3 snapshot
  ├── Validate request and result against canonical schemas
  └── Deterministic constraint + spatial optimization

Node API (caller / proposal owner)
  ├── Authenticate and authorize event membership
  ├── Persist immutable request snapshot in S3
  ├── Start and inspect Step Functions execution
  └── Validate + persist returned proposal in DynamoDB / S3

S3 ObjectCreated → CSV ingestion Lambda → DynamoDB
CloudWatch → logs, metrics and execution visibility
```

## Request and execution boundaries

1. Node must authenticate and authorize the caller, build the request from approved event data, create an immutable S3 snapshot, and start Step Functions with an `OptimizationExecutionInput` reference.
2. Step Functions invokes the Python optimizer Lambda with that reference. The Lambda loads the event-scoped S3 object, verifies its digest and event/run identity, validates the request, runs the solver, and validates the result.
3. Step Functions returns the proposal result or a terminal error; it does not persist application state.
4. Node validates and persists the result as a proposal in DynamoDB/S3 and exposes run status/results to the frontend.
5. Publication remains a separate human-approved action.

Optimization is asynchronous: the API returns `202 Accepted` with an optimization run ID/status reference rather than holding an HTTP request open. Store large request/result snapshots in S3 and pass object references through the workflow rather than moving full guest datasets through every state transition.

## AWS responsibilities

| Service | Responsibility |
|---|---|
| Amplify Hosting | Host the React frontend |
| API Gateway HTTP API | Expose the Hono Node API over HTTPS |
| Cognito User Pools | Owner/coordinator identity |
| Node.js 26 Lambda (Hono) | Application APIs, authorization, business rules and orchestration entry point |
| DynamoDB | Event-scoped application state |
| S3 | CSV uploads, exports, assets and larger workflow snapshots |
| Python 3.14 Lambda (FastAPI/Mangum) | Run the deterministic optimizer |
| Other Lambda tasks | CSV ingestion and any future independently deployed application tasks |
| Step Functions Standard | Invoke optimizer from an S3 reference, retry transient failures, return proposal result |
| Bedrock | Natural-language instruction → pending structured constraint preview |
| CloudWatch | Logs, metrics and operational visibility |

## CSV ingestion

The production design uses a direct-to-S3 transfer so the Node API does not proxy large files:

1. Owner calls `POST /events/{eventId}/imports`. Node authorizes the event owner, validates the declared CSV metadata, creates an Import item at `EVENT#{eventId} / IMPORT#{importId}`, and returns a 10-minute presigned S3 PUT URL.
2. The browser uploads directly to the private, versioned application bucket at `events/{eventId}/imports/{importId}/upload.csv`. The signed request binds `Content-Type: text/csv`, the declared Content-Length and the `shaadise-kind=guest-import-upload` object tag.
3. An S3 `ObjectCreated:Put` notification for the `/upload.csv` suffix invokes the separate Node.js 26 Lambda handler `csv-ingestion.handler` in function `shaadise-csv-ingestion`.
4. The ingestion Lambda reads the exact S3 object version, claims the import with a conditional processing lease, parses the CSV, enforces the 2 MiB / 2,000-row limits, validates the canonical Guest fields, detects duplicate candidates, resolves optional guest relationships within the event, and conditionally writes valid Guest records.
5. The Lambda writes row-level statuses/errors/warnings to `events/{eventId}/imports/{importId}/result.json` and updates Import counts/status in DynamoDB.
6. The owner polls `GET /events/{eventId}/imports/{importId}`. The Node API reads the result object and exposes its per-row report.

Import statuses are `pending_upload`, `processing`, `completed`, `completed_with_issues` and `failed`. Guest IDs are deterministic for the import ID and CSV row, making repeated S3 deliveries idempotent. Possible duplicates are never merged silently; the default behavior skips them and reports them. Invalid rows are never silently discarded.

The canonical Guest contract remains unchanged: only `ageGroup` is accepted, never numeric age. The optional `relationshipToGuests` CSV mapping accepts name/relationship pairs or a JSON array and resolves names only within the current event. `gender` is not part of the canonical schema, so it is warned about and not stored. This backend slice is append-only; it does not yet implement destructive replacement of an existing guest list.

The feature branch adds a separate ingestion Lambda role with only the application-table GetItem/PutItem/Query/UpdateItem operations restricted to `EVENT#` partition keys, read access to the import-upload object prefix, and write access to the import-result prefix. The Node API role receives only PutObject for upload targets and GetObject for import results. No frontend integration, Terraform apply or deployment is included.


## Bedrock boundary

Node sends constrained context and schema instructions to Bedrock, validates the response and verifies referenced entity IDs. The result is a pending interpretation. The user must approve it before it becomes an active constraint. Bedrock cannot write assignments or publish plans.

## Security and operational boundaries

- Node owns application authorization and data access.
- Python optimizer receives bounded snapshots and returns proposals only; it has no direct DynamoDB write access.
- Lambda IAM roles are least-privilege and scoped to each function's responsibility.
- S3 remains private; use short-lived presigned URLs for browser transfers.
- Frontend receives only authorized data and never contains AWS credentials.
- Workflow starts and persistence operations must be idempotent and have bounded retries/timeouts.
- Guest lookup returns only the permitted published assignment fields.

## Frozen local implementation baseline

- Node.js 26.14.0 + npm 11.21.3, npm workspaces.
- React 19.3.1 + TypeScript 7.0.2 + Vite 8.4.4.
- React Konva 19.3.2 + Konva 10.14.0.
- Three.js 0.187.0 + React Three Fiber 9.8.2 + Drei 10.7.9.
- Hono 5.0.3 + `@hono/node-server` 2.1.13 + `@hono/aws-lambda` 1.0.3.
- Python 3.14 + FastAPI 0.168.1 + Uvicorn 0.58.0 + Mangum 0.22.0.
- JSON Schema Draft 2020-12 in `packages/contracts/schemas/` is canonical.

## Current AWS implementation boundary

- The deployed Node Lambda contains Cognito-protected event and optimization routes. API Gateway `GET /health` returned HTTP 200 on 19 December 2026. A real Cognito-authenticated protected request is still required to verify the full Node application path.
- Node writes event/run metadata to DynamoDB, stores immutable optimization snapshots in S3, starts the deployed Step Functions Standard workflow, validates the optimizer result and persists the proposal. These behaviors are implemented and unit-tested; live Node-triggered execution and proposal readback remain pending.
- The deployed Python optimizer accepts the canonical S3 `OptimizationExecutionInput`, verifies the snapshot and returns a proposal. A manual synthetic S3 → Step Functions → optimizer execution succeeded independently of Node.
- Node owns application authorization and persistence. The Python optimizer remains read-only with respect to application state. Publishing remains a separate user-approved action.
- The full authenticated Node → S3 → Step Functions → optimizer → Node/DynamoDB acceptance test is the remaining Phase 1 gate. See `docs/AWS_PHASE1_HANDOFF.md`.

## Implementation-time checks

Verify AWS account/region, IAM permissions, Lambda runtime/dependencies/package size, API Gateway integration behavior, Step Functions permissions, Bedrock model access, quotas, costs and workflow retries/timeouts during implementation. The exact Node-owned proposal-persistence task and DynamoDB keys/indexes must be derived and tested before provisioning. Do not report an AWS integration as verified until its actual service path has been exercised.
