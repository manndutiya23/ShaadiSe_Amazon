# @shaadise/contracts

Canonical cross-workstream contract package.

- `schemas/`: JSON Schema for Event, Membership, Guest, Venue, VenueObject, Table/Chair, Constraint, Assignment, Optimizer request/result, Import/Export and Revision.
- `src/`: TypeScript types/exports for React and Node.
- `fixtures/`: valid/invalid JSON examples shared with Python tests.

JSON Schema is the language-neutral validation source; TypeScript types are generated or kept in sync, not a competing specification. Python validates these definitions. Tooling/generation freezes at C0; no finalized schemas are claimed until present and validated from both languages.
