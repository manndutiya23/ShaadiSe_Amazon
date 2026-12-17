# ShaadiSe — Data Model

**Status:** Domain outline. Canonical schemas freeze at Checkpoint 0.

## Core entities

Event; EventMembership; Guest; Venue; VenueObject; SeatingTable; Chair; SeatingConstraint; SeatingAssignment; OptimizationRequest; OptimizationResult; ConstraintViolation; PlanRevision; ImportJob; ExportJob; OptimizationRun.

## Guest

Required: `fullName`, `age` and/or `ageGroup`, `familyGroupId`, `relationshipToCouple`, `relationshipToGuests`, `dietaryPreference`. Optional: accessibility, preferred companions, must-not-sit-with, guardian relation, VIP flag, organizer notes. These relation dimensions are distinct. Accessibility stays private operational data.

## Venue

A Venue has stable ID, event ID, indoor/outdoor type, dimensions, object collection, geometry version and update time. VenueObject has stable ID, type, canonical position, dimensions, rotation, label and domain properties. Renderer-only camera/zoom/selection state is not domain data.

## Seating

Tables have shape/capacity/position/dimensions/rotation/lock. Chairs have stable ID, parent table, position, optional assigned guest and lock. Decide at C0 whether table data is a single entity or a venue object plus seating extension; never keep competing copies of position/capacity.

## Constraints and assignments

Constraints have type, subject IDs, target object, priority (`must|prefer|low`), source (`manual|ai|preset|system`), approval status, description and parameters. Only active validated constraints go to optimizer. Assignments carry guest/table/optional chair, lock and source.

## Invariants

- Every resource is event-scoped.
- Stable opaque IDs; no array indexes as identity.
- `relationshipToCouple`, `relationshipToGuests` and `familyGroupId` separate.
- Venue geometry uses one canonical coordinate model across 2D, 3D and optimizer.
- One active assignment per guest and one guest per chair.
- Table capacity never exceeded; cancelled guests unassigned.
- Locked assignments preserved during normal optimization.
- Optimizer proposal validated before persistence; no direct write by Python.
- Published revisions immutable; rollback creates a new revision.

## Coordinates (proposed; freeze at C0)

Metres; origin at venue top-left; +X right; +Y down; rotation degrees clockwise from +X. Use same values in Konva, R3F, JSON fixtures and Python. Renderer state is never persisted as venue domain data.

## DynamoDB design

Choose physical table/key/index strategy from access patterns at C0. Candidate groups: events/memberships, guests, venues/geometry versions, constraints, seating/revisions/assignments, optimizer runs, invitations/lookup tokens and import/export jobs. Do not create one table per TypeScript interface automatically.
