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

- **App shell** (`src/components/AppShell.tsx`): sidebar navigation for Overview, Guests, Venue, Seating planner, Guest experience and Exports. Every section now has a working screen.
- **Dashboard** (`src/features/dashboard/`): workflow journey, venue/table/seat totals from the live venue model, local service status.
- **Venue workspace** (`src/features/venue/`): one venue store (`venueStore.tsx`) feeds both renderers.
  - 2D plan (`VenueEditor2D.tsx`, React Konva): select, drag, resize/rotate handles, add tables and all 11 venue element types, delete, lock tables, zoom/pan/fit, metre grid and rulers.
  - 3D walkthrough (`VenueScene3D.tsx`, React Three Fiber): overview orbit camera and first-person walk mode (WASD/arrows, optional mouse look), click to select. Lazy-loaded.
  - Properties panel: exact position, size, rotation, capacity, shape and lock; venue name, setting and size.
  - Side-by-side view shows 2D edits appearing live in 3D.
- **Data**: `src/domain/venue.ts` mirrors the contract schemas (replace with `@shaadise/contracts` exports when they exist). `src/mocks/demoVenue.ts` has a 60 × 42 m synthetic banquet hall (59 tables, 596 seats; every table and chair is clear of the aisle, pillars, entrance, exits and staff zone, so all seats are usable by the optimizer) and loads `packages/contracts/fixtures/venue.valid.json` unchanged as a template.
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

Guest and venue persistence remain browser-local mocks. The request sends `mode: mixed` to satisfy the frozen request schema; the current optimizer algorithm does not branch on that field. Before rerunning after table geometry changes, the client removes chair IDs that no longer exist while retaining guest/table assignment fields and applicable locks.

### Deployed AWS API and Cognito sign-in

The Overview page has an **API connection** card with a Local / AWS switch (`src/lib/apiTarget.tsx`).

- **Local** (default): as above, through the Vite `/api` proxy. No sign-in.
- **AWS**: optimizer runs go to the deployed API Gateway HTTP API (`https://famg9qopkl.execute-api.ap-south-1.amazonaws.com`) with `Authorization: Bearer <Cognito ID token>`. Before the first run the app creates an event the signed-in owner owns (`PUT /events/{id}`), remembered per user and venue in this browser, then `POST`s the optimization and polls the status URL.
- **Sign-in** (`src/lib/cognitoSrp.ts`): Cognito `USER_SRP_AUTH` written with BigInt and WebCrypto, so no new npm dependency. The password stays in the browser; only the SRP proof is sent. Handles the first-login `NEW_PASSWORD_REQUIRED` step and refreshes tokens. Tokens are kept in `sessionStorage` (cleared when the tab closes). Owner accounts are admin-created (no self sign-up).
- **Setup**: copy `apps/web/.env.example` to `apps/web/.env.local` and set `VITE_COGNITO_CLIENT_ID` (public app client, no secret: `terraform output cognito_user_pool_client_id`). Without it, AWS mode explains what is missing and refuses to run.

Verification so far: the SRP proof matches `pycognito` byte for byte on fixed test inputs; from the browser the deployed `/health` returns 200, a protected route returns 401 without a token, and CORS allows `http://localhost:5173`. **A real signed-in run from the web app has not been done yet** (needs the client ID and an owner test user).

## Seating rules, manual edits, publishing and exports (C3/C4)

