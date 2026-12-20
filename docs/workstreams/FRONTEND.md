# Workstream — Laksh: Frontend, UX, 2D and 3D

**Ownership:** `apps/web/**`, including browser service clients and feature stores. Shared API/schema changes are coordinated with Mann and `packages/contracts/`.

## Current implementation

- React app shell, dashboard and navigation.
- React Konva 2D venue editor and React Three Fiber 3D walkthrough use the same canonical venue model; 2D edits are reflected in 3D.
- Guest CSV parsing, column mapping, validation and review UI.
- Seating planner, assignment board, manual edit/lock interactions and optimization status UI.
- Constraint editor, presets and AI interpretation preview/approval UI.
- Guest invitation manager and public guest lookup token flow.
- Export generation UI with an AWS presigned-upload, completion, history and download path.
- Coordinator/team page calls live coordinator APIs.

## Current integration truth

The frontend has a local/AWS API target and Cognito sign-in foundation, but several stores intentionally remain mock-backed:
- `apps/web/src/lib/guestService.ts` exports `guestService = mockGuestService`.
- `apps/web/src/lib/venueService.ts` exports `venueService = mockVenueService`.
- Guest, venue, constraint, seating and revision state still uses browser-local stores in important paths.
- `GuestProvider` resolves an AWS event while `VenueProvider` still loads `DEMO_EVENT_ID`; central event identity must be corrected before enabling live persistence.
- AWS `PublishPage` currently renders `GuestInvitationManager` in place of the normal review/publish page; combine the persistent review/publish flow and invitation controls.
- The optimizer client can call AWS optimization endpoints, but the inputs originate from browser-side data and the returned proposal is not yet applied to a persistent seating draft.
- `GuestLookup` already posts invitation tokens to the public AWS endpoint; validate it with a token issued for a real published AWS revision.
- `ExportsPage` already has the AWS persisted-source and private S3 flow; verify it after the AWS revision lifecycle is connected.

## Final-sprint ownership

Laksh owns the frontend integration work described in [Final Sprint — Integration, Acceptance and Release](../FINAL_SPRINT_PLAN.md), particularly:

1. Wire guest CRUD and the browser-to-S3 CSV upload/import-status flow; refresh the persisted guest list. Respect append/import semantics and soft cancellation in AWS mode.
2. Replace mock venue load/save with the event-scoped GET/PUT API and preserve 2D/3D synchronization and geometry-version handling.
3. Load, create and update constraints through the AWS APIs. Persist user-approved AI candidates; never activate an unapproved model suggestion.
4. Connect optimizer results to persistent AWS seating drafts; connect manual assignments/locks, validation, review, publication, revision history and rollback.
5. Refactor the AWS guest-experience page so review/publish and invitation management are both accessible.
6. Verify guest QR lookup, exports and team UI against the same persisted event.
7. Keep loading, empty, stale, permission-denied and failure states honest; local mode must remain clearly local.

## Acceptance / handoff

- Guest and venue state survives refresh and is read from the same AWS event.
- CSV import displays row-level results; manual create/update/cancel persists.
- 2D and 3D show the same saved geometry after reload.
- Approved constraints are persisted and are the only AI-derived constraints sent as active.
- Generated assignments become a persistent draft; manual edits and locks survive refresh.
- Owner can validate and publish a revision; published history remains immutable.
- An issued guest token resolves a permitted published seat.
- At least one PDF and one CSV are downloaded from the persisted revision.
- Handoff records changed paths, tests, screenshots/recording, API gaps and any known limitation.

## Frontend quality rules

- Use `packages/contracts/schemas/` and fixtures; do not invent request fields.
- Keep API calls behind typed service boundaries.
- Never treat localStorage as AWS persistence.
- Do not expose private guest fields in public lookup or exports.
- Do not add secondary features while the core import-to-publish flow is incomplete.
