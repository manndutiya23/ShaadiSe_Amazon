# ShaadiSe — Project Brief

> Canonical product and execution source of truth. Update the decisions log when an agreed product or architecture decision changes.

## Product identity
- **Name:** ShaadiSe
- **Descriptive title:** ShaadiSe — intelligent wedding seating
- **Event:** Amazon Winter Hacks 2026
- **Team:** Mann, Laksh, Gandharva
- **Hackathon window:** 17–20 December 2026 (72 hours)
- **Status:** Product direction and primary architecture agreed; implementation contract freezes at Checkpoint 0.

## Product ambition

Build an experience that feels like a coherent, polished wedding-seating product—not a production-scale wedding SaaS platform. Make the central product promise real and demonstrable. Do not spend scarce hackathon time on edge cases that do not materially improve user value, judging evidence or reliability of the core demo.

## Executive summary

ShaadiSe helps a couple or wedding coordinator turn a guest list and a real venue layout into a practical, socially aware seating plan. It combines guest relationships, family groups, dietary needs, accessibility requirements, table capacities, physical venue geometry and user preferences to propose an arrangement that can be reviewed, edited, published and shared with guests.

It focuses on one high-friction job: organizing approximately 400–500 guests into a venue layout while respecting relationships and spatial constraints, and making late changes manageable.

**Core loop:** Import guests → create or choose a venue → define seating preferences → generate a spatially aware plan → review and edit → publish → guests find their seats.

## Problem and target users

For hundreds of wedding guests, seating is not simply filling tables to capacity. Organizers must consider family groups, couples, children and guardians, age, relationship to the couple, dietary requirements, accessibility, VIP placement, table capacities and physical venue layout. Spreadsheet-based plans are difficult to reason about and expensive to revise.

**Owner/couple:** manages guests, venue, constraints, seating, publication, revisions and coordinator access.

**Coordinator:** views operational guest information, edits venue/seating and runs optimization; cannot edit guest records, publish, manage access or roll back.

**Guest:** uses a QR code or shareable link to find their own table/seat and simple venue directions without an account or app installation.

## Product scope and delivery commitments

The tiers are planned commitments in sequence, not optional wishlist items. Tier 1 establishes the foundation; Tier 2 delivers the differentiating experience; Tier 3 adds competitive polish. Build in order and record explicit trade-offs if time/integration risk threatens a commitment. Never silently drop a tier.

### Tier 1 — Core product

1. Single-event workspace for one ceremony or reception.
2. Guest management: CSV template/upload, mapping, validation, duplicate detection, row-level feedback, correction/re-upload and manual entry. Target 400–500 realistic synthetic guests.
3. Venue creation: 3–5 editable indoor/outdoor templates plus blank canvas; tables, stage/mandap, dance floor, entrances/exits, walkways, pillars, buffet and service areas.
4. Seating optimizer: capacities, family/couple/relationship/age/dietary/accessibility/proximity/separation constraints, spatial awareness, family splitting, hard/soft preferences and explanations.
5. Manual control: move/swap guests and groups, explicit locks, targeted re-optimization and minimal unrelated reshuffling.
6. 2D venue editor using React Konva; table-level default UX with individual chair model support.
7. Draft → Review → Published → Revision lifecycle, immutable published snapshots and rollback as a new revision.
8. Guest QR/shareable lookup using invitation-specific access code/token; guests see their own assignment and optional table companions only.
9. Exports: visual venue seating chart PDF; alphabetical guest assignment PDF/CSV; table-wise guest list PDF/CSV. Exports identify draft vs published source.

### Tier 2 — Differentiating experience

1. AI-assisted natural-language seating instructions via **Interpret → Preview → Confirm → Optimize**. Amazon Bedrock proposes structured constraints; user approves; deterministic optimizer assigns seats. LLM never assigns or publishes.
2. Immersive first-/third-person 3D walkthrough using Three.js + React Three Fiber. Selected realistic visual elements; same canonical geometry as 2D and optimizer.
3. Simplified guest directions derived from venue layout; do not claim precise indoor navigation unless actually implemented.
4. Invitation-based Cognito coordinator access with restricted permissions.

### Tier 3 — Competitive edge

Prioritize high-visibility, high-confidence capabilities after Tier 1 and Tier 2 integration:
- Strong explanations of satisfied/compromised preferences and family splits.
- Before/after comparison and changed-assignment highlighting.
- More polished 3D realism.
- Clear conflict visualization and practical alternatives.
- High-impact quality improvements to the core promise.

Tier 3 is not permission for uncontrolled scope growth. Apply ROI and feature-freeze rules.

### Explicitly out of scope

Full wedding suite/vendor marketplace/RSVP/budget/catering; full CAD or architectural tooling; unlimited 3D modelling or advanced lighting simulator; hundreds of templates; native mobile apps or mandatory guest accounts; production-scale tenant/billing administration; perfect optimization of every subjective preference; silent relaxation of hard constraints/locks/published plans; unrelated chatbot; certified fire-code or architectural compliance claims.

## Guest data requirements

Required: `fullName`, `age` and/or `ageGroup`, `familyGroupId`, `relationshipToCouple`, `relationshipToGuests`, `dietaryPreference` (vegetarian, non_vegetarian, Jain, vegan).

Optional: accessibility/mobility needs, preferred companions, must-not-sit-with relationships, guardian association, VIP/special placement and organizer notes. Dietary preference, family group and relationship dimensions are distinct. Accessibility details are operationally sensitive and never guest-visible.

CSV path: Owner requests short-lived S3 presigned upload → browser uploads → S3 event starts ingestion Lambda → validation/normalization/duplicate/reference checks → results stored → UI shows row-level success/errors/warnings → owner corrects and re-uploads. Do not silently discard invalid rows or merge people. Local development may call the same parser directly; deployed demo should show the real S3/Lambda path if claimed.

Demo data must be synthetic, reproducible and clearly labelled. Never commit actual guest personal information.

## Seating and optimization principles

**Hard constraints:** unique guest assignment; unique chair assignment; table capacity; cancelled guest excluded; locked assignments preserved; represented no-placement/accessibility zones respected; published plans immutable unless a new revision is approved. Infeasible hard constraints return structured conflicts and alternatives—never silently downgrade.

**Soft preferences:** family together; couples and parent/child/guardian together; related families nearby; elderly near accessible entrance; VIP near stage; children away from busy dance-floor areas; dietary grouping/separation; minimize disruption to existing assignments. Priorities: `must`, `prefer`, `low`; `must` is hard after confirmation.

Large families can split into sensible subgroups, preserving couples/guardians/children and preferring nearby tables; explain the split. Manual edits do not automatically lock. Re-optimization respects explicit locks and minimizes unnecessary changes.

Spatial optimizer consumes canonical venue coordinates. It assigns guests to existing tables; it does not rearrange venue geometry. Venue edits preserve current seating, detect affected constraints, explain impact and offer re-optimization; apply only after approval.

## Venue and visual model

Proposed coordinate convention: metres; origin top-left; positive X right, positive Y down. Confirm in Checkpoint 0. Venue geometry must be independent of Konva and Three.js. Both renderers and optimizer consume one canonical model. Renderer-only state (camera, zoom, selection, visual effects) is not domain data.

Tables support round, rectangular, long and custom shapes. Capacity must agree with chair count when chair-level seating is active. Objects include stage/mandap, dance floor, entrance/exit, walkways/no-placement zones, pillars, buffet/service areas and optional decorative/furniture elements.

## AI constraint interpretation

Node sends the user instruction and relevant context to Bedrock. The model returns candidate constraints and referenced guest/group/location IDs plus ambiguity notes. Node validates schema and entity references. UI previews; user edits/rejects/approves. Only approved constraints are activated. Node starts optimization separately. AI output is untrusted input and never directly changes assignments, persists as active without approval or publishes.

## Publication and guest experience

Draft freely editable; Review validates capacity, unassigned guests, duplicate assignments, encoded constraint conflicts/accessibility/spatial issues; Published is immutable active guest-facing version; subsequent changes create a new draft/revision and require owner approval. Rollback creates a new revision based on a prior snapshot.

Guest QR/share link requires invitation-specific code/token; no guest accounts. Public lookup returns minimal permitted assignment data only. Name-only lookup is insufficient. Add rate limiting and generic failure messages. Guests never see full guest lists, dietary/accessibility data, relationships or private notes.

## Authentication and roles

Cognito User Pools authenticates owners/coordinators. Node verifies JWT signature, issuer, audience/client, expiry and token use; then checks event membership and role for every protected operation/resource. Store event membership in application data; do not rely solely on Cognito group names.

Coordinator invitation: owner enters email → Node verifies owner and creates invitation → Cognito provisioning/invite → coordinator completes setup → Node associates Cognito `sub` with event and `coordinator` role → owner can revoke centrally. No public coordinator registration.

- **Owner:** full access, including guest CRUD, publish, access management and rollback.
- **Coordinator:** view guest list and relevant accessibility needs; edit venue and assignments; generate/re-optimize; cannot edit guest records, publish, manage access or rollback.
- **Guest:** own published assignment and optional permitted table companions only.

Backend authorization—not hidden frontend buttons—is the security boundary.

## Technology and AWS decisions

| Layer | Selection | Owner / status |
|---|---|---|
| Web | React + TypeScript | Laksh |
| 2D | React Konva | Laksh — locked |
| 3D | Three.js + React Three Fiber | Laksh — selected direction |
| Application API | Node.js + TypeScript | Mann |
| Optimizer | Python + FastAPI | Gandharva |
| Repository | Monorepo | All — locked |
| Identity | Cognito User Pools | Mann — locked |
| Database | DynamoDB | Mann — selected |
| Object store | S3 | Mann — selected |
| Event compute | Lambda | Mann — required |
| Orchestration | Step Functions | Mann — locked for optimization |
| AI | Bedrock | Mann integrates with Gandharva |
| Logs | CloudWatch | Mann |
| Frontend hosting | Amplify Hosting | Proposed; verify |
| Node/Python hosting | App Runner | Proposed; verify; choose compatible AWS container hosting alternative if needed |

Node is the application backend and application-data owner. Python optimizer does not write directly to DynamoDB. Step Functions orchestrates optimization; Lambda performs discrete workflow tasks and an adapter invokes Python. Workflow validates inputs → invokes optimizer → validates output → persists draft proposal → returns status. Human approval/publication is separate. Use asynchronous status polling, bounded retries/timeouts and idempotency.

Amplify/App Runner are proposed deployment choices. Verify account/region availability, quotas, model access, networking, request/timeout behavior and budget at Checkpoint 0. API Gateway is not required unless a concrete need emerges; don't duplicate the API layer.

## Canonical contracts

`packages/contracts` is canonical. Use TypeScript types and JSON Schema (or schema-first equivalent agreed at C0), with shared fixtures. IDs opaque UUID/ULID; timestamps ISO 8601 UTC; schemas versioned where compatibility matters. Python validates optimizer input/output against JSON Schema. Frontend mocks, Node tests and optimizer tests use the same fixtures.

Core entities: Event, EventMembership, Guest, Venue, VenueObject, SeatingTable, Chair, SeatingConstraint, SeatingAssignment, OptimizationRequest, OptimizationResult, ConstraintViolation and PlanRevision.

Key invariants: all event resources are scoped; venue has geometry version; optimization includes guest/venue/constraint snapshots; only active validated constraints are sent; optimizer result is a proposal; assignment uniqueness/capacity/lock preservation validated before persistence; published revisions immutable; rollback creates a new revision.

## API surface proposal

Exact paths and schemas freeze at Checkpoint 0. Initial endpoints include:
- `GET /health`
- `POST /events/{eventId}/coordinator-invitations`; `GET /events/{eventId}/members`; `DELETE /events/{eventId}/members/{membershipId}`
- Guest list and owner-only guest CRUD/status routes
- Import creation/status routes
- Venue GET/PUT and constraint GET/POST/PATCH
- `POST /events/{eventId}/ai/interpret-constraint`
- Optimization start/status, draft, assignment edit, validate, owner-only publish and rollback
- Public rate-limited `POST /guest-lookup`
- Export creation and authorized download URL routes

Every route enforces role/resource boundaries.

## Monorepo and Git workflow

Planned layout: `apps/web/`, `apps/api/`, `services/optimizer/`, `packages/contracts/{schemas,fixtures,src}/`, `infrastructure/`, `data/demo/`, `docs/`, `.github/`.

Workspace tooling/package manager is a C0 decision; choose what the team can operate immediately.

Ownership: Mann primarily `apps/api/`, `infrastructure/`, shared contract coordination; Laksh `apps/web/`; Gandharva `services/optimizer/`; shared contracts require relevant owners; docs follow workstream ownership.

Use short-lived feature branches; no direct pushes to `main` once parallel work begins; PRs for significant/cross-workstream changes. PRs state contract impact, tests, integration notes and known limitations. Small isolated changes need not create process overhead. Never commit `.env`, AWS credentials, real guest data, presigned URLs or build outputs. Synthetic fixtures are version-controlled and labelled.

## Workstream responsibilities

### Mann — platform, AWS/backend and integration
Own Node API, business logic, Cognito, DynamoDB, S3, Lambda, Step Functions, Bedrock integration, deployment, CloudWatch, authorization, optimizer workflow integration and release coordination. Proof: health endpoint, JWT/role tests, event-scoped persistence, S3 presigned upload, workflow started from Node and status returned, API contract tests.

### Laksh — frontend, UX, 2D and 3D
Own product journey, React app, React Konva editor, React Three Fiber walkthrough, canonical geometry synchronization, import review UI, seating review/manual editing/publish, guest lookup/directions, AI preview UX, responsive/error states and visual quality. Proof: app shell against fixtures, editable 2D venue, 3D same fixture, guest list/import review and seating plan with locks/changed assignments.

### Gandharva — optimizer and AI constraint intelligence
Own FastAPI service, deterministic constraint/spatial optimizer, family splitting, capacity/locks/targeted optimization, structured conflict/explanation response, performance fixture for 400–500 guests, shared optimizer request/result schema and Bedrock interpretation collaboration. Proof: health and optimize endpoints; deterministic fixtures; capacity/uniqueness/family/lock/spatial tests; structured infeasibility/compromise results.

Mann coordinates integration but is not default person to finish others' work. Each owner commits reproducible artifacts, tests and limitations. Communicate blockers early.

## Integration checkpoints

### C0 — Contract and environment freeze
Freeze repo/package manager/branching, schemas, coordinate units/origin/rotation, IDs, timestamps, error format, optimizer request/results, fixtures/mock mode, AWS account/region/quotas/Bedrock access/deployment feasibility, minimal health deployment and demo dataset. **Exit:** each workstream can start from committed contracts and fixtures; at least one AWS path deployed and verified.

### C1 — Independent skeletons
Mann: Node API skeleton, health/auth path and AWS environment. Laksh: app shell, 2D venue from fixture, 3D reads same fixture. Gandharva: FastAPI skeleton, schema validation and deterministic fixture response. **Exit:** all components run independently.

### C2 — Independently testable components
Mann: event persistence, S3 upload, role checks, contract tests. Laksh: import review, venue editing, seating view, locks and responsive states. Gandharva: capacity, family/couple, dietary, lock and spatial constraints with tests. **Exit:** reproducible artifact per owner.

### C3 — First local end-to-end slice
Import synthetic guests; persist guests and venue; start optimization from Node; receive Python proposal; render proposal; review; validate uniqueness/capacity. **Exit:** local guest + venue → optimization → visible proposal.

### C4 — AWS-backed end-to-end slice
Cognito owner access; S3 CSV upload → Lambda ingestion → DynamoDB; Node starts Step Functions; workflow invokes Python, validates and persists proposal; frontend shows status/result; CloudWatch logs confirm stages. **Exit:** repeatable deployed workflow from clean browser with no manual DB edits.

### C5 — Differentiators
Bedrock interpretation preview and approval; approved constraint affects optimization; 2D/3D sync; coordinator role restrictions; published guest lookup; exports. **Exit:** Tier 2 demonstrable, behavior truthful.

### C6 — Release candidate/demo freeze
Stop new features; release blockers and high-ROI polish only. Clean-browser demo; repeatable synthetic dataset; exercise likely failures; verify AWS claims/logs; backup recording and honest fallback. **Exit:** stable release and all three owners sign off.

## Demo story

Use a synthetic wedding with 400–500 guests and a distinctive venue. Show owner Cognito sign-in → S3/Lambda/DynamoDB CSV import → editable 2D and synced 3D venue → seating presets + natural-language constraint preview → Bedrock interpretation approved → Step Functions + Python optimizer → explainable seating and changed assignments → manual lock/re-optimize → publish → guest QR/code lookup and directions.

Do not tour every screen if rushed. Prioritize full import-to-published-plan, 3D, AI preview and actual AWS-backed optimization. Target video structure: 0:00–0:20 problem; 0:20–0:40 product; 0:40–2:10 real workflow; 2:10–2:40 AWS in context; 2:40–2:55 outcome. Verify event submission instructions before recording.

## Acceptance criteria

- Owner auth/event scoping and coordinator role restrictions work server-side.
- Synthetic 400–500 guest CSV imports with row-level feedback.
- Templates/blank venue editable; 2D and 3D match canonical geometry.
- Optimizer respects capacity, uniqueness, locks and encoded hard constraints; spatial constraints influence output.
- Family splitting preserves couple/guardian relationships in representative fixtures.
- Optimizer explains conflicts/compromises and never publishes.
- AI interpretation preview/approval precedes activation.
- Manual edits/targeted optimization avoid silent unrelated reshuffling.
- Draft/review/publish/revision and rollback preserve history.
- Guest lookup returns only permitted data and requires invitation secret/token.
- PDF/CSV exports reflect correct draft/published version.
- AWS service claims are integrated and verified; no fabricated evidence.
- Repeatable demo works without manual database edits; no secrets/real guest data; clean clone/setup documented.

## Risks

| Risk | Mitigation |
|---|---|
| Scope balloons | Protect single-event workflow and tier sequence |
| 2D/3D drift | One canonical geometry model and shared fixtures |
| Schema divergence | Freeze schema/fixtures before parallel work |
| Invalid optimizer output | Workflow validation before persistence |
| AI invents references | Validate IDs; preview/confirm; clarify ambiguity |
| Soft conflicts | Explain compromise; preserve hard constraints |
| Family split separates critical relations | Explicit edges and tests |
| Venue change breaks plan | Preserve assignments; approval-based re-optimization |
| AWS setup consumes time | Deploy thin path early; verify account/quotas |
| Workflow invocation fails | Early adapter spike, bounded payload/timeouts |
| Hosting/model unavailable | Verify and record fallback at C0 |
| Guest lookup leaks data | Invitation token, rate limiting, minimal payload |
| Role over-permission | Backend authorization tests and revocation |
| Last-minute changes destabilize plan | Immutable published revisions and owner approval |
| Demo dependencies fail | Reproducible seed and labelled fallback |
| 3D consumes all UX time | Functional walkthrough first; realism after sync |
| Secrets/real data committed | `.gitignore`, env examples, synthetic data |

## Feature prioritization and freeze

Judge improvements by user impact, judging leverage, demo visibility, differentiation and confidence relative to implementation/integration/testing hours. Fix broken core flow and major confusion first; then visible outcome, Tier 2, high-confidence Tier 3, AWS integration/observability and secondary polish. Freeze new features when reliability, deployment, QA or demo capture is at risk. Never sacrifice stable end-to-end workflow for unintegrated features.

## Decisions log

### Locked / agreed
- ShaadiSe name; one event; full-product experience, not production-scale completeness; 400–500 synthetic guests.
- Indoor/outdoor templates and blank canvas; CSV plus manual guest management; distinct relationship and dietary dimensions.
- Family splitting, configurable hard/soft constraints, manual edits/locks and targeted re-optimization.
- Spatial optimizer; separate venue placement from guest assignment; venue edits preserve seating and require approval to re-optimize.
- React Konva; immersive 3D with Three.js + React Three Fiber direction; one canonical venue model.
- Bedrock interpret → preview → confirm; deterministic optimizer assigns.
- Guest lookup via QR/link without guest account; own assignment by default.
- Draft/review/publish/revision, immutable publications and rollback as new revision.
- Owner/coordinator/guest roles; invitation-only coordinator Cognito.
- Three export types/formats and last-minute changes as in Tier 1.
- Tier 1/2/3 sequential commitments.
- Mann platform/AWS/backend; Laksh frontend/UX/2D/3D; Gandharva Python optimizer/AI.
- React/TS frontend; Node/TS backend; Python/FastAPI optimizer; monorepo.
- Cognito, DynamoDB, S3, Lambda and Step Functions core; Step Functions orchestrates optimization; Node owns app data, Python has no direct DB writes.

### Pending at C0
Package manager/workspace tooling; JSON Schema tooling; DynamoDB design; AWS region/quotas/IaC/deployment; Amplify/App Runner validation; Bedrock model/region; Lambda/Step Functions adapter and timeouts; coordinate convention; ID and lookup-token design.

Material changes require rationale, affected behavior/contracts/workstreams, time/deployment/demo risk and replacement acceptance criteria. Never silently change scope, contracts or ownership.

## Operating rules
1. Build and deploy a thin end-to-end path early.
2. Protect central user journey in scope decisions.
3. AWS services do real work and have demo proof.
4. Freeze contracts before parallel implementation.
5. AI proposes constraints; deterministic optimizer assigns.
6. Preserve human approval for AI activation, publication and post-publication changes.
7. One canonical venue model across 2D, 3D and optimizer.
8. Published plans immutable; revisions preserve history.
9. Synthetic demo data only; label simulations/fallbacks.
10. Never claim unimplemented integration, unmeasured performance or safety certification.
11. Integrate continuously; no final-night mega-merge.
