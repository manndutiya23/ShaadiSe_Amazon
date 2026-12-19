# ShaadiSe — Decisions Log

Record material changes here with date, owner, context, consequences and verification.

**Decision convention:** The baseline below was reviewed by the team and is frozen. Frozen describes an agreed design/technology direction, not completed implementation. Runtime and AWS verification are tracked separately in `docs/PROTOTYPE_STATUS.md`.

## Frozen baseline — 17 December 2026

| Area | Frozen decision | Owner |
|---|---|---|
| Product | ShaadiSe; one wedding function/event per workspace | Team |
| Scope | Tier 1 → Tier 2 → Tier 3 are sequential delivery commitments; no general wedding suite | Team |
| Demo | 400–500 synthetic guests; no real guest data in Git | Team |
| JavaScript runtime | Node.js 26.14.0 LTS; npm 11.21.3 | Mann |
| Monorepo | npm workspaces: `apps/web`, `apps/api`, `packages/contracts`; one root package-lock | Mann |
| Frontend | React 19.3.1 + TypeScript 7.0.2 + Vite 8.4.4 | Laksh |
| 2D | React Konva 19.3.2 + Konva 10.14.0 | Laksh |
| 3D | Three.js 0.187.0 + React Three Fiber 9.8.2 + Drei 10.7.9 | Laksh |
| API | Hono 5.0.3; `@hono/node-server` 2.1.13 locally; `@hono/aws-lambda` 1.0.3 on Lambda | Mann |
| Optimizer | Python 3.14 + FastAPI 0.168.1 + Uvicorn 0.58.0 + Mangum 0.22.0 | Gandharva |
| Contracts | JSON Schema Draft 2020-12 under `packages/contracts/schemas/` is canonical | Mann steward |
| Guest age | `ageGroup` only (`child`, `adult`, `elderly`); numeric `age` forbidden | Team |
| Venue coordinates | Metres; origin top-left; +X right; +Y down; clockwise `rotationDegrees` from +X | Team |
| 3D coordinate adapter | Canonical `(x,y)` maps to Three.js world `(x,0,y)`; rotation about world +Y is `-rotationDegrees` (radians). Changed 18 Dec from `(x,0,-y)`, see change record below | Laksh |
| Hosting | AWS Amplify Hosting | Mann |
| API entry | API Gateway HTTP API → Node.js Lambda | Mann |
| Identity | Cognito User Pools; Node enforces event membership/roles | Mann |
| Data | DynamoDB for canonical event-scoped application state | Mann |
| Files | S3 for uploads, exports, assets and large workflow snapshots | Mann |
| Compute | AWS Lambda for Node API, optimizer, ingestion and discrete tasks | Mann |
| Optimization workflow | Step Functions Standard orchestrates validation → optimizer → validation → proposal persistence | Mann |
| AI | Bedrock proposes structured constraints; user previews/approves; deterministic optimizer assigns | Joint |
| Observability | CloudWatch | Mann |
| Persistence boundary | Python optimizer returns a proposal only; Node-owned workflow logic validates and persists; Python has no DynamoDB write permission | Team |
| Plan lifecycle | Published revisions immutable; edits and rollbacks create new revisions | Team |
| Guest lookup | No guest account; invitation-specific secret/token; minimal assignment-only response | Team |
| File ownership | Laksh: `apps/web/**`; Mann: `apps/api/**`, `infrastructure/**`, root config and contract stewardship; Gandharva: `services/optimizer/**` | Team |

## Implementation work under the frozen baseline

These are engineering tasks, not undecided architecture alternatives:

- Generate/commit the root npm lockfile after the first clean `npm install`.
- Implement JSON Schema runtime validation, TypeScript types and Node/Python parity tests.
- Derive DynamoDB keys/indexes from actual query patterns before provisioning.
- Choose and benchmark the deterministic optimizer algorithm against the frozen constraints and 400–500 guest target.
- Implement AWS account/region setup, least-privilege IAM, quotas, budget/credit guardrails and Bedrock model access.
- Implement Step Functions retries, timeouts, idempotency and the exact Node-owned proposal-persistence task.
- Implement guest lookup token format, expiry, revocation and rate limits.
- Implement infrastructure-as-code and verify deployed paths under Architecture A.
- Resolve feature-specific implementation details inside the assigned workstream; coordinate any change that affects contracts or another workstream.

A proposal to change a frozen baseline requires a decision record and review by affected owners before code changes.

## Change records

### 2026-12-18 — Three.js floor mapping changed from `(x,0,-y)` to `(x,0,y)`
- Owner: Laksh (3D coordinate adapter). Reviewed by Gandharva (optimizer). Mann to approve the matching `API_CONTRACT.md` and `DATA_MODEL.md` wording.
- Context/problem: Canonical geometry is +X right, +Y down (top-left origin). Three.js world axes are right-handed with +Y up. Mapping canonical `(x,y)` to `(x,0,-y)` reflects the plan: seen from above, or walking in from the entrance, left and right are swapped compared with the 2D plan, and clockwise rotations turn anticlockwise.
- Options considered: (1) keep `(x,0,-y)` and accept a mirrored 3D view; (2) keep `(x,0,-y)` and flip the scene with a negative scale; (3) map to `(x,0,y)` with rotation about +Y of `-rotationDegrees`.
- Decision: option 3. Canonical `(x,y)` → Three.js world `(x,0,y)`; canonical clockwise `rotationDegrees` → `rotation.y = -rotationDegrees × π/180`.
- Alternatives rejected and why: option 1 breaks the requirement that 2D and 3D show the same venue; option 2 inverts face winding and lighting and adds a hidden transform to every object.
- Affected contracts/workstreams: web 3D renderer only (`apps/web/src/domain/geometry.ts`, `toWorld` / `toWorldRotationY`). Canonical geometry, JSON Schemas, API payloads and the optimizer are unchanged; the optimizer uses the 2D data only. Also confirmed by Laksh and Gandharva: `position` is the centre of a table or venue object and rotation turns the shape about that centre, as both the web app and `services/optimizer/app/solver/geometry.py` already assume.
- Time/deployment/demo risk: none beyond this documentation update; no stored data changes.
- Acceptance criteria / verification: in the web app's side-by-side view, a table dragged or rotated in 2D appears in the same place and turned the same way in 3D, and walking in from the entrance keeps the mandap on the left as in the plan (checked in a browser, PR #3). Gandharva reports running the demo venue through the optimizer: completed, 0 unassigned.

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
