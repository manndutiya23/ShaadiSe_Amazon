# Shaadi Seating Solver — Project Brief

## Amazon Winter Hacks 2026 | Team Source of Truth

**Project:** ShaadiSe  
**Team:** Mann, Laksh, Gandharva  
**Hackathon window:** 17-20 December 2026 (72 hours)  
**Status:** C1 foundations and the C3 local seating flow are implemented. The AWS Phase 1 orchestration slice is implemented and deployed as of 19 December 2026. API Gateway → Node Lambda health and the independent S3 → Step Functions → optimizer path have AWS evidence; the real Cognito-authenticated Node → workflow → proposal-persistence path remains pending end-to-end verification.  
**Document purpose:** Maintain the frozen product and engineering baseline, canonical schema interpretation, access boundaries, workstream ownership, integration checkpoints, demo, acceptance criteria, risks and implementation operating rules.

> **Product ambition:** Build an experience that feels like a coherent, polished wedding-seating product—not a production-scale wedding SaaS platform. The hackathon implementation should make the central product promise real and demonstrable. Do not spend scarce time on edge cases that do not materially improve user value, judging evidence, or reliability of the core demo.

---

## 1. Executive summary

ShaadiSe Solver helps a couple or wedding coordinator turn a guest list and a real venue layout into a practical, socially aware seating plan. It combines guest relationships, family groups, dietary needs, accessibility requirements, table capacities, physical venue geometry, and user preferences to propose an arrangement that can be reviewed, edited, published, and shared with guests.

It is not a general wedding-planning platform. The product focuses on one high-friction job: **organizing 400–500 guests into a venue layout in a way that respects relationships and real-world spatial constraints, while remaining easy to revise when plans change.**

The core product loop is:

**Import guests → create or choose a venue → define seating preferences → generate a spatially aware plan → review and edit → publish → let guests find their seats.**

The product should feel complete across that journey. The implementation can use pragmatic shortcuts behind the scenes, but the visible workflow must be coherent, reliable, and honest about what is automated, simulated, or manually configured.

### Product promise

> Turn a complicated wedding guest list and venue layout into an explainable, editable seating plan—then make it easy for guests and coordinators to use on the day.

### What makes it distinctive

1. Seating is optimized against both **social constraints** (families, couples, relationships, dietary needs) and **physical space** (table positions, entrances, exits, walkways, accessibility, stage and activity areas).
2. The venue is editable in 2D and viewable as an immersive 3D walkthrough, driven by the same underlying geometry.
3. Natural-language instructions can be translated into structured constraints, previewed, confirmed, and then passed to a deterministic optimizer.
4. Manual changes, locks, publication, revisions, and guest lookup are part of one coherent workflow.

### Honest implementation boundary

This is a hackathon prototype. It is not a certified venue-safety, fire-code, architectural, or event-operations system. Any clearance rules or spatial checks implemented must be described according to what is actually encoded and tested. The optimizer must not claim to solve every social preference perfectly. It must surface conflicts and explain compromises rather than inventing certainty.

---

## 2. Problem statement

For a wedding with hundreds of guests, seating is not simply a matter of filling tables until they reach capacity. Organizers must consider family groups, couples, children and guardians, age, relationships to the couple, dietary requirements, accessibility, VIP placement, table capacities, and the physical layout of the venue.

Manual spreadsheets and static seating charts make it difficult to reason about all these constraints together. A late guest addition, cancellation, venue change, or family-size adjustment can trigger a cascade of manual edits. A plan that looks acceptable as a list may also be poor in the actual room: elderly guests may be far from an entrance, related families may be scattered, accessible routes may be obstructed, or children may be placed beside a busy dance floor.

Shaadi Seating Solver addresses this by connecting guest data, venue geometry, optimization, human review, and guest-facing lookup in one workflow.

### Target users

**Couple / event owner**
- Imports and maintains the guest list.
- Creates the venue layout and seating rules.
- Generates, reviews, edits, locks, publishes, and revises the plan.
- Invites coordinators and manages access.

**Wedding coordinator**
- Views guest information needed for operations, including relevant accessibility requirements.
- Edits venue layout and seating assignments.
- Runs or re-runs optimization.
- Cannot change guest records, publish a plan, manage access, or roll back revisions.

**Wedding guest**
- Scans a QR code or opens a shared link.
- Finds their own table and, if enabled, their seat and permitted table companions.
- Sees simple directions on a venue map without creating an account or installing an app.

---

## 3. Product scope and delivery tiers

The tiers below are **planned delivery commitments in sequence**, not a list of optional ideas. Tier 1 establishes the product foundation; Tier 2 provides the differentiated experience; Tier 3 adds competitive polish and explanation. The team must build in that order and make explicit trade-offs if time or integration risk makes a commitment infeasible. Do not silently drop a tier.

### Tier 1 — Core product foundation

1. **Single-event workspace**
   - One wedding ceremony or reception per event workspace.
   - Designed with stable event identifiers so the model can extend later, but no multi-function wedding suite in this release.

2. **Guest management**
   - Bulk CSV upload as the primary onboarding path.
   - Downloadable CSV template.
   - Column mapping, validation, duplicate detection, row-level errors/warnings, correction and re-upload.
   - Manual guest entry and editing.
   - Target demo dataset: approximately 400–500 realistic, synthetic guests.

3. **Venue creation and editing**
   - 3–5 carefully selected editable indoor/outdoor venue templates.
   - Blank canvas.
   - Add, move, resize, rotate and remove tables and venue objects.
   - Represent stage/mandap, dance floor, entrances, exits, walkways, pillars/obstructions, buffet and service areas.

4. **Seating model and optimization**
   - Table capacity enforcement.
   - Family, couple, relationship, age, dietary, accessibility, proximity and separation constraints.
   - Family splitting when a group exceeds table capacity, preserving strong subgroups and proximity where possible.
   - Hard constraints, soft preferences and priority levels.
   - Spatially aware seating based on table positions and venue landmarks.
   - Explanations for conflicts, compromises and family splits.

5. **Manual control**
   - Move guests, groups and assignments; swap guests; lock guests/groups/tables; explicitly unlock.
   - Re-optimize remaining assignments while preserving locks and minimizing unnecessary reshuffling.
   - Manual edits do not silently create locks.

6. **2D visualization**
   - Editable 2D venue canvas with tables, chairs, objects, labels and guest assignment state.
   - Table-level seating as the default UX; individual chair assignment available when needed.

7. **Review, publication and revisions**
   - Draft → Review → Published → Revision lifecycle.
   - Validation before publication.
   - Published versions preserved; new changes create a new revision.
   - Owner can roll back to an earlier revision by creating a new active revision based on that snapshot.

8. **Guest-facing lookup**
   - QR code and shareable link.
   - Search by name plus invitation-specific access code (or equivalent secure lookup token).
   - Guests see their own assignment; table companions only if owner enables it.
   - No account creation or app installation.

9. **Exports**
   - Venue seating chart: visual PDF.
   - Guest assignment list: alphabetical PDF and CSV.
   - Table-wise guest list: PDF and CSV.
   - Exports identify whether they represent the published plan or an owner-requested draft.

### Tier 2 — Differentiating experience

1. **AI-assisted natural-language constraints**
   - User can express seating instructions conversationally.
   - AI interprets the instruction into structured constraints, identifies referenced guests/groups/locations, and surfaces ambiguity.
   - Flow is strictly **Interpret → Preview → Confirm → Optimize**.
   - User can edit, reject, or approve the proposed interpretation.
   - Only approved constraints become active.
   - LLM does not assign seats or claim optimization succeeded; deterministic optimizer does that work.

2. **Immersive 3D venue walkthrough**
   - First-/third-person walkthrough of the venue.
   - Realistic visual treatment for walls, floors, lighting, stage/mandap, decoration and furniture.
   - 3D reflects the same venue geometry and seating state as the 2D editor.
   - 2D changes update the 3D view. Any 3D editing exposed must write to the same canonical venue model; do not create a disconnected 3D-only layout.

3. **Guest directions**
   - Simplified map and directions from the entrance to the guest's assigned table/seat.
   - Directions must be derived from the actual venue layout; avoid pretending to provide precise indoor navigation if only a simplified route is implemented.

4. **Coordinator permissions**
   - Cognito-authenticated coordinator account.
   - Operational editing without guest-record mutation, publication, access management or rollback privileges.

### Tier 3 — Competitive edge

Prioritize high-visibility, high-confidence capabilities after the Tier 1 and Tier 2 workflows are integrated:
- Strong optimization explanations: why assignments were chosen, which preferences were satisfied, which were compromised, and why.
- Before/after comparison of seating plans and a clear changed-assignment view after re-optimization.
- More polished 3D realism and presentation of the venue.
- Clear conflict visualization and useful alternatives when constraints cannot all be satisfied.
- High-impact quality improvements that strengthen the core promise and can be demonstrated reliably.

