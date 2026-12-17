# ShaadiSe — Prototype Status

Update this file only when evidence exists. A mock/architecture diagram does not prove an AWS integration.

## Status definitions

- **Planned:** in scope, not implemented.
- **Partially implemented:** some required artifacts are committed, but coverage or validation is incomplete.
- **Implemented (documentation):** the documentation/artifact itself is committed; this does not imply an executable feature.
- **In progress:** actively being built.
- **Local verified:** runs locally and passes component checks.
- **Integrated:** works across connected components.
- **AWS verified:** actual AWS service path tested in target account/region.
- **Demo verified:** works in final release build and repeatable demo.

## Current phase

Documentation and contract refinement only. Application implementation, runtime validation and AWS deployment are planned for a later phase.

## Evidence-based status

| Capability / artifact | Status | Owner | Evidence / limitation |
|---|---|---|---|
| Product brief and scope | Implemented (documentation) | Team | `docs/PROJECT_BRIEF.md` committed |
| Repository/documentation scaffold | Implemented (documentation) | Mann | Root README, docs, workstreams and repo placeholders committed; no runnable application yet |
| Architecture A design | Implemented (documentation) | Team | Serverless design documented in `docs/ARCHITECTURE.md`; not deployed |
| Shared JSON Schemas | Partially implemented | Shared | 14 draft schema files committed; review and runtime validation tooling remain pending |
| Shared JSON fixtures | Partially implemented | Shared | 4 draft valid fixtures committed (guest, optimizer guest, venue, constraint); request/result/revision fixtures remain pending |
| Guest age-group contract | Implemented (draft artifact) | Shared | Guest schema requires `ageGroup` only; no numeric `age` field |
| React frontend | Planned | Laksh | Not scaffolded |
| React Konva editor | Planned | Laksh | Technology direction documented |
| 3D walkthrough | Planned | Laksh | Stack direction documented |
| Node API on Lambda | Planned | Mann | No application code or deployment |
| API Gateway HTTP API | Planned | Mann | Architecture documented; not configured |
| Cognito | Planned | Mann | Not configured |
| DynamoDB | Planned | Mann | Not configured |
| S3 CSV ingestion | Planned | Mann | Not configured |
| Lambda workflow/ingestion tasks | Planned | Mann | Not deployed |
| Step Functions | Planned | Mann | Not deployed |
| Python optimizer Lambda | Planned | Gandharva | No optimizer implementation or deployment |
| Bedrock | Planned | Joint | Model access unverified; no live invocation |
| Exports and guest lookup | Planned | Joint | Not implemented |
| Contract validation scripts/CI | Planned | Shared | No validators or workflow committed |
| Deployment | Planned | Mann | Architecture A selected; account/region/runtime checks pending |

## Evidence rule

Link PR/commit, tests, deployed resource/log or reproducible demo evidence for every status promotion. A committed schema or fixture is evidence that the artifact exists, not proof that it validates across Node/Python or is used by an application.
