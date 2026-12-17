# Workstream — Mann: Platform, Node API and AWS

**Ownership:** `apps/api/`, `infrastructure/`, deployment/AWS map, API contract coordination.

## Responsibilities

- Node.js + TypeScript application API on AWS Lambda, exposed through API Gateway HTTP API.
- Cognito JWT validation, event membership and server-side roles.
- DynamoDB persistence/access patterns.
- S3 presigned CSV upload/export download; ingestion Lambda and import status.
- Step Functions Standard state machine/tasks for optimization.
- Secure bounded invocation of the Python optimizer Lambda; Bedrock validation/pending constraints.
- CloudWatch logs, environment, deployment and release verification.

## Independent development (future implementation phase)

Build API handlers and contract tests using shared fixtures. Keep AWS behind service adapters. Local development may use explicit local adapters, but mocks and deployed paths must remain distinguishable. Optimizer must not receive DynamoDB write credentials.

## First proofs (future)

1. Node API health route through API Gateway.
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