Tier 3 is not permission for uncontrolled scope growth. Apply the feature ROI decision process in Section 15.

### Explicitly out of scope

- Full wedding planning suite, vendor marketplace, invitations/RSVP management, budgets, catering management or multi-function wedding itinerary.
- Full CAD or architectural design tooling.
- Unlimited custom 3D modelling, advanced lighting simulation or photorealistic rendering pipeline.
- Hundreds of venue templates.
- Native mobile applications or mandatory guest accounts.
- Production-scale multi-tenant SaaS administration and billing.
- Perfect optimization of every subjective social preference.
- Silent relaxation of hard constraints, locked assignments or published plans.
- A generic chatbot unrelated to the seating workflow.
- Claims of certified fire-code compliance or professional architectural validation.

---

## 4. Guest data strategy

### Required guest fields

The import template and canonical guest model must support:
- `fullName`
- `ageGroup` only (`child`, `adult` or `elderly`; do not collect/import/store numeric age)
- `familyGroupId`
- `relationshipToCouple` (for example: bride's uncle, groom's friend, colleague)
- `relationshipToGuests` (links to other guests with a relationship label, for example spouse, parent, child, sibling)
- `dietaryPreference` (vegetarian, non-vegetarian, Jain, vegan)

Age group is the only age-related guest input. Do not ask for, import or store a numeric age. Other dimensions are distinct: do not infer family membership from a relationship label, or infer dietary preference from family membership.

### Optional fields

- Accessibility requirements and mobility notes.
- Preferred companions.
- Guests who must not be seated together.
- Guardian/child relationships.
- VIP or special-placement flag, if used by the selected demo scenario.
- Organizer notes.

Collect and expose only information needed for seating and operations. Accessibility information is sensitive operational context: it must not be visible to guests and should be limited to the owner/coordinator workflow.

### CSV ingestion workflow

1. Owner selects a CSV file.
2. Browser requests an upload target from Node; file is uploaded to S3 using a short-lived presigned URL.
3. S3 object-created event starts the ingestion Lambda (or the backend explicitly starts the same processing path if event wiring is unavailable during local development).
4. Processing validates headers, mapped fields, required values, enumerations, formats and row consistency.
5. Duplicate candidates and relationship references are reported.
6. Import result is persisted and returned with row-level success/error/warning details.
7. Owner corrects and re-uploads invalid rows; only validated records are imported.

Do not silently discard invalid rows. Do not silently merge duplicate people. The UI should make the import outcome understandable.

### Data provenance and demo data

Use synthetic guest names and relationships for the hackathon demonstration. Do not commit real guest personal information. Seed a realistic dataset of roughly 400–500 guests so the product can demonstrate scale without claiming production load testing. Keep seed data reproducible and clearly labelled as synthetic.

---

## 5. Seating rules and optimization model

### Constraint classes

**Hard constraints — must never be broken by the optimizer**
- A guest cannot occupy more than one seat.
- A chair cannot be assigned to more than one guest.
- Table capacity cannot be exceeded.
- Cancelled guests cannot receive active assignments.
- Locked assignments must remain unchanged during normal re-optimization.
- Required accessible routes and explicitly blocked areas cannot be used as seating/table placement space when those rules are represented in the venue model.
- A published plan cannot be overwritten without creating a new revision and owner approval.

If a hard constraint makes the request infeasible, return a conflict with a reason and possible alternatives. Do not quietly downgrade it to a soft preference.

**Soft preferences — may be compromised with explanation**
- Keep family groups together.
- Keep couples and parent/child/guardian groups together.
- Place related families at nearby tables.
- Place elderly guests near entrances or accessible routes.
- Place VIPs near stage/mandap.
- Keep children away from busy dance-floor areas.
- Dietary grouping or separation according to the selected event preference.
- Minimize movement of already assigned guests.

Each preference has a priority: `must`, `prefer`, or `low`. The `must` level is treated as a hard constraint after user confirmation; `prefer` and `low` are weighted soft preferences. Physical safety/clearance rules are never optional.

### Family splitting

If a family group exceeds table capacity:
- Keep the family together when capacity permits.
- Split into sensible subgroups when required.
- Preserve couples, guardians and children together wherever feasible.
- Prefer nearby tables for split groups.
- Explain why the split happened.
- Allow owner/coordinator override and explicit lock.
- Never silently separate a child from their guardian or a couple that has been marked as a must-stay-together group.

### Seating presets

Provide configurable primary presets with additional preferences:
- Family-wise.
- Age-wise.
- Couples/relationship-wise.
- Dietary-wise.
- Mixed/balanced.

Example: Family-wise as the primary mode, with couples together, dietary separation, elderly near entrance and children with parents. A preset creates a set of editable constraints; it is not a separate opaque optimizer mode.

### Spatial awareness

The optimizer must receive the venue's canonical coordinate model. Physical table position must influence the generated assignments. Examples include elderly near an entrance, VIPs near stage, wheelchair users near accessible routes, children away from busy activity areas, related families at nearby tables, and preserving walkways/exits.

Table placement and guest assignment are separate decisions. The optimizer should assign guests to existing tables and must not rearrange the physical venue layout unless a separate, explicit layout operation is requested.

### Manual edits, locks and targeted re-optimization

- Moving a guest or group changes the draft assignment.
- A manual edit does not automatically lock the assignment.
- Owner/coordinator can explicitly lock a guest/group/table.
- Re-optimization respects locks and existing assignments where possible.
- Show which assignments changed; avoid reshuffling unrelated guests.
- Never alter a locked assignment without explicit user approval.

### Conflict handling

- Automatically compromise eligible soft preferences when needed.
- Never relax hard constraints without approval (and never relax physical safety/clearance constraints).
- Never change locked assignments without explicit approval.
- Explain infeasible combinations and offer alternatives.
- Preserve unrelated assignments when resolving a local conflict.

---

## 6. Venue model and visual experience

### Venue creation

- 3–5 editable templates for common indoor/outdoor arrangements.
- Blank canvas.
- Templates are starting layouts, not locked designs.
- Add/move/resize/rotate/remove venue objects.
- Use the frozen canonical world coordinate system: metres; origin at the top-left of the venue's 2D plan; positive X to the right; positive Y downward; `rotationDegrees` is clockwise from positive X. Store domain geometry in metres, never renderer pixels. The Three.js floor-plane adapter maps canonical `(x, y)` to world `(x, 0, y)`, with rotation `-rotationDegrees` about world +Y; camera/zoom/selection state is not persisted.

### Venue objects

At minimum:
- Tables: round, rectangular, long family-style and custom dimensions.
- Stage/mandap.
- Dance floor.
- Entrances and exits.
- Walkways and no-placement zones.
- Pillars/obstructions.
- Buffet and service areas.
- Optional decoration/furniture objects used in 3D presentation.

### Table and chair model

- Table capacity is always enforced.
- Auto-place chairs according to table shape, dimensions, orientation and capacity.
- Allow chair count/capacity changes and manual chair repositioning where supported.
- Chairs can be assigned, locked or empty.
- Table-level seating remains the default UX; chair-level mode is available for precision.
- The underlying data model supports individual chairs even when the UI is operating at table level.

### 2D editor — React Konva

**Locked technology:** React Konva.

Core interactions:
- Add, select, drag, rotate, resize and delete venue objects.
- Zoom, pan, snap-to-grid and alignment guides.
- Undo/redo for important editing actions where feasible.
- Search guests and assign/move them from a side panel or drag-and-drop.
- Highlight occupied/empty seats and show useful dietary/relationship indicators.
- Display table capacity, unassigned guests and spatial/constraint warnings.
- Generate/re-optimize from the canvas and highlight changed assignments.
- Lock guests/groups/tables and show lock state clearly.

Avoid CAD-like complexity. Build the interactions that make the venue understandable and editable, not a general-purpose drafting tool.

### 3D walkthrough — Three.js + React Three Fiber

**Frozen stack:** Three.js with React Three Fiber.

The 3D experience is a major product differentiator, not a decorative screenshot. It should:
- Allow a user to enter and move around the venue in a first-/third-person walkthrough.
- Reflect table positions, orientation, stage/mandap, dance floor, entrances, exits and key visual elements from the canonical venue model.
- Use selected realistic elements: walls, floors, lighting, stage/mandap, decoration and furniture.
- Stay synchronized with the 2D layout.

Boundary: this is not an architectural visualization suite. No custom 3D modelling system, advanced lighting simulator or unlimited decoration editor.

### One source of truth

The canonical venue geometry and object data are independent of Konva and Three.js. Both renderers consume the same model. The optimizer consumes the same geometry. A change in one supported editor updates the canonical model and is reflected in the other view. Renderer-specific state (camera, zoom, selection, visual effects) must not leak into the domain model.

---

## 7. AI assistant contract

### Purpose

AI helps users express seating instructions naturally. It does not replace the deterministic seating optimizer.

