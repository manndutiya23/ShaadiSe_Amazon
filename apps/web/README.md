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

## Contract rules

Use committed schemas and fixtures from `packages/contracts/`. Canonical domain geometry is metre-based; do not store Konva pixels, zoom, camera or selection state. Do not invent field names or duplicate domain interfaces.

Geometry assumptions used here (same as the optimizer's `geometry.py`): `position` is the centre of a table or object; chair positions are offsets from the table centre in the table's rotated frame. Chairs are generated deterministically from shape, size and capacity (`src/domain/geometry.ts`), keeping chair IDs by index.

### 3D mapping: proposed change, needs a decision record

`docs/DECISIONS.md` freezes the Three.js mapping as canonical `(x,y)` → world `(x,0,-y)`. Three.js axes are right-handed, so that mapping produces a mirror image of the plan: walking in from the entrance, something on your left in 2D would be on your right in 3D. The web app uses `(x,0,y)` with rotation about +Y of `-rotationDegrees`, which keeps 2D and 3D the same way round. All conversions go through `toWorld` / `toWorldRotationY` in `src/domain/geometry.ts`. This is a renderer-only adapter (the optimizer and stored data are unaffected), but because it changes a frozen line it needs a decision record before merge.
