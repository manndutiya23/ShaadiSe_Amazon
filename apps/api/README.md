# Application API

**Owner:** Mann  
**Path ownership:** `apps/api/**`

## Frozen stack

- Node.js 26.14.0 + TypeScript 7.0.2
- Hono 5.0.3 for HTTP routes
- `@hono/node-server` 2.1.13 for local Node server
- `@hono/aws-lambda` 1.0.3 for the Lambda handler
- API Gateway HTTP API → Node.js 26 Lambda in Architecture A

## Local commands

From repository root:

- `npm run dev:api` — API only at http://127.0.0.1:3000.
- `npm run dev` — frontend + API.
- `npm run test --workspace @shaadise/api` — API request/error middleware tests.
- `npm run typecheck` and `npm run build` — JavaScript workspace checks.

## Request tracing and errors

Every request receives a server-generated UUID in the `X-Request-Id` response header. Caller-provided request IDs are not trusted.

Unknown routes return HTTP 404 with the standard API error envelope. Unhandled errors return a generic HTTP 500 envelope; internal diagnostics are logged with the request ID for correlation. Stack traces and internal error messages are not returned to clients.

## Current API surface

- `GET /health` — public liveness/health response.

Authentication, event authorization, persistence, S3, Bedrock and Step Functions are not implemented yet.

Node owns application authorization and canonical application data access. The Python optimizer never writes application state or DynamoDB.