### Workflow

**Interpret → Preview → Confirm → Optimize**

1. User enters a natural-language instruction.
2. Node sends the request and relevant event context to Amazon Bedrock.
3. Bedrock returns structured candidate constraints, referenced guest/group/location IDs, confidence/ambiguity notes and a human-readable interpretation.
4. Node validates the response against the shared constraint schema and verifies referenced entities.
5. UI displays a preview. User can edit, reject or approve.
6. Only approved constraints are persisted as active constraints.
7. User explicitly starts optimization; Step Functions orchestrates the deterministic Python optimizer.

### Required safeguards

- LLM never directly writes seating assignments.
- LLM never directly publishes a plan.
- Unresolved references or ambiguity trigger clarification rather than a guessed entity.
- A request such as “put them near the entrance” must resolve “them” from conversation context; if multiple groups are plausible, ask.
- “Near the stage” must resolve to a specific venue object/zone; ask if ambiguous.
- Natural-language output is untrusted input and must be schema-validated.
- AI-generated constraints remain pending until user approval.
- The UI must distinguish AI interpretation from optimizer outcome.

### Demo target

Demonstrate a specific natural-language request such as keeping two families near each other while placing elderly guests near an entrance. Show the structured preview, approve it, run optimization, and show the resulting assignments and explanations. Do not present a canned response as a live Bedrock interpretation.

---

## 8. Application lifecycle and late changes

### Draft → Review → Published → Revision

**Draft**
- Freely editable.
- Can be optimized repeatedly.
- Not visible through the public guest lookup.

**Review**
- Run validation for table capacity, unassigned active guests, duplicate assignments, constraint conflicts, accessibility placement and spatial issues represented by the system.
- Display warnings and blockers.

**Published**
- The active guest-facing version.
- Guest lookup reads only the current published revision.
- Published revision is immutable.

**Revision**
- Any post-publication change creates a new draft/revision.
- Owner reviews and publishes the new revision.
- Previous published revisions remain available for rollback.
- Rollback creates a new revision based on an earlier snapshot; it does not erase history.

### Venue changes after seating

When the venue changes:
1. Preserve current seating assignments.
2. Detect which spatial constraints or assignments may be affected.
3. Notify the user and explain the impact.
4. Offer re-optimization.
5. Show the proposed changes.
6. Apply only after approval.

Do not silently rearrange guests when a table or venue object moves.

### Last-minute guest changes

Support the high-value day-of changes:
- Add a guest after publication.
- Cancel a guest (mark inactive/cancelled and free the seat).
- Add an extra family member.
- Change dietary or accessibility requirements.

For each change:
- Detect affected constraints and assignments.
- Offer targeted re-optimization.
- Avoid reshuffling the entire plan unnecessarily.
- Preserve existing assignments unless the user approves changes.
- Require owner approval before publishing an updated plan.
- Preserve previous revisions and rollback capability.

---

## 9. Guest-facing experience and privacy

### Guest lookup

- QR code at venue entrance and shareable web link.
- No account creation and no app installation.
- Search by guest name plus invitation-specific access code (or secure token).
- Show the guest's table number and individual seat when chair-level seating is enabled.
- Show simplified venue map/directions.
- Guests see only their own assignment by default.
- Owner may optionally enable table companion visibility.
- Guests cannot browse the complete guest list, dietary preferences, accessibility details, family relationships or private notes.

### Security considerations

A name-only lookup is not sufficient because it enables guest enumeration. Use a per-invitation code or unguessable lookup token, rate limiting, generic failure messages and minimal response payloads. Do not expose raw internal guest IDs or private fields to the browser.

Accessibility information is operationally sensitive. It is available only to owner/coordinator roles and only in workflows where it is needed. It is never returned by guest lookup.

---

## 10. Authentication and authorization boundaries

### Identity model

**Amazon Cognito User Pools** is the selected identity provider for owners and coordinators.

- Owner: Cognito-authenticated; full event permissions.
- Coordinator: Cognito-authenticated; invitation-only account provisioning.
- Guest: no Cognito account; limited secure seating lookup.

Cognito establishes identity and issues tokens. The Node backend is the authorization enforcement point. Hiding UI controls is not an authorization boundary.

### Coordinator invitation flow

1. Owner enters coordinator email.
2. Node verifies owner permission and creates a pending invitation.
3. Backend provisions/invites the coordinator through Cognito using the selected Cognito invitation flow.
4. Coordinator completes account setup.
5. Node associates the Cognito subject (`sub`) with the event and `coordinator` role.
6. Owner can revoke coordinator access; revocation takes effect at the backend authorization layer.

No public coordinator registration. Do not assume a Cognito group alone is sufficient to express event-specific membership; store event membership/role in the application data model.

### Permission matrix

| Capability | Owner | Coordinator | Guest |
|---|---:|---:|---:|
| View guest list | Yes | Yes | No |
| View relevant accessibility requirements | Yes | Yes | No |
| Add/edit/delete guest records | Yes | No | No |
| Edit venue layout | Yes | Yes | No |
| Generate seating plan | Yes | Yes | No |
| Manually edit assignments | Yes | Yes | No |
| Lock/unlock guests, groups or tables | Yes | Yes | No |
| Publish a seating plan | Yes | No | No |
| Manage coordinator access | Yes | No | No |
| Roll back revisions | Yes | No | No |
| View own seating assignment | Yes | Yes, if relevant | Yes |
| View other guests' private information | Yes, as needed | Limited to operational view | No |

### Backend authorization rules

- Verify Cognito JWT signature, issuer, audience/client, expiry and token use.
- Resolve `sub` to event membership and role.
- Check event membership and role on every protected operation.
- Validate ownership of every event-scoped resource ID to prevent cross-event access.
- Keep guest lookup on a separate narrowly scoped route/service path.
- Do not trust client-supplied role, owner ID or event membership.
- Use least-privilege IAM roles for AWS services; application roles and IAM roles solve different authorization problems.

---

## 11. Technical architecture

### Frozen technology and service baseline

The following implementation baseline was reviewed by the team and is frozen. Exact package versions are pinned in workspace manifests; the first `npm install` generates the single root lockfile.

| Layer | Frozen implementation | Owner |
|---|---|---|
| Monorepo | npm 11.21.3 workspaces; one root `package.json` and `package-lock.json` | Mann |
| JavaScript runtime | Node.js 26.14.0 LTS locally; AWS Lambda runtime `nodejs26.x` | Mann |
| Web | React 19.3.1, TypeScript 7.0.2, Vite 8.4.4 | Laksh |
| 2D venue editor | React Konva 19.3.2 + Konva 10.14.0 | Laksh |
| 3D walkthrough | Three.js 0.187.0 + React Three Fiber 9.8.2 + Drei 10.7.9 | Laksh |
| API | Hono 5.0.3; `@hono/node-server` 2.1.13 locally; `@hono/aws-lambda` 1.0.3 on Lambda | Mann |
| Optimizer | Python 3.14; FastAPI 0.168.1; Uvicorn 0.58.0; Mangum 0.22.0; AWS Lambda runtime `python3.14` | Gandharva |
| Shared contracts | JSON Schema Draft 2020-12 under `packages/contracts/schemas/` is canonical | Mann steward; team review |
| Frontend hosting | AWS Amplify Hosting | Mann |
| API entry | API Gateway HTTP API → Node.js Lambda | Mann |
| Identity | Amazon Cognito User Pools | Mann |
| Primary database | Amazon DynamoDB | Mann |
| Object storage | Amazon S3 | Mann |
| Compute | AWS Lambda for Node API, optimizer, ingestion and discrete tasks | Mann |
| Workflow orchestration | AWS Step Functions Standard | Mann |
| AI interpretation | Amazon Bedrock; proposes constraints for human preview/approval | Mann + team |
| Observability | Amazon CloudWatch | Mann |

JavaScript workspaces are `apps/web`, `apps/api` and `packages/contracts`. The optimizer is a separate Python project with its own `.venv` and pinned `requirements.txt`. Mann owns root manifests, workspace configuration, Node version files, scripts and the root lockfile. Workstream owners do not independently change those files.

Frozen means these are the agreed technology/design directions. It does not mean product features, AWS resources or service integrations are already implemented or verified.
The AWS list is not decorative. The product should rely on AWS for identity, persistence, object storage, asynchronous processing, optimization orchestration, AI interpretation, deployment and operational visibility. However, service count is not the goal: every listed service must have an implemented and demonstrable responsibility.

### High-level architecture

