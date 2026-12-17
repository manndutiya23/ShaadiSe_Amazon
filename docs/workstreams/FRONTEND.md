# Workstream — Laksh: Frontend, UX, 2D and 3D

**Ownership:** `apps/web/**`. Shared schema changes are coordinated through Mann and `packages/contracts/`.

## Frozen stack

React 19.3.1, TypeScript 7.0.2, Vite 8.4.4, React Konva 19.3.2/Konva 10.14.0, Three.js 0.187.0, React Three Fiber 9.8.2 and Drei 10.7.9.

## Responsibilities
- React + TypeScript app shell and main journey.
- React Konva 2D editor: selection/drag/transform, templates, zoom/pan, tables/chairs and seating visualization.
- Three.js + React Three Fiber walkthrough reading the same canonical venue model.
- Guest import/mapping/error review and manual guest editing.
- Seating result, assignment, locks, changed-assignment view and constraint conflicts.
- AI interpret/preview/confirm UX; draft/review/publish; guest lookup/directions.
- Responsive layout, empty/loading/error states and visual quality.

## Active implementation

- Keep all frontend feature files inside `apps/web/**`.
- Use canonical schemas and fixtures from `packages/contracts/`; do not invent fields.
- Frontend runs without Node API, AWS or optimizer availability.
- Keep API calls behind a typed client boundary.
- Canonical geometry is metres, top-left origin, +X right, +Y down, clockwise `rotationDegrees` from +X. Three.js maps `(x,y)` to `(x,0,-y)`.
- Do not persist renderer camera/selection/zoom as venue domain data.

## First proofs
1. App shell starts locally.
2. Venue canvas loads the shared fixture and edits canonical geometry.
3. 3D view loads the same fixture and reflects edits.
4. Guest/seating UI renders synthetic fixtures.
5. API client switches from mock to live API without domain-shape changes.

## Handoff
- PR/commit:
- Screens/flows:
- Schema/fixture versions:
- Tests/build/lint:
- Known gaps:
- Required integrations:
- Demo proof:
