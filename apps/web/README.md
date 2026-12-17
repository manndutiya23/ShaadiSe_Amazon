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

Vite proxies `/api/*` to the local Hono API on port 3000 and strips the `/api` prefix. The initial shell reads `GET /api/health`; no product workflow is implemented yet.

## Contract rules

Use committed schemas and fixtures from `packages/contracts/`. Canonical domain geometry is metre-based; do not store Konva pixels, zoom, camera or selection state. The Three.js floor adapter maps canonical `(x,y)` to world `(x,0,-y)`. Do not invent field names or duplicate domain interfaces.
