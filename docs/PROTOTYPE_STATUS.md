# ShaadiSe — Prototype Status

Update this file only when evidence exists. A mock/architecture diagram does not prove an AWS integration.

## Status definitions
- **Planned:** in scope, not implemented.
- **In progress:** actively being built.
- **Local verified:** runs locally and passes component checks.
- **Integrated:** works across connected components.
- **AWS verified:** actual AWS service path tested in target account/region.
- **Demo verified:** works in final release build and repeatable demo.

## Initial status

| Capability | Status | Owner | Evidence |
|---|---|---|---|
| Product brief and scope | Agreed | Team | Project decisions documented |
| Repository scaffold | In progress | Mann | Initial repository commit |
| Shared schemas/fixtures | Planned | Shared | Freeze at C0 |
| React frontend | Planned | Laksh | Not scaffolded |
| React Konva editor | Planned | Laksh | Technology agreed |
| 3D walkthrough | Planned | Laksh | Stack direction selected |
| Node API | Planned | Mann | Not scaffolded |
| Cognito | Planned | Mann | Not configured |
| DynamoDB | Planned | Mann | Not configured |
| S3 CSV ingestion | Planned | Mann | Not configured |
| Lambda tasks | Planned | Mann | Not deployed |
| Step Functions | Planned | Mann | Not deployed |
| Python optimizer | Planned | Gandharva | Not scaffolded |
| Bedrock | Planned | Joint | Model access unverified |
| Exports and guest lookup | Planned | Joint | Not implemented |
| Deployment | Planned | Mann | Hosting candidates pending C0 |

## Evidence rule

Link PR/commit, tests, deployed resource/log or reproducible demo evidence for every status promotion. A local fixture is evidence for local component behavior, not AWS integration.