```text
Browser (React + TypeScript)
  ├── 2D editor (React Konva)
  ├── 3D walkthrough (React Three Fiber)
  ├── Owner / coordinator workspace
  └── Guest lookup
          │
          ├── Cognito sign-in (owner/coordinator)
          │
          ▼
AWS Amplify Hosting
          │
          ▼
Amazon API Gateway HTTP API
          │
          ▼
Hono 5 application API (Node.js 26 AWS Lambda)
  ├── JWT verification + event authorization
  ├── Guest / venue / constraint / revision APIs
  ├── DynamoDB application access
  ├── S3 presigned upload/download URLs
  ├── Bedrock constraint interpretation
  └── Start/inspect Step Functions executions
          │
          ├──────────────► Amazon DynamoDB
          │                 guests, venues, constraints,
          │                 assignments, revisions, jobs
          │
          ├──────────────► Amazon S3
          │                 CSV uploads, exports, assets
          │
          ├──────────────► Amazon Bedrock
          │                 natural-language → candidate constraints
          │
          ▼
AWS Step Functions — seating optimization workflow
  ├── Validate request (Lambda)
  ├── Invoke Python optimizer (Lambda adapter → FastAPI)
  ├── Validate optimizer output (Lambda)
  ├── Persist proposed result (Lambda)
  └── Complete / fail with structured status
          │
          ▼
Python + FastAPI optimizer (AWS Lambda + ASGI adapter)
  └── deterministic constraint + spatial optimization

S3 ObjectCreated event → CSV ingestion Lambda → DynamoDB
CloudWatch → logs, metrics and execution visibility
```

### Service responsibilities and demo proof

| AWS service | Product responsibility | Evidence to show in demo |
|---|---|---|
| Cognito | Owner/coordinator identity | Owner signs in; coordinator invitation/role is enforced |
| DynamoDB | Persistent application state | Imported guests, venue, constraints and seating draft survive refresh |
| S3 | Uploads, exports and assets | CSV is uploaded; export file is generated/downloadable |
| Lambda | File ingestion and discrete workflow tasks | S3 upload triggers import; workflow tasks execute and log outcomes |
| Step Functions | Orchestrates optimization stages | Execution view/status shows validation → optimizer → result validation → draft persistence |
| Bedrock | Interprets natural-language constraints | User instruction becomes a structured preview that can be approved or rejected |
| API Gateway HTTP API | Exposes the Node application API | Authenticated API request reaches Node Lambda |
| Node.js Lambda | Hosts the application API and enforces authorization | Event-scoped API request and role check |
| Python Lambda | Runs the FastAPI optimizer through an ASGI adapter | Step Functions invokes optimizer and receives proposal |
| Amplify Hosting | Hosts frontend | Public deployed application URL |
| CloudWatch | Operational visibility | Logs for import and optimization failures/successes |

Do not claim a service is integrated merely because it exists in the AWS account or architecture diagram. The demo must show its role in a real workflow.

### Seating optimization orchestration

Node remains the application backend and starts the Step Functions execution using the AWS SDK. The state machine coordinates the long-running optimization job and its discrete tasks.

1. **Request accepted:** Node validates the caller, event membership and requested draft context; creates an optimization run record and starts Step Functions.
2. **Input validation (Lambda):** Load/validate the required guest, venue, constraint, lock and existing-assignment snapshot. Reject invalid or stale requests.
3. **Invoke optimizer (Lambda adapter):** Invoke the Python FastAPI optimizer with a versioned, bounded request payload. The Python service performs deterministic optimization and returns a structured proposal. It does not access DynamoDB directly.
4. **Output validation (Lambda):** Validate assignment uniqueness, table capacities, active guest status, lock preservation and required hard constraints.
5. **Persist proposal (Lambda):** Store the result as a draft/proposal associated with the optimization run. Do not publish or overwrite the active published plan.
6. **Completion:** Step Functions records success/failure and result reference. Node exposes job status and the draft to the frontend.
7. **Human approval:** Owner reviews and explicitly applies/publishes the proposal through Node. Publication is a separate authorized operation.

Use asynchronous status polling or a lightweight status refresh from the frontend. Do not hold an HTTP request open for the full optimization execution. Configure bounded retries for transient errors, timeouts, structured failure states and idempotency keys. Avoid unbounded retries or duplicate draft creation.

**Important:** Step Functions orchestrates; it does not itself execute the Python application. The selected Lambda adapter invokes the deployed optimizer service. Confirm network reachability, authentication between services, request size, timeout and retry behavior in the deployment spike.

### CSV ingestion path

1. Node authenticates owner and creates an upload record plus short-lived S3 presigned URL.
2. Browser uploads CSV directly to S3.
3. S3 ObjectCreated event invokes ingestion Lambda.
4. Lambda validates and normalizes rows, reports errors/warnings, and writes validated guest records/import status to DynamoDB using least-privilege IAM.
5. Node exposes import status and row-level results to the UI.

The backend may provide a local development path that invokes the same parser without AWS event wiring. The deployed demonstration must use the actual S3/Lambda path if the architecture claims that integration.

### Bedrock path

Node sends a constrained prompt/context to Bedrock and requests a structured response matching the candidate-constraint schema. Node validates the response, checks entity references and stores it as a pending interpretation. User approval is required before it becomes an active constraint. Bedrock does not write to DynamoDB or call the optimizer directly.

### Storage approach

Use DynamoDB for event-scoped application records. Keep the schema pragmatic and query-driven; do not build a generic database abstraction. A likely table strategy is:
- `Events` / membership records.
- `Guests` keyed by event and guest.
- `Venues` keyed by event and venue/version.
- `Constraints` keyed by event and constraint.
- `SeatingPlans` / `Assignments` / `Revisions` keyed by event and revision.
- `OptimizationRuns` keyed by event and run.
- `Invitations` and guest lookup token records.

The final physical table count and partition/sort key design are implementation decisions for Checkpoint 0. Prefer access-pattern-driven single-table or small-table design; do not over-normalize or create tables merely to mirror TypeScript interfaces.

S3 stores raw CSV uploads, generated PDFs/CSVs and static assets. Use object keys scoped by event and upload/export ID. Do not expose bucket contents publicly. Use presigned URLs for authorized uploads/downloads.

### Deployment caveats / validation gate

Architecture A is the selected and frozen deployment design: Amplify Hosting → API Gateway HTTP API → Node.js Lambda, with Step Functions orchestrating the Python optimizer Lambda. This choice is not an open hosting comparison. During implementation, verify the AWS account/region, quotas, Lambda runtime/dependencies/package constraints, IAM, Step Functions integration, Cognito configuration, Bedrock model access and budget/credits. Revisit a container-based optimizer only if measured runtime or dependency constraints make Lambda unsuitable; it is not part of the initial design.

## 12. Shared data contracts

### Contract governance

Canonical schemas live in `packages/contracts`. Use TypeScript types plus JSON Schema (or an equivalent schema-first approach agreed at Checkpoint 0) so the React/Node TypeScript code and Python optimizer validate the same payload definitions.

Rules:
- Every API request/response has an agreed schema and example fixture.
- IDs are opaque strings (UUID/ULID format selected once); never rely on array position as identity.
- Timestamps are ISO 8601 UTC strings.
- Venue coordinates use the agreed canonical coordinate system and units.
- API payloads include a schema/API version where compatibility matters.
- Python validates optimizer input/output against the shared JSON Schema.
- Frontend mocks use the same fixtures as backend and optimizer tests.
- Contract changes require a PR/update to schemas, fixtures, tests and documentation.

The examples below define the intended domain shape. Final required/optional flags, enum names and exact JSON Schema validation are frozen in Checkpoint 0 before parallel implementation.

### Event

```ts
interface Event {
  id: string;
  name: string;
  ownerUserId: string; // Cognito sub
  status: "draft" | "active" | "archived";
  venueId: string;
  createdAt: string;
  updatedAt: string;
}
```

### Event membership

```ts
interface EventMembership {
  id: string;
  eventId: string;
  cognitoSub: string;
  email: string;
  role: "owner" | "coordinator";
  status: "invited" | "active" | "revoked";
  createdAt: string;
  updatedAt: string;
}
```

### Guest

```ts
interface Guest {
  id: string;
  eventId: string;
  fullName: string;
  ageGroup: "child" | "adult" | "elderly";
  familyGroupId: string;
  relationshipToCouple: string;
  relationshipToGuests: Array<{
    relatedGuestId: string;
    relationship: string;
  }>;
  dietaryPreference: "vegetarian" | "non_vegetarian" | "jain" | "vegan";
  accessibility?: {
    mobilityAssistance: boolean;
    wheelchairAccess: boolean;
    notes?: string;
  };
  preferredCompanionIds?: string[];
  mustNotSitWithGuestIds?: string[];
  guardianGuestId?: string;
  status: "active" | "cancelled";
  notes?: string;
  createdAt: string;
  updatedAt: string;
}
```

`relationshipToGuests` is a relationship graph, not a free-form replacement for family grouping. Avoid duplicating reciprocal relationships without a normalization rule. `familyGroupId` identifies the family cluster; guardian/couple relationships can be represented explicitly for hard constraints.

### Venue and venue objects

