# Workstream — Laksh: Frontend, UX, 2D and 3D

**Ownership:** `apps/web/` and this handoff. Coordinate shared schema changes through `packages/contracts/`.

## Responsibilities
- React + TypeScript app shell and main journey.
- React Konva 2D editor: selection/drag/transform, templates, zoom/pan, tables/chairs and seating visualization.
- Three.js + React Three Fiber walkthrough reading same canonical venue model.
- Guest import/mapping/error review and manual guest editing.
- Seating result, assignment, locks, changed-assignment view and constraint conflicts.
- AI interpret/preview/confirm UX; draft/review/publish; guest lookup/directions.
- Responsive layout, empty/loading/error states and visual quality.

## Independent development

Use committed fixtures from `packages/contracts/fixtures/`. Frontend must run without Node API, AWS or optimizer availability. Keep API calls behind typed client boundary. Do not invent field names or persist renderer camera/selection/zoom as venue domain data.

## First proofs
1. App shell starts locally.
2. Venue canvas loads shared fixture and edits canonical geometry.
3. 3D view loads same fixture and reflects edits.
4. Guest/seating UI renders synthetic fixtures.
5. API client switches from mock to live API without domain shape changes.

## Handoff
- PR/commit:
- Screens/flows:
- Schema/fixture versions:
- Tests/build/lint:
- Known gaps:
- Required integrations:
- Demo proof:
