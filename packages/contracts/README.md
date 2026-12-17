# @shaadise/contracts

Canonical cross-workstream contract package.

- `schemas/`: 14 draft JSON Schema files are committed, covering Event, Membership, Guest, Venue, VenueObject, Table/Chair, Constraint, Assignment, Optimizer request/result, execution input and Revision.
- `src/`: TypeScript types/exports for React and Node are planned; not implemented yet.
- `fixtures/`: 4 committed draft valid JSON examples for Guest, OptimizerGuest, Venue and Constraint. More optimizer request/result/execution/revision and invalid fixtures are still needed.

JSON Schema is intended to be the language-neutral validation source; TypeScript types must be generated or kept in sync, not treated as a competing specification. Schema validation scripts, Python/Node parity checks and CI are planned, not implemented. The current schemas are draft artifacts and still require review before application implementation.
