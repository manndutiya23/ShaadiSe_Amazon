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
- Canonical geometry is metres, top-left origin, +X right, +Y down, clockwise `rotationDegrees` from +X. The required Three.js adapter is `(x,y)` → `(x,0,-y)` per `docs/DECISIONS.md`; an implementation using a different mapping is a deviation that needs an approved decision record before merge.
- Do not persist renderer camera/selection/zoom as venue domain data.

## First proofs
1. App shell starts locally.
2. Venue canvas loads the shared fixture and edits canonical geometry.
3. 3D view loads the same fixture and reflects edits.
4. Guest/seating UI renders synthetic fixtures.
5. API client switches from mock to live API without domain-shape changes.

## Handoff
- PR/commit: branch `feat/web-c1-shell-venue` (not yet merged).
- Screens/flows: app shell and dashboard; venue workspace with React Konva 2D editor, R3F 3D overview and walk modes, side-by-side live sync, properties panel, templates (demo hall, shared contract fixture, blank). Guests, seating, guest experience and exports show honest "coming in" panels.
- Schema/fixture versions: venue/venue-object/seating-table/chair schemas as committed 17 Dec; `fixtures/venue.valid.json` loads unchanged.
- Tests/build/lint: `npm run build --workspace @shaadise/web` (tsc + Vite) passes. Manually checked in a browser: 2D drag shows in 3D, panel rotation shows in 3D, 3D click selects, lock blocks editing, mock save survives reload. No automated tests or linter in `apps/web` yet.
- Known gaps: no guest/seating UI yet; no undo/redo; venue persistence is a localStorage mock; types mirror the schemas by hand until `packages/contracts` exports them; this PR currently implements `(x,0,y)` instead of the frozen `(x,0,-y)` mapping. That alternative is not approved; it is a merge blocker until the code follows the frozen mapping or an explicit team decision is recorded in `docs/DECISIONS.md` (see `apps/web/README.md`).
- Required integrations: `GET/PUT /events/{eventId}/venue` from Mann to replace `mockVenueService`; TypeScript types from `packages/contracts`.
- Demo proof: open Venue → Side by side, drag a table in 2D and watch it move in 3D.
