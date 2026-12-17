# File ownership

Use these boundaries to avoid two people creating or editing the same application files.

| Owner | Owns these paths | Scope |
|---|---|---|
| Laksh | `apps/web/**` | React frontend: pages, components, features, assets, styling and frontend utilities. |
| Mann | `apps/api/**`, `infrastructure/**`, root workspace files | Node API, backend integrations, AWS infrastructure and deployment, IAM, Step Functions, root npm workspace, lockfile and shared developer tooling. |
| Gandharva | `services/optimizer/**` | Python optimizer, constraints, solver/tests, Mangum Lambda handler and optimizer-side Python packaging/runtime verification. |

## AWS optimizer boundary

- Gandharva owns the Lambda-ready Python artifact and handler behavior inside `services/optimizer/**`, keeping the same FastAPI app usable locally through Uvicorn and on Lambda through Mangum.
- Mann owns AWS resource provisioning/deployment configuration, `infrastructure/**`, IAM roles/policies, Step Functions and Node API orchestration.
- Gandharva and Mann coordinate Lambda runtime settings and a real invocation test. The deployed function must have only the permissions it needs; the optimizer must not have DynamoDB write access.
- A local handler/package test is not an AWS integration. Mark the optimizer AWS path verified only after a real deployed invocation and logs have been checked.

## Shared contracts

- `packages/contracts/**` is the single canonical contract location.
- Mann is the contract steward and owns edits to shared contract files. Laksh and Gandharva review changes that affect their interfaces.
- Do not create duplicate Guest, Venue, Constraint, Optimization Request/Result or Seating Assignment definitions inside individual workstreams.
- A contract change updates schemas, fixtures, TypeScript types/validators, Python validators/tests and docs together.

## Workstream documentation

- Laksh: `docs/workstreams/FRONTEND.md`
- Mann: `docs/workstreams/BACKEND_AWS.md`
- Gandharva: `docs/workstreams/OPTIMIZER.md`

For other shared documentation or demo data, coordinate one editor per file change. Cross-workstream edits must be coordinated with the assigned owner.