```ts
interface Venue {
  id: string;
  eventId: string;
  name: string;
  venueType: "indoor" | "outdoor";
  dimensions: { width: number; height: number; unit: "meters" };
  objects: VenueObject[];
  geometryVersion: number;
  updatedAt: string;
}

interface VenueObject {
  id: string;
  type:
    | "table" | "stage" | "mandap" | "dance_floor"
    | "entrance" | "exit" | "walkway" | "pillar"
    | "buffet" | "service_area" | "no_placement_zone" | "decoration";
  position: { x: number; y: number };
  rotation: number;
  dimensions: { width: number; height: number };
  label?: string;
  properties?: Record<string, unknown>;
}
```

All renderers and the optimizer use the same world coordinates. Renderer-specific fields such as camera position, selected object, zoom and animation state do not belong in `VenueObject`.

### Tables and chairs

```ts
interface SeatingTable {
  id: string;
  eventId: string;
  venueId: string;
  shape: "round" | "rectangular" | "long" | "custom";
  capacity: number;
  position: { x: number; y: number };
  rotation: number;
  dimensions: { width: number; height: number };
  locked: boolean;
  chairs: Chair[];
}

interface Chair {
  id: string;
  tableId: string;
  position: { x: number; y: number };
  rotation?: number;
  assignedGuestId?: string;
  locked: boolean;
}```

A table may be represented as a venue object plus seating-specific data; choose one canonical representation at Checkpoint 0. Do not maintain two conflicting copies of its position/capacity. Capacity must agree with chair count when chair-level mode is active.

### Constraint

```ts
interface SeatingConstraint {
  id: string;
  eventId: string;
  type:
    | "keep_together" | "keep_apart" | "near_entrance"
    | "near_stage" | "accessible_route" | "dietary_grouping"
    | "family_proximity" | "age_preference" | "avoid_activity_area";
  subjectIds: string[];
  targetObjectId?: string;
  priority: "must" | "prefer" | "low";
  source: "manual" | "ai" | "preset" | "system";
  status: "pending_approval" | "active" | "rejected" | "disabled";
  description: string;
  parameters?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}
```

Only active, validated constraints are sent to the optimizer. AI-originated constraints begin as `pending_approval`.

### Seating assignment

```ts
interface SeatingAssignment {
  guestId: string;
  tableId: string;
  chairId?: string;
  locked: boolean;
  source: "optimizer" | "manual" | "imported";
}
```

### Optimization request and result

```ts
interface OptimizationRequest {
  schemaVersion: "1.0";
  optimizationRunId: string;
  eventId: string;
  venueId: string;
  venueGeometryVersion: number;
  guestSnapshotVersion: string;
  constraintSnapshotVersion: string;
  existingAssignments: SeatingAssignment[];
  lockedAssignmentIds: string[];
  mode: "family" | "age" | "relationship" | "dietary" | "mixed";
  constraints: SeatingConstraint[];
  objectiveWeights?: Record<string, number>;
}

interface ConstraintViolation {
  constraintId?: string;
  severity: "error" | "warning" | "compromise";
  code: string;
  message: string;
  affectedGuestIds?: string[];
  affectedTableIds?: string[];
}

interface OptimizationResult {
  schemaVersion: "1.0";
  optimizationRunId: string;
  eventId: string;
  status: "completed" | "infeasible" | "failed";
  assignments: SeatingAssignment[];
  violations: ConstraintViolation[];
  explanations: string[];
  changedGuestIds: string[];
  metrics?: {
    assignedCount: number;
    unassignedCount: number;
    tablesUsed: number;
    softPreferenceSatisfaction?: Record<string, number>;
  };
  generatedAt: string;
}
```

The optimizer returns a proposal and explanation. It must not write to DynamoDB, publish a plan, or mutate the canonical application state. Node/Lambda workflow tasks validate and persist the proposal.

### Plan revision

A **plan revision** is a versioned snapshot of the seating plan, not a change to the project roadmap. After a published plan needs changes, the system creates a new editable draft based on the previous published snapshot. The owner reviews and publishes that draft as a new revision. Earlier published versions remain unchanged; rolling back creates another revision based on an older snapshot rather than erasing history.

```ts
interface PlanRevision {
  id: string;
  eventId: string;
  revisionNumber: number;
  status: "draft" | "review" | "published" | "superseded";
  assignments: SeatingAssignment[];
  venueGeometryVersion: number;
  createdBy: string;
  createdAt: string;
  publishedAt?: string;
  basedOnRevisionId?: string;
}
```

A published revision is immutable. A new publication supersedes the previous active revision without deleting it. Rollback creates a new revision based on a previous snapshot.

### API response and error conventions

- Success responses have predictable typed payloads and request/correlation IDs.
- Errors use a stable structure such as `{ code, message, requestId, details? }`.
- Never return stack traces, secrets, raw tokens or internal AWS errors to the browser.
- Long-running optimization returns `202 Accepted` with `optimizationRunId` and status URL/reference; the frontend polls or refreshes status.
- Use idempotency keys for import and optimization initiation where duplicate requests could create duplicate work.

---

## 13. API surface (initial proposal)

The route set below is the frozen v1 API baseline. Request/response payloads conform to the committed JSON Schemas and API contract. Any material route or payload change requires a coordinated contract change; workstreams must not independently rename routes or invent fields.

### Authentication / membership
- Cognito handles sign-in/token issuance.
- `POST /events/{eventId}/coordinator-invitations` — owner only.
- `GET /events/{eventId}/members` — owner only.
- `DELETE /events/{eventId}/members/{membershipId}` — owner only; revoke coordinator.

### Guests / imports
- `GET /events/{eventId}/guests` — owner/coordinator.
- `POST /events/{eventId}/guests` — owner only.
- `PATCH /events/{eventId}/guests/{guestId}` — owner only.
- `DELETE /events/{eventId}/guests/{guestId}` — owner only; prefer cancelled/inactive status where history matters.
- `POST /events/{eventId}/imports` — owner only; create S3 upload request.
- `GET /events/{eventId}/imports/{importId}` — owner only; import status and row errors.

### Venue / constraints
- `GET /events/{eventId}/venue` — owner/coordinator.
- `PUT /events/{eventId}/venue` — owner/coordinator.
- `GET /events/{eventId}/constraints` — owner/coordinator.
- `POST /events/{eventId}/constraints` — owner/coordinator; AI pending constraints require approval.
- `PATCH /events/{eventId}/constraints/{constraintId}` — owner/coordinator.
- `POST /events/{eventId}/ai/interpret-constraint` — owner/coordinator; returns preview only.

### Optimization / seating
- `POST /events/{eventId}/optimizations` — owner/coordinator; starts Step Functions execution.
- `GET /events/{eventId}/optimizations/{runId}` — owner/coordinator; status/result.
- `GET /events/{eventId}/seating/draft` — owner/coordinator.
- `PATCH /events/{eventId}/seating/assignments` — owner/coordinator; manual edits.
- `POST /events/{eventId}/seating/validate` — owner/coordinator.
- `POST /events/{eventId}/seating/publish` — owner only.
- `GET /events/{eventId}/revisions` — owner; coordinator access only if needed for operational context, no rollback.
- `POST /events/{eventId}/revisions/{revisionId}/rollback` — owner only.

### Guest lookup / exports
- `POST /guest-lookup` — public, rate-limited; requires invitation code/token and event lookup context.
- `GET /guest-lookup/{lookupToken}` — public, returns only permitted guest assignment data.
- `POST /events/{eventId}/exports` — owner/coordinator for draft exports; guest/role scope enforced.
- `GET /events/{eventId}/exports/{exportId}` — authorized download URL.

### Operational
- `GET /health` — service health; do not expose secrets or infrastructure details.

---

## 14. Monorepo structure and engineering rules

### Repository layout

```text
shaadi-seating-solver/
├── apps/
│   ├── web/                       # React + TypeScript + Konva + R3F
│   └── api/                       # Node.js + TypeScript application API
├── services/
│   └── optimizer/                 # Python + FastAPI optimizer
├── packages/
│   └── contracts/                 # JSON Schema, TS types, fixtures
├── infrastructure/                # AWS IaC / deployment configuration
├── data/
│   └── demo/                      # Synthetic guest CSV and venue fixtures
├── docs/
│   ├── PROJECT_BRIEF.md
│   ├── ARCHITECTURE.md
│   ├── API_CONTRACT.md
│   ├── DATA_MODEL.md
│   ├── AWS_SERVICE_MAP.md
│   ├── DEMO_SCRIPT.md
│   └── LIMITATIONS.md
├── .env.example
├── .gitignore
├── README.md
├── package.json                 # npm workspaces and root commands
├── package-lock.json             # one root lockfile, generated by npm install
├── .nvmrc                        # Node.js 26.14.0
└── ShaadiSe.code-workspace       # VS Code workspace
```

