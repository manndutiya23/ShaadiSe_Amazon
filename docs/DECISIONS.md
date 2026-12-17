# ShaadiSe — Decisions Log

Record material choices here with date, owner, context, alternatives, consequences and verification. Do not silently change a documented direction.

**Status convention:** Every decision status is currently **Pending**. This means implementation and/or verification is pending; it does not mean every choice is still undecided. Architecture A is selected and frozen at the design level, while its implementation remains pending.

## 2026-12-17 — Current design directions

| Decision | Current choice / direction | Status |
|---|---|---|
| Name | ShaadiSe | Pending |
| Scope | One wedding function; no broad wedding suite | Pending |
| Ambition | Full-product experience, not production-scale completeness | Pending |
| Demo | 400–500 synthetic guests | Pending |
| Frontend | React + TypeScript | Pending |
| 2D editor | React Konva | Pending |
| 3D walkthrough | Three.js + React Three Fiber | Pending |
| Application backend | Node.js + TypeScript; Node owns application data and authorization | Pending |
| Optimizer | Python + FastAPI; deterministic proposal only, no direct DB writes | Pending |
| Repository | Monorepo | Pending |
| Identity | Cognito User Pools | Pending |
| Database | DynamoDB | Pending |
| Storage | S3 | Pending |
| API entry point | API Gateway HTTP API → Node.js Lambda | Pending |
| Workflow | Step Functions Standard orchestrates optimization | Pending |
| Optimizer runtime | Python Lambda with a Lambda-compatible FastAPI ASGI adapter | Pending |
| AI | Bedrock proposes structured constraints; user previews/approves; optimizer assigns | Pending |
| Frontend hosting | Amplify Hosting | Pending |
| Logs | CloudWatch | Pending |
| Deployment architecture | **Architecture A — serverless**; no App Runner/container service in the initial design | Pending |

## Open implementation decisions and checks

- Monorepo package manager/workspace tooling and build scripts.
- JSON Schema validation/tooling and TypeScript type-generation approach.
- DynamoDB table/key/index design from access patterns.
- AWS account, region, credits/billing, quotas, IAM and infrastructure-as-code approach.
- Bedrock model/inference profile, region and quota.
- Exact Lambda packaging/runtime/dependency approach for the Python FastAPI optimizer.
- Step Functions task integration, retries, timeouts and idempotency details.
- Coordinate origin, units and rotation convention.
- Guest lookup token format, expiry and revocation behavior.

## Change record template

### YYYY-MM-DD — Decision title
- Owner:
- Context/problem:
- Options considered:
- Decision:
- Alternatives rejected and why:
- Affected contracts/workstreams:
- Time/deployment/demo risk:
- Acceptance criteria / verification:
