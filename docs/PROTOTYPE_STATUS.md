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

C1 foundations are committed. C2 components are at different levels of completion. The C3 local Node-to-FastAPI adapter and the React seating planner are wired on `feat/c3-seating-frontend-integration`: the browser submits the current guest/venue snapshot, polls the Node run endpoint and renders the proposal in the planner and 3D venue. The API tests, web/API typecheck/build and complete three-service browser flow have **not yet been executed in this checkpoint**, so C3 is **not yet locally verified**.

Gandharva's optimizer progress log separately records 237 passing Python tests, a Lambda emulator smoke test and real AWS Lambda console invocations in `ap-south-1`, including a 450-guest synthetic request. This does not prove API Gateway or Step Functions integration.

## Evidence-based status

| Capability / artifact | Status | Owner | Evidence / limitation |
|---|---|---|---|
| Product brief and scope | Implemented (documentation) | Team | Frozen baseline in `docs/PROJECT_BRIEF.md` |
| Architecture A design | Implemented (documentation) | Team | Serverless design documented; full application path not deployed |
| Shared JSON Schemas | Implemented (contract artifacts; runtime validation partial) | Mann steward | Canonical Draft 2020-12 schemas in `packages/contracts/schemas/`; Python optimizer validates its request/result |
| Shared JSON fixtures | Partially implemented | Shared | Canonical and optimizer fixtures exist; complete API/invalid-fixture coverage remains |
| npm workspace and lockfile | Local verified | Mann | Root lockfile committed; previous Windows run recorded `npm ci`, `npm run typecheck` and `npm run build`; clean-clone repeat remains pending |
| React app shell and dashboard | Scaffolded (build verified; runtime pending) | Laksh | Components committed; full browser/release verification not recorded here |
| 2D venue editor | Partially implemented | Laksh | React Konva editor, venue store, templates and properties panel committed; guest assignment workflow is not complete |
| 3D venue walkthrough | Partially implemented | Laksh | React Three Fiber scene reads the venue model; full product walkthrough and release verification remain |
| Guest import and management UI | Partially implemented | Laksh | Synthetic CSV import, mapping/validation and browser-local guest storage are committed; no live S3/ingestion/DynamoDB path |
| Seating generation/review UI | Partially implemented | Laksh / Mann | Seating planner submits through the local Node adapter, polls status and renders assignments, unseated guests, violations and explanations; no manual assignment editing or publication yet; local runtime/build verification pending |
| Hono Node API | Scaffolded (build verified; runtime pending) | Mann | Health/error handling and separate local/Lambda entrypoints committed; local server runtime check pending |
| Local Node-to-FastAPI adapter | Partially implemented | Mann | `feat/c3-seating-frontend-integration` contains local-only POST/GET routes, bounded invocation, response/invariant checks and in-memory run state; API tests committed but not executed here; not durable or AWS-backed |
| FastAPI deterministic optimizer | Local verified (per owner evidence) | Gandharva | `services/optimizer/PROGRESS.md` records 237 passing pytest tests, deterministic behavior and the local handler/HTTP path |
| Python optimizer Lambda | AWS verified | Gandharva / Mann | `services/optimizer/PROGRESS.md` records a deployed `shaadise-optimizer` function in `ap-south-1`, real console invocations including 450 synthetic guests, and CloudWatch log evidence |
| Local three-service end-to-end flow | In progress | Shared | React client and results UI are wired to the Node adapter and Python contract; actual three-service runtime and browser walkthrough still need to be demonstrated |
| Cognito and Node authorization | Planned | Mann | Not configured or verified |
| DynamoDB application persistence | Planned | Mann | Not configured or verified |
| S3 CSV ingestion/exports | Planned | Mann | Not configured or verified |
| Step Functions orchestration | Planned | Mann | Not deployed or connected to Node / optimizer Lambda |
| Bedrock constraint interpretation | Planned | Joint | No live invocation; user-approval UX not implemented |
| Guest lookup and publication | Planned | Joint | Not implemented |
| Full application deployment | Planned | Mann | Amplify/API Gateway application path not verified |

## Evidence rule

Link PR/commit, tests, deployed resource/log or reproducible demo evidence for every status promotion. Committed files prove that scaffolds exist, not that they install, run, validate contracts or use AWS.
