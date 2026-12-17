# File ownership

This file defines the initial implementation boundaries for the three-person team. Keep work inside the assigned paths so two people do not independently create or modify the same application files.

## Exclusive ownership

| Owner | Paths | Responsibility |
|---|---|---|
| Laksh | `apps/web/**` | React frontend, routes/app shell, shared frontend components, feature screens, hooks, styling and frontend-specific utilities. |
| Mann | `apps/api/**`, `infrastructure/**` | Node.js application API, API-side integrations, AWS infrastructure and workflow integration boundary. |
| Gandharva | `services/optimizer/**` | Python/FastAPI optimizer, constraint handling, solver implementation and optimizer tests. |

## Shared areas

- `packages/contracts/**` is the canonical shared contract area. Mann is the contract steward; Laksh and Gandharva should review changes that affect their interfaces.
- A contract change should be made by one author at a time. Keep the relevant schema and fixture changes together.
- Do not create competing copies of shared Guest, Venue, Constraint, Optimization Request/Result or Seating Assignment definitions inside each workstream. Workstreams should consume the shared contracts.
- `docs/workstreams/FRONTEND.md`, `BACKEND_AWS.md` and `OPTIMIZER.md` are maintained by Laksh, Mann and Gandharva respectively.
- For other shared documentation or demo data, have one person author a given file change and request review from the others rather than editing the same file concurrently.

## Collaboration rule

A workstream owner may request changes to another workstream's files, but the assigned owner makes those edits. Cross-workstream changes should be coordinated through a pull request. Do not add a second implementation of a responsibility in another owner's directory.
