# Application API

**Owner:** Mann  
**Path ownership:** `apps/api/**`

## Frozen stack

- Node.js 26.14.0 + TypeScript 7.0.2
- Hono 5.0.3 for HTTP routes
- `@hono/node-server` 2.1.13 for the local Node server
- `@hono/aws-lambda` 1.0.3 for the Lambda handler
- AWS SDK for JavaScript v3 clients for DynamoDB, S3 and Step Functions
- API Gateway HTTP API → Node.js 26 Lambda in Architecture A

## Local commands

From repository root:

- `npm run dev:api` — local API at http://127.0.0.1:3000, including the C3 optimizer adapter.
- `npm run dev` — frontend + local API.
- `npm run test --workspace @shaadise/api` — health/error, local optimizer and AWS orchestration route tests.
- `npm run typecheck` and `npm run build` — JavaScript workspace checks.

Start the Python optimizer separately with the root `npm run dev:optimizer` command (activate the optimizer virtual environment first). The local Node adapter calls `OPTIMIZER_BASE_URL`, defaulting to `http://127.0.0.1:8000`.

## Local C3 optimization routes

The local server mounts:

- `POST /events/{eventId}/optimizations` — accepts an OptimizationRequest and returns `202 Accepted` with a run ID and status URL.
- `GET /events/{eventId}/optimizations/{runId}` — returns the in-memory run status and, when complete, the Python OptimizationResult.

The local adapter calls the optimizer's `POST /v1/optimize` endpoint. It checks event/venue identity on the request, verifies the optimizer response belongs to the requested event and run, and checks assignment uniqueness, active guest references, table/chair references, table capacity and preservation of valid existing guest/table/chair locks before exposing a proposal. It applies a bounded request timeout and returns sanitized failure details.

These routes and their in-memory run store are local C3 scaffolding only. They are composed by `src/local-app.ts`, which is used by `src/server.ts`.

## Production AWS routes

The production Lambda handler in `src/lambda.ts` uses `src/aws-app.ts`, not the local in-memory app. API Gateway's Cognito JWT authorizer validates the bearer token. The original API Gateway event is available to Hono routes, which derive the caller's `sub` from the verified JWT and resolve event ownership or coordinator membership in DynamoDB.

### Existing deployed event and optimization routes

These routes are deployed to `shaadise-api` from the Phase 1 release:

- `PUT /events/{eventId}` — owner creates an event record. The owner Cognito subject is taken from the verified JWT, never the request body. Repeating the same create request is safe.
- `GET /events/{eventId}` — owner/coordinator reads event metadata.
- `POST /events/{eventId}/optimizations` — validates the OptimizationRequest, checks event ownership and venue identity, writes a versioned snapshot to S3, records the run in DynamoDB, and starts Step Functions. Returns `202 Accepted`.
- `GET /events/{eventId}/optimizations/{runId}` — polls Step Functions. On success, the API reads the exact S3 snapshot version, verifies its checksum, validates the optimizer result and assignment invariants, and persists the proposal.

A real 10-guest Cognito → API Gateway → Node API → DynamoDB/S3 → Step Functions → Python optimizer flow completed on 19 Dec 2026. The proposal contained 10 assigned guests, 0 unassigned guests and 0 violations. This acceptance evidence applies to the event/optimization slice; it does not mean the new guest, venue or constraint routes have been deployed.

### Persistent event-data routes on this feature branch

This feature branch adds the following AWS-backed routes. They are not deployed to AWS by this change:

- `GET /events/{eventId}/guests?limit=50&cursor=...` — owner/coordinator lists guests. Pages contain up to 100 guests and return an opaque `nextCursor`.
- `POST /events/{eventId}/guests` — owner creates a guest. The API generates the guest ID, event ID and timestamps; numeric age and undeclared fields are rejected.
- `PATCH /events/{eventId}/guests/{guestId}` — owner updates a guest with an optimistic `updatedAt` condition.
- `DELETE /events/{eventId}/guests/{guestId}` — owner cancels a guest by setting its canonical status to `cancelled`; it does not physically delete the record. This preserves references from existing relationships and seating history.
- `GET /events/{eventId}/venue` — owner/coordinator reads the event venue.
- `PUT /events/{eventId}/venue` — owner/coordinator creates or updates venue geometry in metres. A new venue starts at geometryVersion 1; each update must submit the next version. DynamoDB conditionally writes only if the previous version still matches, preventing stale overwrites. Objects referenced by existing constraints cannot be removed.
- `GET /events/{eventId}/constraints` — owner/coordinator lists all event constraints.
- `POST /events/{eventId}/constraints` — owner/coordinator creates a constraint after checking guest and venue-object references.
- `PATCH /events/{eventId}/constraints/{constraintId}` — owner/coordinator updates a constraint using an optimistic `updatedAt` condition.

Guest, venue and constraint writes validate the canonical schema fields and nested structures in `packages/contracts/schemas/`. Guest references are checked within the same event. Constraint priorities are `must`, `prefer` or `low`; supported statuses are `pending_approval`, `active`, `rejected` and `disabled`. An AI-sourced constraint cannot be created as active. A user must explicitly change its status through PATCH to approve it.

### DynamoDB compatibility and IAM

The existing event and optimization records are intentionally not migrated by this feature:

- Event metadata remains the legacy flattened record at `PK=EVENT#{eventId}`, `SK=META`.
- Existing coordinator membership reads remain at `PK=EVENT#{eventId}`, `SK=MEMBER#{cognitoSub}`.
- New Guest, Venue and SeatingConstraint records use `PK=EVENT#{eventId}`, their respective sort-key prefixes, and a `data` field containing the canonical domain object.
- Existing OptimizationRun and OptimizationProposal records retain their current flattened shapes and sort keys.

The Terraform feature-branch change adds only `dynamodb:Query` and `dynamodb:DeleteItem` to the API Lambda's policy, still scoped to the existing application table. Do not apply Terraform or deploy this feature until the branch has been reviewed and the consolidated tests/build have passed.

Required Lambda environment variables remain:

- `SHAADISE_TABLE_NAME`
- `SHAADISE_BUCKET_NAME`
- `SHAADISE_OPTIMIZATION_STATE_MACHINE_ARN`

S3 optimization snapshots use `events/{eventId}/snapshots/{runId}.json`. The API records the S3 VersionId and SHA-256 so the optimizer reads the exact immutable snapshot version.

**Scope boundary:** this feature adds persistent guests, venue geometry and constraints only. CSV ingestion, coordinator invitations/revocation, draft/manual seating edits, publish/revisions/rollback, QR lookup, exports and Bedrock routes remain later work.

## Request tracing and errors

Every request receives a server-generated UUID in the `X-Request-Id` response header. Caller-provided request IDs are not trusted.

Unknown routes return the standard 404 error envelope. Unhandled errors return a generic HTTP 500 envelope; internal diagnostics are logged with the request ID for correlation. Stack traces and internal error messages are not returned to clients.

Node owns application authorization and canonical application data access. The Python optimizer returns a proposal only and never writes application state or DynamoDB.