Workspace tooling is frozen: npm 11.21.3 workspaces at the repository root. JavaScript workspaces are `apps/web`, `apps/api` and `packages/contracts`; use one root `package-lock.json`. The optimizer is a separate Python 3.14 project with its own `.venv` and pinned `requirements.txt`. Mann owns root package/config/lockfile changes; other owners do not edit root workspace configuration.

### Git hygiene

- Keep one repository with clear ownership by directory/workstream.
- Use short-lived branches or PRs for significant changes; integrate frequently.
- Commit `.env.example`; ignore `.env`, credentials, tokens, local data and build outputs.
- Never commit AWS access keys, Cognito secrets, Bedrock credentials or real guest data.
- Keep synthetic fixtures in version control and label them.
- Use small, descriptive commits.
- Run a clean-clone setup test before submission.

### Shared contract rule

No one independently invents a guest, venue, constraint, assignment or optimization-result schema. If a change is needed, propose it in `packages/contracts`, update fixtures/tests and notify affected owners before merging.

---

## 15. Team responsibilities and independent workstreams

Work is divided by technical ownership, not by isolated feature silos. Each person must be able to make progress independently against the agreed contracts. Ownership means accountability for a testable deliverable, not that nobody else can review or contribute.

### Mann — Platform architecture, AWS/backend and integration owner

**Primary responsibilities**
- Own Node.js 26 + TypeScript + Hono application API and application business rules.
- Own root npm workspace configuration, Node version files, root scripts, root lockfile and shared developer tooling.
- Own AWS architecture, Cognito, DynamoDB, S3, Lambda, Step Functions, Bedrock integration, deployment and CloudWatch visibility.
- Define and maintain shared API/data contracts with Laksh and Gandharva.
- Implement event membership and backend authorization checks.
- Own optimization workflow initiation/status and integration between Node, Step Functions and Python optimizer.
- Own import/export service integration and persistence boundaries.
- Coordinate integration checkpoints, deployment readiness and final release verification.

**Independent proof deliverables**
- Running Node API skeleton with health endpoint.
- Cognito owner sign-in and verified JWT path.
- Event/role authorization middleware with tests.
- DynamoDB read/write proof for one event-scoped record.
- S3 presigned upload proof and import status path.
- Step Functions execution started from Node and a visible status/result path.
- API examples and contract tests.

**Integration checkpoints**
- C0: freeze API contracts, AWS account/region, service availability and deployment approach.
- C1: working API skeleton, auth middleware, event model and sample responses.
- C2: DynamoDB/S3 integration and optimizer workflow skeleton; UI can continue against stable API fixtures.
- C3: end-to-end import and optimization proposal flows connected locally/deployed.
- C4: publish/revision/guest lookup and exports integrated; authorization verified.
- C5: release freeze, AWS proof, clean deployment and final demo sign-off.

### Laksh — Frontend, UX, 2D venue editor and 3D experience

**Primary responsibilities**
- Own product UI/UX and first-time user journey.
- Build React + TypeScript frontend.
- Build editable 2D venue canvas using React Konva.
- Build immersive 3D walkthrough using Three.js + React Three Fiber.
- Maintain synchronization between 2D/3D views through canonical venue geometry.
- Build guest import, validation, seating review, manual editing, publication, guest lookup and directions interfaces against shared contracts.
- Build AI constraint preview/confirmation UX and optimization status/explanation views.
- Own visual polish, responsive layout, loading/empty/error states and demo usability.

**Independent proof deliverables**
- Main application shell and navigation using mock fixtures.
- Editable 2D venue canvas with representative objects and tables.
- 3D walkthrough rendering the same seeded venue geometry.
- Guest list/import review screens using agreed sample CSV responses.
- Seating plan view with table occupancy, guest assignment, locks and changed-assignment highlighting.
- Guest-facing lookup and simplified venue directions.

**Integration checkpoints**
- C0: agree coordinate convention, venue object schema, API shapes and UX states.
- C1: UI shell and 2D editor work with mock data; 3D renderer reads the same venue fixture.
- C2: guest and seating workflows operate against fixtures; AI preview and optimization states designed.
- C3: connect real API, imported guests, venue persistence and optimizer proposal.
- C4: 2D/3D synchronization, publication, guest lookup and exports integrated.
- C5: UI freeze; every visible demo control works in the release build.

### Gandharva — Seating optimization engine and AI constraint intelligence

**Primary responsibilities**
- Own Python + FastAPI optimizer service.
- Define deterministic optimization logic for guest, family, relationship, dietary, accessibility, table capacity and spatial constraints.
- Implement hard/soft constraint handling, priority weights, family splitting, lock preservation and targeted re-optimization.
- Return assignments, violations, explanations and changed guest IDs in the shared result schema.
- Work with Mann on Step Functions input/output contract and service invocation.
- Work with Mann on Bedrock constraint interpretation schema/validation; the LLM proposes constraints, the deterministic optimizer assigns seats.
- Provide reproducible fixtures, tests and performance measurements for the 400–500 guest demo scenario.

**Independent proof deliverables**
- FastAPI health endpoint and optimizer request endpoint.
- Deterministic result for fixed input fixture.
- Constraint validation and capacity/uniqueness checks.
- Family split and locked-assignment tests.
- Spatial placement scoring using venue coordinates.
- Structured infeasibility/compromise explanations.
- AI interpretation output that validates against the candidate-constraint schema (with a clear distinction between model output and approved constraints).

**Integration checkpoints**
- C0: freeze optimizer request/result schemas, coordinate system and hard/soft constraint semantics.
- C1: optimizer service skeleton and deterministic fixture result.
- C2: core optimizer handles capacity, family/couple constraints and locks; result validates against shared schema.
- C3: spatial constraints and Step Functions invocation integrated.
- C4: targeted re-optimization, explanation output and Bedrock preview flow integrated.
- C5: optimizer reliability/performance verified against demo dataset; no unsupported claims.

### Shared ownership and operating expectations

- Mann coordinates integration but is not the default person responsible for finishing other people's work.
- Each workstream owner commits reproducible artifacts, tests and known limitations.
- Workstream owners communicate blockers early and do not change shared contracts silently.
- A feature is not complete because it works on one local branch; it must pass its own checks and relevant integration test.
- Review each other's work at integration checkpoints; do not require all three to work synchronously all day.

---

## 16. Integration checkpoints and delivery plan

The team should integrate continuously through named checkpoints rather than waiting for a final merge. Each checkpoint has an artifact and an exit condition. The schedule is relative to the 72-hour window; adjust clock times to the team's actual start, but do not remove the checkpoints.

### Checkpoint 0 — Product, architecture and contract baseline (complete)

**Everyone contributed; Mann coordinated.**
- Product promise, single-event scope, three-tier sequence, team ownership and demo direction are frozen.
- Architecture A (serverless) is selected and frozen at design level.
- The committed JSON Schemas in `packages/contracts/schemas/` are canonical; examples in this brief match them.
- Guest records use `ageGroup` only; numeric `age` is not collected, imported or stored.
- The venue coordinate convention is frozen: metres, top-left origin, +X right, +Y down, clockwise `rotationDegrees` from +X; Three.js maps canonical `(x,y)` to `(x,0,y)`.
- npm workspaces, Node 26, React/Vite, Hono and Python 3.14/FastAPI/Mangum baseline are frozen.
- File ownership and shared-contract change control are frozen.

**Exit:** complete. C0 is the approved product, architecture and contract baseline.

### Checkpoint 1 — Runnable local workspace and independent skeletons (active)

- **Mann:** owns root npm workspaces, root scripts/lockfile, Node 26/Hono API, AWS/backend boundary and shared contract stewardship.
- **Laksh:** owns React/Vite frontend in `apps/web/**`, consumes canonical fixtures and the frozen venue contract, and starts the 2D editor against the shared model.
- **Gandharva:** owns Python 3.14/FastAPI optimizer in `services/optimizer/**`, uses Mangum for Lambda adaptation and consumes committed optimizer schemas.
- Web and Node API run locally from npm workspaces. Python optimizer runs independently inside its own virtual environment.
- The web shell can use fixtures/mocks while the API is unfinished. The optimizer can run locally without Node or AWS.
- Local health endpoints are scaffold proofs only. They do not prove Cognito, DynamoDB, S3, Step Functions, Bedrock or AWS deployment.

**Exit:** a clean clone can install npm workspaces; web and Node API start locally; Python optimizer starts in its virtual environment; health endpoints respond; each owner has a reproducible starting point.

### Checkpoint 2 — Independently testable vertical components

- Mann: event-scoped persistence, S3 upload path, role checks and API contract tests.
- Laksh: guest import review UI, venue editing, seating view, locks and responsive states using fixtures.
- Gandharva: capacity, family/couple, dietary, lock and spatial constraints with repeatable tests.

**Exit condition:** each owner demonstrates a testable artifact with documented limitations. No one waits for perfect polish.

