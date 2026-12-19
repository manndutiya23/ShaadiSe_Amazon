# Application API

**Owner:** Mann  
**Path ownership:** `apps/api/**`

## Frozen stack

- Node.js 26.14.0 + TypeScript 7.0.2
- Hono 5.0.3 for HTTP routes
- `@hono/node-server` 2.1.13 for the local Node server
- `@hono/aws-lambda` 1.0.3 for the Lambda handler
- API Gateway HTTP API → Node.js 26 Lambda in Architecture A

## Local commands

From repository root:

- `npm run dev:api` — local API at http://127.0.0.1:3000, including the C3 optimizer adapter.
- `npm run dev` — frontend + local API.
- `npm run test --workspace @shaadise/api` — health/error, local optimizer workflow, proposal-invariant and Lambda-boundary tests.
- `npm run typecheck` and `npm run build` — JavaScript workspace checks.

Start the Python optimizer separately with the root `npm run dev:optimizer` command (activate the optimizer virtual environment first). The local Node adapter calls `OPTIMIZER_BASE_URL`, defaulting to `http://127.0.0.1:8000`.

## Local C3 optimization routes

The local server mounts:

- `POST /events/{eventId}/optimizations` — accepts an OptimizationRequest and returns `202 Accepted` with a run ID and status URL.
- `GET /events/{eventId}/optimizations/{runId}` — returns the in-memory run status and, when complete, the Python OptimizationResult.

The local adapter calls the optimizer's `POST /v1/optimize` endpoint. It checks event/venue identity on the request, verifies the optimizer response belongs to the requested event and run, and checks assignment uniqueness, active guest references, table/chair references, table capacity and preservation of valid existing guest/table/chair locks before exposing a proposal. It applies a bounded request timeout and returns sanitized failure details.

**Important boundary:** these routes and their in-memory run store are local C3 scaffolding only. They are composed by `src/local-app.ts`, which is used by `src/server.ts`. The Lambda handler in `src/lambda.ts` imports the plain `app` from `src/app.ts`; it does not mount or expose the local in-memory workflow. C4 will replace this local adapter with Step Functions and durable run storage.

## Request tracing and errors

Every request receives a server-generated UUID in the `X-Request-Id` response header. Caller-provided request IDs are not trusted.

Unknown routes return HTTP 404 with the standard API error envelope. Unhandled errors return a generic HTTP 500 envelope; internal diagnostics are logged with the request ID for correlation. Stack traces and internal error messages are not returned to clients.

## Current AWS boundary

Authentication, event authorization, DynamoDB persistence, S3 ingestion/exports, Bedrock and Step Functions are not implemented in the Node application API yet. The optimizer Lambda has separate evidence recorded in `services/optimizer/PROGRESS.md`; that does not mean the Node API or Step Functions workflow is connected to it.

Node owns application authorization and canonical application data access. The Python optimizer returns a proposal only and never writes application state or DynamoDB.
