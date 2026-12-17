# Shaadi Seating Solver — Project Brief

## Amazon Winter Hacks 2026 | Team Source of Truth

**Project:** ShaadiSe  
**Team:** Mann, Laksh, Gandharva  
**Hackathon window:** 17-20 December 2026 (72 hours)  
**Status:** Product direction, team ownership, and primary architecture agreed; implementation contract to be frozen at Checkpoint 0.  
**Document purpose:** Define the product promise, scope, workflows, AWS architecture, shared contracts, access boundaries, workstreams, integration checkpoints, demo, acceptance criteria, risks, and operating rules before parallel implementation.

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
- `age` and/or `ageGroup`
- `familyGroupId`
- `relationshipToCouple` (for example: bride's uncle, groom's friend, colleague)
- `relationshipToGuests` (links to other guests with a relationship label, for example spouse, parent, child, sibling)
- `dietaryPreference` (vegetarian, non-vegetarian, Jain, vegan)

These dimensions are distinct. Do not infer family membership from a relationship label, or infer dietary preference from family membership.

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
- Maintain a consistent world coordinate system and unit convention. Proposed convention: metres, origin at top-left of the venue's 2D plan, positive X to the right and positive Y downward. Confirm in Checkpoint 0 and use it everywhere.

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

**Proposed/selected stack:** Three.js with React Three Fiber.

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

### Locked technology and service decisions

| Layer | Technology / AWS service | Owner | Decision |
|---|---|---|---|
| Web application | React + TypeScript | Laksh | Selected |
| 2D venue editor | React Konva | Laksh | Locked |
| 3D walkthrough | Three.js + React Three Fiber | Laksh | Selected direction |
| Application backend | Node.js + TypeScript | Mann | Selected |
| Optimizer service | Python + FastAPI | Gandharva | Selected; Gandharva is comfortable with Python |
| Repository | Monorepo | All; Mann coordinates | Locked |
| Identity | Amazon Cognito User Pools | Mann | Locked |
| Primary database | Amazon DynamoDB | Mann | Selected |
| Object storage | Amazon S3 | Mann | Selected |
| Event-driven compute | AWS Lambda | Mann | Required architecture component |
| Workflow orchestration | AWS Step Functions | Mann | Locked for seating optimization |
| AI interpretation | Amazon Bedrock | Mann integrates; product behavior jointly defined | Selected |
| Frontend hosting | AWS Amplify Hosting | Mann | Proposed; verify deployment path/account/region |
| Node/Python service hosting | AWS App Runner | Mann | Proposed; verify current availability, quotas and region before committing |
| Logs/monitoring | Amazon CloudWatch | Mann | Selected |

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
Node.js + TypeScript application API (App Runner — proposed)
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
Python FastAPI optimizer (App Runner — proposed)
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
| App Runner | Hosts Node and Python services | Deployed frontend calls deployed API; optimizer endpoint is invoked |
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

Amplify Hosting and App Runner are the current proposed deployment choices, not a reason to block the project. During Checkpoint 0, verify service availability for the target AWS account/region, quotas, build/runtime support, networking between App Runner services and Lambda, Cognito configuration, Bedrock model access and budget/credits. If App Runner is unavailable or introduces disproportionate friction, choose a compatible AWS-hosted container option (for example ECS on Fargate) and record the decision. Do not silently change architecture or spend hours fighting a service limitation.

API Gateway is not required in the initial design because the Node application API is hosted as a service. Add it only if a concrete routing, auth, throttling or integration need justifies it; do not duplicate the API layer without purpose.

---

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
  age?: number;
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
}
```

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

Exact paths can be adjusted during Checkpoint 0, but request/response shapes and authorization rules must be frozen before parallel work.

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
└── package.json / workspace config
```

Exact workspace tooling (npm/pnpm/Turborepo or another familiar setup) is decided at Checkpoint 0. Prefer the tool the team can operate immediately; do not spend hackathon time evaluating monorepo frameworks.

### Git hygiene

- Keep one repository with clear ownership by directory/workstream.
- Use short-lived branches or PRs for significant changes; integrate frequently.