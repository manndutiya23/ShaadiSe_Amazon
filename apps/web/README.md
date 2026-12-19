# Web application

**Owner:** Laksh  
**Path ownership:** `apps/web/**`

## Frozen stack

- React 19.3.1 + TypeScript 7.0.2
- Vite 8.4.4
- React Konva 19.3.2 + Konva 10.14.0
- Three.js 0.187.0 + React Three Fiber 9.8.2 + Drei 10.7.9

## Local commands

From repository root:

- `npm run dev:web` — frontend only at http://127.0.0.1:5173.
- `npm run dev` — frontend + Node API.
- `npm run build` — build JavaScript workspaces.

Vite proxies `/api/*` to the local Hono API on port 3000 and strips the `/api` prefix. The dashboard reads `GET /api/health` and says plainly when the API is not running.

## What exists (C1)

- **App shell** (`src/components/AppShell.tsx`): sidebar navigation for Overview, Guests, Venue, Seating planner, Guest experience and Exports. Sections not built yet show an honest "Coming in C2/C4" panel with no fake controls.
- **Dashboard** (`src/features/dashboard/`): workflow journey, venue/table/seat totals from the live venue model, local service status.
- **Venue workspace** (`src/features/venue/`): one venue store (`venueStore.tsx`) feeds both renderers.
  - 2D plan (`VenueEditor2D.tsx`, React Konva): select, drag, resize/rotate handles, add tables and all 11 venue element types, delete, lock tables, zoom/pan/fit, metre grid and rulers.
  - 3D walkthrough (`VenueScene3D.tsx`, React Three Fiber): overview orbit camera and first-person walk mode (WASD/arrows, optional mouse look), click to select. Lazy-loaded.
  - Properties panel: exact position, size, rotation, capacity, shape and lock; venue name, setting and size.
  - Side-by-side view shows 2D edits appearing live in 3D.
- **Data**: `src/domain/venue.ts` mirrors the contract schemas (replace with `@shaadise/contracts` exports when they exist). `src/mocks/demoVenue.ts` has a 48 × 36 m synthetic banquet hall (39 tables, 396 seats) and loads `packages/contracts/fixtures/venue.valid.json` unchanged as a template.
- **Persistence**: `src/lib/venueService.ts` is the API boundary. Only a mock exists: it saves to browser `localStorage` and bumps `geometryVersion`. The UI labels this as mock storage.

## Guests and figurines (C2, in progress)

- **CSV import** (`src/features/guests/`): drop or choose a `.csv` (2 MB / 2,000 rows), automatic column matching with manual override, per-row validation against the guest schema rules, duplicate warnings (same name + family group; left out by default, never merged), downloadable template, synthetic sample CSV and an error-rows CSV for fix-and-re-upload. A numeric age column is always ignored; only `ageGroup` is stored. The parser is `src/lib/csv.ts` (RFC 4180, no dependency); generated CSVs neutralise spreadsheet formulas.
- **Guest storage**: `src/lib/guestService.ts` is the boundary. Only a localStorage mock exists; the live S3 → ingestion Lambda → DynamoDB path belongs to the API workstream.
- **Proposed `gender` field**: `female | male | unspecified`, optional, used only to style 3D figurines. It is **not** in `guest.schema.json` yet (proposed to Mann); until it is, it lives only in browser mock data and must not be sent to the API.
- **Preview / optimizer seating** (`src/features/seating/previewSeating.ts`): the deterministic first-fit preview remains an explicitly labelled fallback when there is no current proposal or the proposal is stale. A current C3 optimizer result replaces it in the shared venue view.
- **3D figurines** (`src/features/venue/GuestFigurines.tsx`): seated figures on their chairs, one instanced mesh per body part type (a few draw calls for 400+ guests). Sari or kurta style from `gender`, smaller for children, grey hair and a slight stoop for elderly guests. Names show for the selected table, the hovered guest, and in walk mode for up to 24 guests within 5 m. Only names are shown, never diet or accessibility.

## Contract rules

Use committed schemas and fixtures from `packages/contracts/`. Canonical domain geometry is metre-based; do not store Konva pixels, zoom, camera or selection state. Do not invent field names or duplicate domain interfaces.

Geometry assumptions used here (same as the optimizer's `geometry.py`): `position` is the centre of a table or object; chair positions are offsets from the table centre in the table's rotated frame. Chairs are generated deterministically from shape, size and capacity (`src/domain/geometry.ts`), keeping chair IDs by index.

### 3D mapping

Canonical `(x,y)` maps to Three.js world `(x,0,y)`, with rotation about +Y of `-rotationDegrees`, so 2D and 3D show the venue the same way round. The earlier `(x,0,-y)` mapping produced a mirror image (Three.js axes are right-handed), so it was changed on 18 Dec; see the change record in `docs/DECISIONS.md`. All conversions go through `toWorld` / `toWorldRotationY` in `src/domain/geometry.ts`. This is renderer-only: stored data and the optimizer are unaffected.


## Local seating optimizer integration (C3)

The Seating planner submits a schema-shaped guest projection and the current venue model to the local Node API:

- `POST /api/events/{eventId}/optimizations` starts a local optimization run.
- The browser polls the returned status URL through Vite's `/api` proxy.
- Node calls FastAPI `POST /v1/optimize`; the completed proposal is shown in the planner and used by the 3D venue figurines and selected-table guest list.
- When guest or venue data changes, the previous result is marked stale. The 3D view then falls back to the clearly-labelled preview until a fresh run completes.

Guest and venue persistence remain browser-local mocks. The workflow calls the local Python service through Node; it is not the deployed AWS workflow. The request sends `mode: mixed` to satisfy the frozen request schema; the current optimizer algorithm does not branch on that field. The explicit constraints array is currently empty, so custom constraint editing, manual assignment changes and publish/revision workflows are not connected. Before rerunning after table geometry changes, the client removes chair IDs that no longer exist while retaining guest/table assignment fields and applicable locks.
