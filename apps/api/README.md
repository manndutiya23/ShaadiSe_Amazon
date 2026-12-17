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
- `npm run typecheck` and `npm run build` — JavaScript workspace checks.

The starter exposes `GET /health` only. Authentication, event authorization, persistence, S3, Bedrock and Step Functions are not implemented by this scaffold.

Node owns application authorization and canonical application data access. The Python optimizer never writes application state or DynamoDB.