- **Seating rules** (`src/features/constraints/ConstraintsPanel.tsx`, `src/domain/constraint.ts`): quick presets plus an editor for all nine schema constraint types (guests or family groups, Must / Prefer / Nice to have, target venue object, distance, grouping mode). Rules are sent to the optimizer; violations show which rule they belong to. Stored in browser `localStorage` (mock).
- **AI rule assistant** (`src/features/constraints/AiRuleAssistant.tsx`, `aiInterpret.ts`): *Interpret → Preview → Confirm*. The user describes a wish in plain words and the app calls `POST /events/{eventId}/ai/interpret-constraint` (frozen route). Proposals appear as pending cards with the AI's reading, confidence and any ambiguity. The user approves, edits or rejects each; only approved rules become `active` (`source: "ai"`). Ambiguous or invalid proposals cannot be approved until edited or clarified, and follow-up answers send the earlier conversation. Every proposal is re-checked in the browser (type, priority, real guest/family/venue IDs, parameters) because model output is untrusted. Rules waiting for approval are never sent to the optimizer. The API route is implemented by Mann with Groq (see `apps/api/README.md`); it needs `GROQ_API_KEY` on the API, and without it the screen shows the API's "not configured" error rather than canned answers. The route accepts at most 150 guests of context, so for larger weddings the client sends the guests the words point to (named people and families, then elderly/children/VIP when mentioned, then one guest per remaining family) and says on screen how many were sent. Checked against the local route: 450 guests were rejected (413) before this; now 150 are sent and pass validation.
  - *Payloads (adopted by the API route):* request `{ instruction, conversation: [{ role: "user" | "assistant", text }], context: { guests: [{ id, fullName, familyGroupId, ageGroup, isVip? }], venueObjects: [{ id, type, label? }] } }`. `context` exists only because guests are still browser-local; it never includes diet, accessibility, notes or gender. Response `{ candidates: [{ constraint, interpretation, ambiguities: string[], referencedEntities: [{ kind, id, mention? }], confidence? }], clarification? }`, where each candidate follows decision M19 (`constraint` is a `SeatingConstraint` with `source: "ai"`, `status: "pending_approval"`).
- **Manual edits** (`src/features/seating/AssignmentBoard.tsx`): drag a guest onto a table to move, onto another guest to swap; or use the action bar (move, swap, lock or unlock a guest, family or table, unseat). Locked seats survive *Re-optimise*; hand-placed seats are marked until the optimizer re-checks them. Locked and moved guests are also marked in the 3D labels.
- **Add / edit guests** (`src/features/guests/GuestForm.tsx`): validated form with the same rules as the CSV import.
- **Review → publish** (`src/features/publish/`): checks (fresh proposal, capacity, no unmet *must* rules, no seats for cancelled guests, manual moves re-checked), submit for review, publish, send back to draft, revision history with roll back (creates a new published revision). Published revisions are immutable snapshots. Mock: stored in this browser, not the API.
- **Guest lookup and QR invitations** (`#/find`, `GuestLookup.tsx`, `GuestInvitationManager.tsx`): in AWS mode, the owner issues individual, expiring, revocable invitation links from the published revision. Each link has a 256-bit random token; the API stores only its SHA-256 hash and the UI renders the QR locally. Reissue rotates the token; revocation disables the old link immediately. The QR URL carries the token in the SPA hash (`/#/find?token=…`), the guest page removes it from browser history and posts it to the public API, without a guest account. The API resolves only the current published assignment and returns a sanitized venue map; the browser draws an approximate A* route around the room geometry. Companion names are hidden unless the owner enables them. Dietary preferences, accessibility details, private notes and internal guest/table/chair IDs are never returned. Local mode retains the browser-only name/code lookup as an explicitly labelled preview.
- **Exports** (`src/features/exports/ExportsPage.tsx`): venue seating chart PDF, alphabetical guest list PDF/CSV and table-wise guest list PDF/CSV. Local mode keeps the browser print/CSV preview. AWS mode fetches a consistent persisted revision, creates the PDF/CSV in the browser (including Unicode guest names), uploads bytes directly to the private S3 bucket with a signed checksum-bound PUT, finalizes a DynamoDB export manifest after S3 verifies the native SHA-256 checksum, and lists signed downloads. Each document is stamped Published or DRAFT with its revision. Files expire after 90 days; downloads are short-lived and pinned to the verified S3 object version.


### AWS guest invitation flow (D)

The AWS **Guest experience** section lists invitation status and lets the owner issue, individually reissue, revoke, copy, export or display private QR codes for guests. Link secrets are shown only after issuance and remain in page memory until refresh; the owner should download the links or share the QR immediately. The companion-visibility setting is persisted by the API. The guest landing page consumes `/#/find?token=…`, strips the token from the URL before network access, and resolves the latest published revision via `POST /guest-lookup`. The public response contains the room geometry needed for the A* route, but no database identifiers or private guest fields. The only Cognito-free application route is `POST /guest-lookup`; API Gateway throttles it, and API CORS origins are configured via Terraform's `web_allowed_origins` input.
