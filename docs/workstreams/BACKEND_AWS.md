# Workstream — Mann: Platform, Node API and AWS

**Ownership:** `apps/api/**`, `infrastructure/**`, root npm workspace/config/lockfile, deployment/AWS map and API contract coordination.

## Frozen stack

Node.js 26.14.0, npm 11.21.3, TypeScript 7.0.2, Hono 5.0.3, `@hono/node-server` 2.1.13 and `@hono/aws-lambda` 1.0.3.

## Responsibilities

- Node.js + TypeScript application API on AWS Lambda, exposed through API Gateway HTTP API.
- Root npm workspaces, root scripts, Node version files and one lockfile.
- Cognito JWT validation, event membership and server-side roles.
- DynamoDB persistence/access patterns.
- S3 presigned CSV ingestion; browser-generated PDF/CSV exports with checksum-bound upload, DynamoDB manifests and version-pinned signed downloads.
- Step Functions Standard state machine/tasks for optimization.
- Secure bounded invocation of the Python optimizer Lambda; Bedrock validation/pending constraints.
- CloudWatch logs, environment, deployment and release verification.
- Shared schema and API contract stewardship.

## Active implementation

Build API handlers and contract tests using shared fixtures. Keep AWS behind service adapters. Local development uses Hono's Node server; Lambda uses the Hono AWS Lambda adapter. Local mocks and deployed paths remain distinguishable. Optimizer must not receive DynamoDB write credentials.

## First proofs
1. Node API health route locally, then through API Gateway.
2. JWT verification/authorization middleware and role tests.
3. Event-scoped DynamoDB read/write proof.
4. S3 presigned upload proof.
5. Node starts Step Functions execution and exposes visible status.
6. CloudWatch success/failure logs for a workflow.

## Handoff
- PR/commit:
- Endpoints/schemas:
- AWS resources/region (no secrets):
- IAM changes/resource scope:
- Tests/deployment proof:
- Known gaps:
- Required integrations:
- Demo proof:
