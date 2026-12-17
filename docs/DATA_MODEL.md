# ShaadiSe — Data Model

**Status:** Draft domain model. Draft JSON Schemas are committed under `packages/contracts/schemas/`; review, missing fixture coverage and runtime validation remain pending.

## Core entities

Event; EventMembership; Guest; Venue; VenueObject; SeatingTable; Chair; SeatingConstraint; SeatingAssignment; OptimizationRequest; OptimizationResult; ConstraintViolation; PlanRevision; ImportJob; ExportJob; OptimizationRun.

## Guest

Required: `fullName`, `ageGroup`, `familyGroupId`, `relationshipToCouple`, `relationshipToGuests`, `dietaryPreference`. The only age-related input is `ageGroup`, with values `child`, `adult` or `elderly`. Do not ask for, import or store a numeric age.

Optional: accessibility, preferred companions, must-not-sit-with, guardian relation, VIP flag and organizer notes. These relationship dimensions are distinct. Accessibility stays private operational data.

## Venue

A Venue has stable ID, event ID, indoor/outdoor type, dimensions, object collection, geometry version and update time. VenueObject has stable ID, type, canonical position, dimensions, rotation, label and domain properties. Renderer-only camera/zoom/selection state is not domain data.

## Seating

Tables have shape/capacity/position/dimensions/rotation/lock. Chairs have stable ID, parent table, position, optional assigned guest and lock. Decide the physical table/key strategy during implementation; never keep competing copies of position/capacity.

## Constraints and assignments

Constraints have type, subject IDs, target object, priority (`must|prefer|low`), source (`manual|ai|preset|system`), approval status, description and parameters. Only active validated constraints go to optimizer. Assignments carry guest/table/optional chair, lock and source.

## Invariants

- Every resource is event-scoped.
- Stable opaque IDs; no array indexes as identity.
- `ageGroup` is the only age-related guest field.
- `relationshipToCouple`, `relationshipToGuests` and `familyGroupId` remain separate.
- Venue geometry uses one canonical coordinate model across 2D, 3D and optimizer.
- One active assignment per guest and one guest per chair.
- Table capacity is never exceeded; cancelled guests are unassigned.
- Locked assignments are preserved during normal optimization.
- Optimizer proposal is validated before persistence; Python has no direct write access.
- Published revisions are immutable; rollback creates a new revision.

## Coordinates (pending)

The current proposal is metres; origin at venue top-left; +X right; +Y down; rotation degrees clockwise from +X. Confirm and use one convention in Konva, R3F, JSON fixtures and Python. Renderer state is never persisted as venue domain data.

## DynamoDB design (pending)

Choose physical table/key/index strategy from access patterns during implementation. Candidate groups: events/memberships, guests, venues/geometry versions, constraints, seating/revisions/assignments, optimizer runs, invitations/lookup tokens and import/export jobs. Do not create one table per TypeScript interface automatically.
