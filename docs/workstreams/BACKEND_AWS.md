# Workstream — Mann: Platform, Node API and AWS

**Ownership:** `apps/api/`, `infrastructure/`, deployment/AWS map, API contract coordination.

## Responsibilities
- Node.js + TypeScript application API and business rules.
- Cognito JWT validation, event membership and server-side roles.
- DynamoDB persistence/access patterns.
- S3 presigned CSV upload/export download; ingestion Lambda and import status.
- Step Functions state machine/tasks for optimization.
- Secure bounded invocation of Python FastAPI; Bedrock validation/pending constraints.
- CloudWatch logs, environment, deployment and release verification.

## Independent development

Build API skeleton and contract tests using shared fixtures. Keep AWS behind service adapters. Local development may use explicit local adapters but mocks and deployed paths must remain distinguishable. Optimizer must not receive DynamoDB write credentials.

## First proofs
1. Node health endpoint and local run command.
2. JWT verification/authorization middleware and role tests.
3. Event-scoped DynamoDB read/write proof.
4. S3 presigned upload proof.
5. Step Functions execution initiated by Node and visible status.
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
