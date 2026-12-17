# File ownership

Use these boundaries to avoid two people creating or editing the same application files.

| Owner | Owns these paths | Scope |
|---|---|---|
| Laksh | `apps/web/**` | React frontend: pages, components, features, assets, styling and frontend utilities. |
| Mann | `apps/api/**`, `infrastructure/**`, root workspace files | Node API, backend integrations, AWS infrastructure, root npm workspace, lockfile and shared developer tooling. |
| Gandharva | `services/optimizer/**` | Python optimizer, constraints, solver and optimizer tests. |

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