### Checkpoint 3 — First local end-to-end slice

- Import synthetic guest data through the agreed path or a clearly labelled local fixture path.
- Persist guests and venue in the selected store.
- Start optimization from Node and receive a structured proposal from Python.
- Render proposal in the frontend and allow review.
- Validate assignment uniqueness and table capacities.

**Exit condition:** one complete local path works from guest data and venue through optimization to a visible proposed seating plan.

### Checkpoint 4 — AWS-backed end-to-end slice

- Demonstrate Cognito-authenticated owner access.
- Upload CSV to S3 and process it through Lambda into DynamoDB.
- Start Step Functions from Node and show the actual workflow stages.
- Invoke the Python optimizer through the selected adapter and persist a draft result.
- Display optimization status/result in the frontend.
- Confirm CloudWatch logs and failure visibility.

**Exit condition:** a deployed AWS-backed path works from a clean browser/session and can be repeated without manually editing database records.

### Checkpoint 5 — Differentiators integrated

- Bedrock interprets a natural-language instruction into a preview; owner approves it.
- Approved constraint is included in a subsequent optimization request.
- 2D and 3D views reflect the same venue layout and assignment state.
- Coordinator role restrictions are enforced by the backend.
- Guest lookup reads only the published assignment.
- Export workflow produces the agreed outputs.

**Exit condition:** the Tier 2 experience is demonstrable and all displayed behavior matches the real implementation.

### Checkpoint 6 — Release candidate and demo freeze

- Stop adding features; only fix release-blocking defects and high-value polish.
- Run the core demo from a clean browser/session and deployed environment.
- Verify the seeded guest dataset, venue, constraints and optimization result are deterministic/reproducible enough for the demo.
- Test the most likely failure points: invalid CSV, optimizer failure, duplicate workflow start, missing assignment, table capacity violation, revoked coordinator, invalid guest lookup token, and stale published revision.
- Verify every visible control in the demo works.
- Verify AWS claims against actual deployed service configuration and logs.
- Prepare a backup recording and seeded fallback scenario; clearly distinguish a fallback fixture from a live workflow.

**Exit condition:** stable release build, repeatable demo, no misleading claims, and all three owners sign off.

### Integration rules

- Do not leave integration until the final hours.
- Keep frontend mocks and optimizer fixtures aligned to the shared contracts.
- If an upstream component is late, use the committed fixture; do not silently invent a new interface.
- A contract change requires updated schemas, fixtures, tests and documentation.
- Keep the first end-to-end path small, then layer the differentiators on top.
- Reserve explicit time for deployment, end-to-end QA, video capture and submission.

---

## 17. Core demo story

The demo should tell one coherent story, not tour every screen. Use a realistic synthetic wedding with 400–500 guests, a visually distinctive indoor or outdoor venue, and a deliberately chosen set of constraints that makes the optimizer's value visible.

### Suggested walkthrough

1. **Problem and setup:** Introduce the challenge of seating hundreds of guests while respecting relationships and venue geometry.
2. **Import:** Owner signs in through Cognito and uploads the guest CSV; show S3 upload and successful Lambda/DynamoDB import result.
3. **Venue:** Open a prepared venue template, make a visible edit in the React Konva 2D canvas, then switch to the synchronized 3D walkthrough.
4. **Constraints:** Select a seating preset and enter a natural-language instruction (for example: keep two related family groups near one another and place elderly guests close to the entrance).
5. **AI preview:** Show Bedrock's structured interpretation; edit/approve it. Explain that AI interprets intent, not assignments.
6. **Optimization:** Start optimization. Show Step Functions execution stages and the Python optimizer producing a proposal.
7. **Result:** Return to the seating plan; show family grouping, spatial placement, capacity, explanations and changed assignments.
8. **Human control:** Move or lock a guest/group, re-optimize remaining seats and show that locked assignments remain fixed.
9. **Publish and guest experience:** Owner publishes; guest scans QR/opens link, enters invitation code and finds their table/seat with simplified directions.
10. **Close:** State the concrete benefit: a complex seating workflow becomes editable, explainable and usable by organizers and guests.

Do not attempt to show every feature if doing so makes the video rushed. The 3D walkthrough, AI preview and AWS-backed optimization are the key differentiators; the core import-to-published-plan workflow must remain intact.

### Three-minute video structure

The internal playbook uses a maximum three-minute structure; confirm the final event submission instructions before recording.

| Time | Content | Purpose |
|---|---|---|
| 0:00–0:20 | Problem and target user | Make the pain immediately understandable |
| 0:20–0:40 | Product and differentiator | Establish why this is more than a seating spreadsheet |
| 0:40–2:10 | Working end-to-end walkthrough | Prove the product creates a useful result |
| 2:10–2:40 | AWS architecture in context | Show AWS services doing real work in the workflow |
| 2:40–2:55 | Outcome and closing | Leave one memorable takeaway |

Use the actual integrated application. A scripted demo scenario and synthetic data are acceptable when labelled as such. Never claim mocked behavior is live, claim unmeasured performance, or show a service in the video that is not integrated.

---

## 18. Quality, evaluation and acceptance criteria

### Product acceptance

- Owner can sign in and access only their event.
- Coordinator invitation and role restrictions work through backend authorization.
- Guest CSV can be uploaded, validated and imported; row-level failures are visible.
- A realistic synthetic guest dataset of approximately 400–500 guests is supported by the demo workflow.
- Venue templates and blank canvas can be edited.
- Venue objects, tables and chairs share a canonical coordinate model.
- 2D and 3D views render the same venue state.
- Optimizer respects table capacity, unique assignments, locks and encoded hard constraints.
- Family splitting and couple/guardian preservation are demonstrated with representative fixtures.
- Spatial constraints influence seating output, not merely the visual background.
- Optimizer returns structured explanations/violations and does not directly publish.
- AI constraint interpretation is previewed and approved before activation.
- Manual edits and targeted re-optimization work without silently reshuffling unrelated/locked assignments.
- Draft/review/publish/revision flow works; published revisions are immutable.
- Guest lookup exposes only permitted assignment data and requires an invitation-specific secret/token.
- Required PDF/CSV exports are generated from the correct draft or published version.
- Last-minute changes can be represented and a targeted revision proposed.

### AWS acceptance

- Cognito authenticates owner/coordinator users.
- Node verifies tokens and enforces event roles.
- DynamoDB persists the canonical event data and seating workflow state.
- S3 stores CSV uploads and generated exports.
- Lambda performs actual ingestion/workflow tasks.
- Step Functions orchestrates the optimization pipeline and exposes execution status.
- Python optimizer is invoked through the workflow and does not directly mutate application storage.
- Bedrock is used for actual constraint interpretation when that feature is shown.
- CloudWatch contains useful logs for key workflow stages and failures.
- The deployed frontend reaches the deployed backend and all service integrations are verified.

### Reliability and release acceptance

- One complete demo path runs without manually editing database records mid-demo.
- Errors are visible and actionable; no silent success when a workflow fails.
- Retries are bounded and idempotency prevents duplicate import/optimization effects.
- No secrets or real guest data are committed.
- README explains setup, architecture, AWS services, environment variables, demo steps and limitations.
- Clean clone/setup and release-build checks pass.

---

## 19. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Scope expands into a full wedding SaaS | Protect the single-event seating workflow; use tier sequence and ROI test |
| 2D and 3D drift apart | One canonical geometry schema; shared fixtures and synchronization test from the start |
| Optimizer and frontend invent incompatible models | Freeze shared schemas and JSON fixtures before parallel implementation |
| Optimizer returns invalid or duplicate assignments | Validate output in workflow before persisting; test uniqueness, capacity and locks |
| AI hallucinates guest/location references | Validate every ID against event data; preview/confirm; clarify ambiguity |
| Soft preferences conflict | Weight/compromise soft constraints and explain; never silently relax hard constraints |
| Family splitting separates critical relationships | Explicit couple/guardian relationships and hard-constraint tests |
| Venue changes invalidate assignments | Preserve plan, detect impact, offer proposed re-optimization and require approval |
| AWS configuration consumes hackathon time | Deploy a minimal AWS path at C0/C1; verify account, region, quotas and service availability early |
| Step Functions / Lambda / optimizer integration fails | Build a thin end-to-end orchestration spike early; bounded payloads/timeouts; clear status and failure handling |
| Lambda runtime/dependency or API integration constraints | Verify runtime, package, quota and workflow behavior when implementation begins |
| Bedrock model access/quota unavailable | Verify model access and invoke test early; if fallback fixture is used, label it and do not claim live AI |
| Public guest lookup leaks guest data | Invitation-specific token/code, rate limits, minimal payload, generic errors, no private fields |
| Coordinator over-permission | Backend authorization tests for every restricted action; revoke access centrally |
| Last-minute changes destabilize published plan | Immutable published revisions; changes produce draft proposals and owner approval |
| Demo relies on fragile live dependencies | Seeded synthetic dataset, repeatable scenario, backup recording; label fallback data honestly |
| 3D polish consumes all frontend time | Deliver a functional walkthrough early; add selected realism after 2D/3D sync works |
| Secrets or personal data enter Git | `.gitignore`, `.env.example`, least-privilege IAM, synthetic data only |

