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
- File ownership: `docs/FILE_OWNERSHIP.md`

Use **ShaadiSe** consistently. Product title: “ShaadiSe — intelligent wedding seating.”

## Current implementation state

Implementation is active. C0 product/architecture/contracts are frozen. The C1 foundations are committed: the web app contains a dashboard and venue workspace with 2D/3D venue components, and Gandharva's deterministic optimizer has substantial local test and separate AWS Lambda evidence. Guest import, seating review, publishing and guest lookup are not complete.

A local C3 Node-to-FastAPI adapter and its frontend seating planner are committed on `feat/c3-seating-frontend-integration`. The local server mounts the in-memory adapter; the web app submits the current guest/venue snapshot, polls status and renders optimizer results in the planner and 3D venue. This combined workflow still needs a local test/build and real three-service smoke run before claiming local verification. The Lambda handler deliberately imports only the plain Hono app. The separately deployed optimizer Lambda does not mean Node API Gateway or Step Functions are connected.

Use `docs/PROTOTYPE_STATUS.md` for evidence-backed status. Do not infer verification from committed code.

## Frozen architecture and stack

- Architecture A: Amplify Hosting → API Gateway HTTP API → Hono 5 on Node.js 26 Lambda.
- Node.js 26.14.0 + npm 11.21.3; npm workspaces.
- React 19.3.1 + TypeScript 7.0.2 + Vite 8.4.4.
- React Konva 19.3.2 + Konva 10.14.0 for 2D.
- Three.js 0.187.0 + React Three Fiber 9.8.2 + Drei 10.7.9 for 3D.
- Hono 5.0.3; `@hono/node-server` 2.1.13 locally and `@hono/aws-lambda` 1.0.3 on Lambda.
- Python 3.14 + FastAPI 0.168.1 + Uvicorn 0.58.0 + Mangum 0.22.0.
- Cognito authenticates owner/coordinator; Node enforces event roles.
- DynamoDB is canonical application storage; S3 stores uploads/exports/assets/large snapshots.
- Step Functions Standard orchestrates optimization; Lambda executes discrete workflow tasks.
- Python optimizer never writes directly to DynamoDB or publishes plans.
- Bedrock proposes structured constraints only; user approves; deterministic optimizer assigns.
- One canonical venue geometry model is shared by 2D, 3D and optimizer.
- Published revisions are immutable; edits create new drafts/revisions.

## Frozen workspace ownership

- Mann: `apps/api/**`, `infrastructure/**`, root workspace files/lockfile/scripts and shared contract stewardship.
- Laksh: `apps/web/**`.
- Gandharva: `services/optimizer/**`.
- Shared contracts: `packages/contracts/**`; coordinate all changes through Mann.

Do not modify another owner's files or root config without explicit coordination.

## Contract discipline

JSON Schema Draft 2020-12 in `packages/contracts/schemas/` is canonical. Never invent or silently change shared field names/enums. Contract changes update schema, types/validators, fixtures, tests and docs. Guest records use `ageGroup` only (`child | adult | elderly`); never collect/import/store numeric `age`. Timestamps are ISO 8601 date-time strings; IDs are UUID strings where the schema declares UUID format. Renderer state is not domain data.

## Scope discipline

Single-event seating workflow. Tier 1/2/3 are sequential commitments; do not silently remove a tier. No general wedding suite or CAD application. Prioritize visible user value and repeatable demo.

## Security and truthfulness

Synthetic demo data only. Never commit secrets/tokens/real guest data. Guest lookup must not expose accessibility, dietary or private notes. Do not claim a mock is live, an unimplemented service is integrated, unmeasured performance is proven or safety compliance is certified.

## Implementation discipline

Inspect existing code/scripts before replacement; keep changes within the assigned workstream; add/update tests for behavior and contract changes; run relevant checks and report honestly; update prototype status only with evidence.
