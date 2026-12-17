# ShaadiSe — Prototype Status

Update this file only when evidence exists. A mock, scaffold or architecture diagram does not prove an AWS integration.

## Status definitions

- **Planned:** in scope, not yet scaffolded or implemented.
- **Scaffolded (not locally verified):** starter files and commands are committed, but a local install/build or runtime check has not yet been confirmed.
- **Scaffolded (build verified; runtime pending):** install, type-check and/or production-build checks pass, but the service has not yet been started and smoke-tested.
- **Partially implemented:** some required artifacts or behavior exist, but coverage is incomplete.
- **Implemented (documentation):** the documentation/artifact itself is committed; this does not imply an executable feature.
- **In progress:** actively being built.
- **Local verified:** runs locally and passes component checks.
- **Integrated:** works across connected components.
- **AWS verified:** actual AWS service path tested in target account/region.
- **Demo verified:** works in final release build and repeatable demo.

## Current phase

C1 — runnable workspace and independent implementation skeletons. C0 product/architecture/contract baseline is complete. The root lockfile is generated and committed. Mann has verified `npm ci`, `npm run typecheck` and `npm run build` on a Windows development machine. A clean-clone repeat, local service startup/health smoke tests and Python optimizer setup are still pending.

## Evidence-based status

| Capability / artifact | Status | Owner | Evidence / limitation |
|---|---|---|---|
| Product brief and scope | Implemented (documentation) | Team | Frozen baseline in `docs/PROJECT_BRIEF.md` |
| File ownership | Implemented (documentation) | Mann | `docs/FILE_OWNERSHIP.md` |
| Architecture A design | Implemented (documentation) | Team | Serverless design documented; not deployed |
| Shared JSON Schemas | Implemented (contract artifacts; runtime validation pending) | Mann steward | 14 schema files committed; canonical but no runtime validators yet |
| Shared JSON fixtures | Partially implemented | Shared | 4 valid draft fixtures committed; optimizer request/result/execution/revision and invalid fixtures remain |
| Guest age-group contract | Implemented (contract artifact) | Shared | Guest schema requires `ageGroup` only; no numeric `age` field |
| npm workspace and lockfile | Local verified | Mann | Root `package-lock.json` committed; Mann ran `npm ci`, `npm run typecheck` and `npm run build` successfully on Windows. Clean-clone repeat not yet recorded. |
| React/Vite web shell | Scaffolded (build verified; runtime pending) | Laksh | TypeScript check and Vite production build pass in Mann's workspace; browser/runtime smoke test not yet recorded. No product feature workflows. |
| Hono Node API | Scaffolded (build verified; runtime pending) | Mann | TypeScript check and production build pass; local server/`/health` smoke test not yet recorded. No auth or persistence. |
| FastAPI optimizer service | Scaffolded (not locally verified) | Gandharva | FastAPI `/health` and Mangum handler; no optimizer algorithm |
| Local combined dev commands | Scaffolded (build verified; runtime pending) | Mann | `npm run dev` and `npm run dev:all` are configured; combined startup and health checks remain pending. |
| React Konva editor | Planned | Laksh | Dependency included; editor behavior not implemented |
| 3D walkthrough | Planned | Laksh | Dependencies included; scene not implemented |
| Optimizer logic | Planned | Gandharva | No seating algorithm or constraint solver yet |
| Contract validators/types/parity tests | Planned | Shared | Canonical schemas exist; runtime validators/parity checks not implemented |
| Cognito | Planned | Mann | Not configured or AWS verified |
| DynamoDB | Planned | Mann | Not configured or AWS verified |
| S3 CSV ingestion | Planned | Mann | Not configured or AWS verified |
| Step Functions | Planned | Mann | Not deployed or AWS verified |
| Python optimizer Lambda | Planned | Gandharva | Local handler scaffold only; packaging/deploy path not verified |
| Bedrock | Planned | Joint | Model access unverified; no live invocation |
| Exports and guest lookup | Planned | Joint | Not implemented |
| Deployment | Planned | Mann | Architecture A selected; account/region/IAM/resource verification pending |

## Evidence rule

Link PR/commit, tests, deployed resource/log or reproducible demo evidence for every status promotion. Committed files prove that scaffolds exist, not that they install, run, validate contracts or use AWS.