---

## 20. Feature prioritization and freeze policy

The judging dimensions identified in the team playbook are idea and impact, built on AWS, design and usability, execution, and demo video. The team playbook is an interpretation of the published dimensions, not an official weighting breakdown. Do not invent weights or assume equal weighting.

For each proposed feature/improvement, ask:
1. Which judging dimension does it improve?
2. What visible or verifiable evidence will judges see?
3. How much does it improve user value or product credibility?
4. How long will implementation, integration, testing and demonstration take?
5. What existing behavior could it break?

Suggested comparison formula:

`Feature ROI = (User impact + Rubric leverage + Demo visibility + Differentiation + Confidence of delivery) ÷ Estimated hours`

Score factors from 1–5 as a planning aid, not a prediction of judging results. Estimate total effort, including integration and demo preparation.

### Priority order when trade-offs are close

1. Fix a broken/unreliable core workflow.
2. Remove major user confusion.
3. Improve visible proof of the product's core outcome.
4. Deliver the committed Tier 2 differentiators.
5. Add high-confidence Tier 3 explanation/visual polish.
6. Improve meaningful AWS integration and observability.
7. Polish secondary details.

### Feature freeze

Stop adding features when the core demo path is unreliable, a new feature cannot be integrated and tested before submission, remaining time is needed for deployment/QA/video, or the feature adds complexity without clear user/judging value. At freeze, focus on reliability, visual consistency, realistic demo data, AWS proof, documentation and recording.

Do not sacrifice a stable end-to-end product path for an unintegrated feature with uncertain payoff.

---

## 21. Decisions log

### Locked / agreed

- Product name: ShaadiSe .
- One event at a time; no multi-function wedding management suite.
- Product ambition: full-product experience, not production-scale completeness.
- Target demo: approximately 400–500 guests.
- Indoor/outdoor venue support; 3–5 editable templates plus blank canvas.
- Guest CSV import plus manual entry/editing; mandatory relationship and dietary dimensions.
- Family splitting with preservation of couples/guardians and nearby split tables.
- Configurable seating presets and hard/soft priority model.
- Manual moves, swaps, locks and targeted re-optimization.
- Spatially aware optimizer; table placement and guest assignment are separate.
- Venue change preserves current seating and offers re-optimization rather than silently rearranging.
- 2D editor: React Konva.
- 3D: immersive walkthrough with selected realistic visual elements; Three.js + React Three Fiber selected direction.
- 2D/3D share one canonical venue model.
- AI flow: Interpret → Preview → Confirm → Optimize; LLM does not assign seats.
- Guest lookup through QR/shareable link; no guest account; own assignment by default.
- Draft → Review → Published → Revision; published plan immutable; rollback creates a new revision.
- Coordinator permissions as defined in Section 10.
- Invitation-only coordinator provisioning through Cognito.
- Three export types/formats as defined in Tier 1.
- Last-minute guest additions/cancellations/changes with targeted re-optimization and owner approval before publishing.
- Three-tier delivery sequence is a commitment, not an optional/stretch list.
- Team: Mann (platform/AWS/backend), Laksh (frontend/UX/2D/3D), Gandharva (Python optimizer/AI constraint intelligence).
- React + TypeScript frontend; Node.js + TypeScript backend; Python + FastAPI optimizer.
- Monorepo.
- React Konva 2D venue editor is implemented in the frontend workstream; full release QA and completion of the broader venue workflow remain.
- Cognito, DynamoDB, S3, Lambda and Step Functions are core AWS architecture components; Step Functions orchestrates seating optimization.
- Node remains the application backend; Python optimizer does not directly write application data.

### Frozen implementation baseline

The following choices were reviewed by the team and are frozen directions, not options for each workstream to replace independently:

- **Monorepo:** npm 11.21.3 workspaces; `apps/web`, `apps/api`, `packages/contracts`; one root `package-lock.json`.
- **JavaScript runtime:** Node.js 26.14.0 LTS; AWS Lambda runtime `nodejs26.x`.
- **Frontend:** React 19.3.1 + TypeScript 7.0.2 + Vite 8.4.4.
- **2D editor:** React Konva 19.3.2 + Konva 10.14.0.
- **3D:** Three.js 0.187.0 + React Three Fiber 9.8.2 + Drei 10.7.9.
- **API:** Hono 5.0.3; `@hono/node-server` 2.1.13 locally; `@hono/aws-lambda` 1.0.3 on Lambda.
- **Optimizer:** Python 3.14 + FastAPI 0.168.1 + Uvicorn 0.58.0 + Mangum 0.22.0; AWS Lambda runtime `python3.14`.
- **Contracts:** JSON Schema Draft 2020-12 under `packages/contracts/schemas/` is the canonical shared definition.
- **Coordinates:** metres, top-left origin, +X right, +Y down, clockwise `rotationDegrees` from +X; Three.js maps `(x,y)` to `(x,0,y)`.
- **Deployment architecture:** Architecture A — Amplify Hosting → API Gateway HTTP API → Node.js Lambda; Step Functions Standard orchestrates optimizer Lambda tasks.
- **Persistence boundary:** Python optimizer returns proposals only. Node-owned workflow logic validates and persists; Python has no DynamoDB write access.
- **Path ownership:** Laksh owns `apps/web/**`; Mann owns `apps/api/**`, `infrastructure/**`, root tooling and contract stewardship; Gandharva owns `services/optimizer/**`.
- **AWS Phase 1 closeout ownership (19 Dec 2026):** Mann owns Cognito/API Gateway/Node route verification and Node-side event, snapshot, run and proposal persistence. Gandharva owns Python optimizer and Step Functions verification, including S3 snapshot compatibility, 400–500 guest workflow tests, result-schema/constraint checks and CloudWatch evidence. They jointly run the full Node → S3 → Step Functions → optimizer → DynamoDB acceptance test. Laksh continues frontend delivery and coordinates the production API handoff. Gandharva has a working scoped AWS IAM role; do not share root credentials or access keys.

### Implementation work under the frozen baseline

These are engineering tasks, not undecided architecture alternatives:

- Generate/commit the root npm lockfile after the first clean `npm install`.
- Implement JSON Schema runtime validation, TypeScript types and Node/Python parity tests.
- Derive DynamoDB keys/indexes from actual query patterns before provisioning.
- Choose and benchmark the deterministic optimizer algorithm against the frozen constraints and 400–500 guest target.
- Implement AWS account/region setup, least-privilege IAM, quotas, budget/credit guardrails and Bedrock model access.
- Implement Step Functions retries, timeouts, idempotency and the exact Node-owned proposal-persistence task.
- Implement guest lookup token format, expiry, revocation and rate limits.
- Implement infrastructure-as-code and verify deployed paths under Architecture A.
- Build feature-specific details inside the frozen workflows; a material change to a shared contract or frozen baseline must be reviewed before code is changed.


### Change control

This document is the project source of truth. Any material change to a locked decision must include:
- What is changing and why.
- Which product behavior or contract is affected.
- Which workstreams and integrations are affected.
- Time/deployment/demo risk.
- Replacement acceptance criteria.

Do not silently change scope, shared schemas, service responsibilities or ownership.

---

## 22. Operating rules

1. Build and deploy a thin end-to-end path early.
2. Keep the central user journey visible in every scope decision.
3. AWS services must perform real product work and have demo proof.
4. Do not add AWS services solely to increase service count.
5. Freeze contracts before parallel implementation.
6. Keep the optimizer deterministic and independently testable; AI proposes constraints, not seat assignments.
7. Preserve human approval for publication, AI constraints and post-publication changes.
8. Keep one canonical venue model across 2D, 3D and optimization.
9. Keep published plans immutable and preserve revision history.
10. Use synthetic demo data; never commit real guest personal information.
11. Label simulations, fixtures and fallbacks honestly.
12. Never claim unimplemented integrations, validated performance or safety certification.
13. Prioritize a coherent, polished, repeatable demo over invisible edge-case coverage.
14. Integrate continuously; no final-night mega-merge.
15. Treat this document as the source of truth and update the decisions log when material decisions change.

**Immediate next step:** Close the AWS Phase 1 acceptance gate described in `docs/AWS_PHASE1_HANDOFF.md`: Mann verifies real Cognito-authenticated event creation, Node-triggered workflow execution and proposal persistence; Gandharva verifies the deployed S3/Step Functions/optimizer workflow at 400–500 guests and documents result/CloudWatch evidence. The team then runs one joint end-to-end acceptance test. Do not claim Phase 1 fully integrated until that test passes.
