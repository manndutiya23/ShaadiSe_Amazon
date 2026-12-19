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

The following production routes are implemented in the Phase 1 branch and the updated Lambda ZIP is deployed to `shaadise-api` (19 Dec 2026). API Gateway `GET /health` returned HTTP 200. The protected event/optimization routes and live AWS persistence are implemented but still need the first real Cognito-authenticated end-to-end acceptance run.

The Lambda handler in `src/lambda.ts` uses `src/aws-app.ts`, not the local in-memory app. API Gateway's Cognito JWT authorizer validates the bearer token. The original API Gateway event is available to Hono routes, which read the verified `sub` claim and enforce event ownership or coordinator membership.

Current production routes:

- `PUT /events/{eventId}` — owner creates an event record. The owner Cognito subject is taken from the verified JWT, never from the request body. Repeating the same create request is safe.
- `GET /events/{eventId}` — owner/coordinator reads the event record.
- `POST /events/{eventId}/optimizations` — validates the OptimizationRequest, checks event ownership/venue identity, writes an immutable versioned snapshot to S3, records the run in DynamoDB, and starts the Step Functions state machine. Returns `202 Accepted`.
- `GET /events/{eventId}/optimizations/{runId}` — describes the Step Functions execution. When it succeeds, the API reads the exact S3 snapshot version, verifies its checksum, validates result identity and assignment invariants, and persists the proposal in DynamoDB before returning it.

DynamoDB access patterns used by this slice:

- Event metadata: `PK=EVENT#{eventId}`, `SK=META`.
- Coordinator membership lookup: `PK=EVENT#{eventId}`, `SK=MEMBER#{cognitoSub}`, with `role=coordinator`.
- Optimization run: `PK=EVENT#{eventId}`, `SK=OPTIMIZATION#{runId}`.
- Proposal: `PK=EVENT#{eventId}`, `SK=PROPOSAL#{runId}`.

S3 optimization snapshots use `events/{eventId}/snapshots/{runId}.json`. The API records the S3 VersionId and SHA-256 in the Step Functions input so the optimizer reads the exact immutable version.

Required Lambda environment variables:

- `SHAADISE_TABLE_NAME`
- `SHAADISE_BUCKET_NAME`
- `SHAADISE_OPTIMIZATION_STATE_MACHINE_ARN`

The Terraform change scopes the API Lambda role to GetItem/PutItem on the application table, GetObject/PutObject/GetObjectVersion on the event snapshot namespace, and StartExecution/DescribeExecution for the optimization state machine. The team reports that the matching IAM permissions and required environment variables have been applied through the AWS Console; confirm them during the first authenticated request and reconcile console changes with Terraform before any subsequent apply.

**Current boundary:** the production orchestration slice is implemented and deployed, but its protected live path has not yet been exercised end-to-end. Guest/venue CRUD beyond the event metadata route, CSV ingestion, coordinator invitation/revocation, manual seating edits, publishing, exports and Bedrock routes remain separate work.

The deployed API's public health route was checked on 19 Dec 2026 and returned HTTP 200. The root workspace passed `npm ci`, typecheck and production build; 22 API tests passed. See `docs/AWS_PHASE1_HANDOFF.md` for the package SHA-256, current evidence and remaining acceptance test.

## Request tracing and errors

Every request receives a server-generated UUID in the `X-Request-Id` response header. Caller-provided request IDs are not trusted.

Unknown routes return the standard 404 error envelope. Unhandled errors return a generic HTTP 500 envelope; internal diagnostics are logged with the request ID for correlation. Stack traces and internal error messages are not returned to clients.

Node owns application authorization and canonical application data access. The Python optimizer returns a proposal only and never writes application state or DynamoDB.
