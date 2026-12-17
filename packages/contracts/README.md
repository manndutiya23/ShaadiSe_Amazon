# @shaadise/contracts

Canonical cross-workstream contract package.

- `schemas/`: 14 JSON Schema Draft 2020-12 files. These are the canonical source of truth for Event, EventMembership, Guest, OptimizerGuest, Venue, VenueObject, SeatingTable, Chair, Constraint, Assignment, OptimizationRequest, OptimizationResult, OptimizationExecutionInput and PlanRevision.
- `src/`: TypeScript types/exports are generated or maintained in sync with the schemas; they must not become a competing source of truth.
- `fixtures/`: 4 committed valid JSON examples (Guest, OptimizerGuest, Venue and Constraint). Optimizer request/result/execution/revision and invalid fixtures remain to be added.

The team has frozen the schema-first approach. React, Node and Python consumers conform to the same schemas. Runtime validation, schema tests and Node/Python parity checks are still to be implemented. Shared contract changes are coordinated through Mann and require fixture, type/validator, test and documentation updates.

Guest age is `ageGroup` only; there is no numeric `age` property. Venue has separate `objects` and `tables` arrays. Tables contain chairs; SeatingAssignment links a guest to a table/optional chair.
