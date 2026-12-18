# ShaadiSe — Data Model

**Status:** Frozen schema-first contract baseline. The committed JSON Schemas under `packages/contracts/schemas/` are canonical. This document summarizes those schemas; implementation code must conform to the schema files.

## Canonical schema set

The 14 committed JSON Schema Draft 2020-12 files cover Event, EventMembership, Guest, OptimizerGuest, Venue, VenueObject, SeatingTable, Chair, SeatingConstraint, SeatingAssignment, OptimizationRequest, OptimizationResult, OptimizationExecutionInput and PlanRevision.

UUID format is required wherever declared. Date-time values are ISO 8601 strings. Objects reject undeclared properties unless a schema explicitly permits extension data.

## Guest

Required fields: `id`, `eventId`, `fullName`, `ageGroup`, `familyGroupId`, `relationshipToCouple`, `relationshipToGuests`, `dietaryPreference`, `status`, `createdAt` and `updatedAt`.

- The only age-related field is `ageGroup`: `child | adult | elderly`. Numeric `age` must never be collected, imported or stored.
- `relationshipToGuests` entries use `guestId` and `relationship`.
- Optional fields include accessibility, preferred companion IDs, must-not-sit-with IDs, guardian ID, VIP flag and notes.
- The optimizer receives the reduced `OptimizerGuest` projection; do not invent a second guest representation.

## Venue and geometry

A Venue requires `id`, `eventId`, `name`, `venueType`, `dimensions`, `geometryVersion`, `objects`, `tables`, `createdAt` and `updatedAt`.

- `Venue.objects` contains non-table venue objects: stage, mandap, dance floor, entrance, exit, walkway, pillar, buffet, service area, no-placement zone and decoration.
- Tables are a separate `Venue.tables` array of `SeatingTable` objects.
- Venue objects and tables use `position`, `dimensions` and `rotationDegrees`.
- A Chair contains its own ID, position, optional rotation and lock state. Parent table membership is represented by nesting under `SeatingTable.chairs`; guest assignment is represented separately by `SeatingAssignment`.

### Frozen coordinate convention

- Unit: metres.
- Origin: top-left of the venue plan.
- +X: right.
- +Y: down.
- `rotationDegrees`: clockwise from +X.
- Three.js floor-plane mapping: canonical `(x, y)` becomes world `(x, 0, y)`; canonical clockwise `rotationDegrees` becomes a rotation of `-rotationDegrees` about world +Y. See the 2026-12-18 change record in `DECISIONS.md`.
- Renderer pixels, zoom, camera and selection state are never persisted as domain geometry.

## Constraints and assignments

`SeatingConstraint` requires `subjectType` (`guest | family_group | relationship_group`) as well as type, subject IDs, priority, source, approval status, description and timestamps. Only active, validated constraints are sent to the optimizer. AI-originated constraints begin as `pending_approval`.

`SeatingAssignment` requires guest ID, table ID, lock state and source; chair ID is optional. Assignment is the only guest-to-table/optional-chair link.

## Optimizer contract

`OptimizationRequest` requires `schemaVersion: "1.0"`, run/event/venue identifiers, geometry and snapshot versions, `guests`, full `venue`, `constraints`, `existingAssignments` and mode. Lock state is carried by each existing assignment; there is no `lockedAssignmentIds` property in the committed schema.

`OptimizationResult` returns status, assignments, violations, explanations, changed guest IDs and generated timestamp, with optional metrics/error fields. Python is deterministic and proposal-only: it does not write to DynamoDB, mutate canonical application state or publish.

`OptimizationExecutionInput` is a compact workflow envelope containing run/event IDs and an S3 snapshot reference (`bucket`, `key`, optional `versionId`, `sha256`). Large input snapshots are loaded by workflow tasks rather than copied through every Step Functions state.

## Plan revisions

`PlanRevision` is metadata, not an embedded assignment array. It requires ID, event ID, revision number, status, venue geometry version, `createdByCognitoSub` and creation time. Optional publication metadata includes `publishedAt`, `basedOnRevisionId`, `assignmentCount` and `assignmentsS3Key`.

Published revisions are immutable. A new publication supersedes the prior active revision without deleting it; rollback creates a new revision based on an earlier snapshot.

## Persistence boundary

Node owns canonical application reads and writes. The optimizer receives a bounded input snapshot and returns a proposal. Node-owned workflow logic validates and persists the proposal. The optimizer has no DynamoDB write credentials.
