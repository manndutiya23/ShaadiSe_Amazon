# ShaadiSe — Decisions Log

Record material decisions here with date, owner, context, alternatives, choice, consequences and verification. Newest first. Do not silently change locked decisions.

## 2026-12-17 — Initial decisions

| Decision | Choice | Status |
|---|---|---|
| Name | ShaadiSe | Locked |
| Scope | One wedding function, no broad wedding suite | Locked |
| Ambition | Full-product experience, not production-scale completeness | Locked |
| Demo | 400–500 synthetic guests | Agreed |
| Frontend | React + TypeScript | Selected |
| 2D | React Konva | Locked |
| 3D | Three.js + React Three Fiber | Selected direction |
| Backend | Node.js + TypeScript; Node owns app data | Selected |
| Optimizer | Python + FastAPI; no direct DB writes | Selected |
| Repository | Monorepo | Locked |
| Identity | Cognito User Pools | Locked |
| Database | DynamoDB | Selected |
| Storage | S3 | Selected |
| Event compute | Lambda | Required |
| Orchestration | Step Functions for optimization | Locked |
| AI | Bedrock; preview/approval; deterministic optimizer assigns | Selected |
| Logs | CloudWatch | Selected |
| Frontend hosting | Amplify Hosting | Proposed; C0 validation |
| Service hosting | App Runner | Proposed; C0 validation |

## Checkpoint 0 pending

Package manager/workspace tooling; JSON Schema tooling; DynamoDB key design; AWS region/account/quotas/credits/IaC; Amplify/App Runner availability; Bedrock model/region; Lambda/Step Functions adapter/networking/timeouts; coordinate convention; ID and guest lookup token format.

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
