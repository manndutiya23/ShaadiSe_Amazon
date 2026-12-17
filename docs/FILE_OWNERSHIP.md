# File ownership

Use these boundaries to avoid two people creating or editing the same application files.

| Owner | Owns these paths | Scope |
|---|---|---|
| Laksh | `apps/web/**` | React frontend: pages, components, features, assets, styling and frontend utilities. |
| Mann | `apps/api/**`, `infrastructure/**` | Node.js application API, backend integrations and AWS infrastructure. |
| Gandharva | `services/optimizer/**` | Python optimizer, constraints, solver and optimizer tests. |

## Shared contracts

- `packages/contracts/**` is the single canonical contract location.
- Mann is the contract steward and owns edits to shared contract files. Laksh and Gandharva should request or review changes rather than independently editing the same contract files.
- Do not create duplicate Guest, Venue, Constraint, Optimization Request/Result or Seating Assignment definitions inside individual workstreams.

## Workstream documentation

- Laksh: `docs/workstreams/FRONTEND.md`
- Mann: `docs/workstreams/BACKEND_AWS.md`
- Gandharva: `docs/workstreams/OPTIMIZER.md`

For shared documentation, coordinate one editor per change. The assigned workstream owner should make changes inside their own application paths; cross-workstream edits should be coordinated before they are made.
