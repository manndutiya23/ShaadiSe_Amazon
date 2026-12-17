# ShaadiSe — Repository Instructions for AI Coding Agents

Read before changing code.

## Source of truth

- Product/scope: `docs/PROJECT_BRIEF.md`
- Architecture: `docs/ARCHITECTURE.md`
- API: `docs/API_CONTRACT.md`
- Domain: `docs/DATA_MODEL.md`
- Decisions: `docs/DECISIONS.md`
- Integration: `docs/INTEGRATION_PLAN.md`
- Verified status: `docs/PROTOTYPE_STATUS.md`
- Human workflow: `CONTRIBUTING.md`

Use **ShaadiSe** consistently. Product title: “ShaadiSe — intelligent wedding seating.”

## Current phase

Documentation and contract refinement only. Do not start application code, deploy AWS infrastructure or describe any planned service as integrated until the project explicitly enters implementation and evidence exists.

## Architecture boundaries

- React + TypeScript; React Konva 2D; Three.js + React Three Fiber 3D.
- Architecture A is the selected serverless design: Amplify Hosting → API Gateway HTTP API → Node.js Lambda.
- Node.js + TypeScript remains the application backend, authorization boundary and application data owner.
- Python + FastAPI optimizer runs on Lambda through a Lambda-compatible ASGI adapter; it is deterministic and independently testable.
- Cognito authenticates owner/coordinator; Node enforces event roles.
- Step Functions Standard orchestrates optimization; Lambda executes discrete workflow and ingestion tasks.
- Python optimizer never writes directly to DynamoDB or publishes plans.
- Bedrock proposes structured constraints only; user approves; deterministic optimizer assigns.
- One canonical venue geometry model is shared by 2D, 3D and optimizer.
- Published revisions are immutable; edits create new drafts/revisions.

## Contract discipline

Never invent/silently change shared field names or enums. Use `packages/contracts/`, canonical draft fixtures and schema validation. Contract changes update schema, types, fixtures, tests and docs. Guest records use `ageGroup` only (`child | adult | elderly`); never collect or store numeric `age`. Timestamps are ISO 8601 UTC; IDs are stable opaque strings. Renderer state is not domain data.

## Scope discipline

Single-event seating workflow. Tier 1/2/3 are sequential commitments; don't silently remove Tier 2/3. No general wedding suite or CAD application. Prioritize visible user value and repeatable demo. No AWS service name-dropping.

## Security and truthfulness

Synthetic demo data only. Never commit secrets/tokens/real guest data. Guest lookup must not expose accessibility, dietary or private notes. Do not claim a mock is live, unimplemented services integrated, unmeasured performance proven or certified safety compliance.

## Workstream boundaries

- Mann: `apps/api/`, `infrastructure/`, AWS/integration.
- Laksh: `apps/web/`.
- Gandharva: `services/optimizer/`.
- Shared contracts require coordination.

## Implementation discipline

Inspect existing code/scripts before replacement; keep changes focused; add/update tests for behavior and contract changes; run relevant checks and report honestly; update prototype status only with evidence.
