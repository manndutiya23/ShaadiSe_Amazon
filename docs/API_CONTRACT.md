# ShaadiSe — API Contract

**Status:** Frozen v1 route and interface baseline for implementation. Canonical JSON Schemas live in `packages/contracts/schemas/`. Runtime validation and cross-language contract tests are implemented incrementally; no workstream may invent competing field names or routes.

## Conventions

- JSON over HTTPS through API Gateway HTTP API → Hono 5 on Node.js 26 Lambda.
- Local API uses `@hono/node-server`; Lambda uses `@hono/aws-lambda`.
- IDs are UUID strings wherever canonical schemas declare `format: "uuid"`.
- Timestamps are ISO 8601 date-time strings.
- Every protected resource is event-scoped; verify membership and role on every request. Coordinator membership with `status=revoked` is denied immediately; legacy role-only membership rows remain active until an explicit revocation writes `status=revoked`.
- Venue geometry uses metres, top-left origin, +X right, +Y down; `rotationDegrees` is clockwise from +X.
- The Three.js floor-plane adapter maps canonical `(x,y)` to world `(x,0,y)`, with rotation about world +Y of `-rotationDegrees` (renderer-only; payloads are unchanged).
- Version optimizer and API payloads where compatibility matters.
- Keep request/response examples in committed fixtures; fixture coverage is incomplete.
- Never expose stack traces, credentials, tokens or raw AWS messages.
- Guest records use `ageGroup` only (`child | adult | elderly`). Do not collect, import or store numeric `age`.

## Error convention

```json
{
  "error": { "code": "VALIDATION_ERROR", "message": "The request contains invalid fields.", "details": [] },
  "requestId": "example-request-id"
}
```

Optimization start returns `202 Accepted` with an `optimizationRunId`, status and status URL. The frontend polls status; do not hold HTTP open for the entire optimization.

## Frozen v1 endpoints

| Method | Path | Authorization | Purpose |
|---|---|---|---|
| GET | `/health` | Minimal public | Health |
| PUT | `/events/{eventId}` | Owner | Create an event record using the authenticated Cognito subject |
| GET | `/events/{eventId}` | Owner/coordinator | Read event metadata |
| POST | `/events/{eventId}/coordinator-invitations` | Owner | Invite coordinator |
| GET | `/me/events` | Cognito user | Discover owned events and active coordinator events; includes a coordinator-membership-history marker to distinguish revoked coordinators from new owners |
| GET | `/events/{eventId}/members` | Owner | List coordinator memberships |
| DELETE | `/events/{eventId}/members/{membershipId}` | Owner | Revoke |
| GET | `/events/{eventId}/guests` | Owner/coordinator | Guest list |
| POST/PATCH/DELETE | `/events/{eventId}/guests[/{guestId}]` | Owner | Guest management |
| POST | `/events/{eventId}/imports` | Owner | Create S3 upload |
| GET | `/events/{eventId}/imports/{importId}` | Owner | Import status/errors |
| GET/PUT | `/events/{eventId}/venue` | Owner/coordinator | Venue read/update |
| GET/POST/PATCH | `/events/{eventId}/constraints[/{constraintId}]` | Owner/coordinator | Constraints |
| POST | `/events/{eventId}/ai/interpret-constraint` | Owner/coordinator | Groq-backed structured preview |
| POST | `/events/{eventId}/optimizations` | Owner/coordinator | Start Step Functions |
| GET | `/events/{eventId}/optimizations/{runId}` | Owner/coordinator | Status/result |
| GET/POST | `/events/{eventId}/seating/draft` | Owner/coordinator | Read or create a draft from a completed optimizer proposal/current published snapshot |
| PATCH | `/events/{eventId}/seating/assignments` | Owner/coordinator | Move/swap guests, move family groups, unassign, lock/unlock |
| POST | `/events/{eventId}/seating/validate` | Owner/coordinator | Review validation |
| POST | `/events/{eventId}/seating/reopen` | Owner/coordinator | Reopen review or recover interrupted publication |
| POST | `/events/{eventId}/seating/publish` | Owner | Publish immutable revision |
| GET | `/events/{eventId}/revisions` | Owner | List revision history |
| GET | `/events/{eventId}/revisions/{revisionId}` | Owner | Read immutable revision snapshot |
| POST | `/events/{eventId}/revisions/{revisionId}/rollback` | Owner | Create revision from snapshot |
| POST | `/guest-lookup` | Public/rate-limited | Resolve an invitation secret against the current published seating plan |
| GET/POST | `/events/{eventId}/guest-invitations` | Owner | List or issue one-time QR-ready guest links |
| DELETE | `/events/{eventId}/guests/{guestId}/guest-invitation` | Owner | Revoke a guest's current link |
| GET/PUT | `/events/{eventId}/guest-lookup/settings` | Owner | Read/update table-companion visibility |
| GET | `/events/{eventId}/exports/source?source=published\|review\|draft` | Owner/coordinator | Load a consistent persisted revision for export generation |
| POST | `/events/{eventId}/exports` | Owner/coordinator | Reserve an export manifest and short-lived S3 upload URL |
| POST | `/events/{eventId}/exports/{exportId}` | Owner/coordinator | Verify uploaded S3 object and finalize manifest (`{ "action": "complete" }`) |
| GET | `/events/{eventId}/exports` | Owner/coordinator | List stored exports |
| GET | `/events/{eventId}/exports/{exportId}` | Owner/coordinator | Create a short-lived signed download URL |

The event creation route is an implementation addition: the caller supplies a UUID and venue ID, while Node derives `ownerCognitoSub` from the API Gateway-validated Cognito JWT. On creation, the API writes the `EVENT#{eventId}/META` record and an owner-discovery pointer at `USER#{ownerCognitoSub}/EVENT#{eventId}` in one DynamoDB transaction. Re-reading an existing owner event through the idempotent PUT route backfills this pointer for events created before owner discovery was added.

`GET /me/events` returns `{ events: [{ eventId, name?, venueId, role: "owner" | "coordinator" }], hasMembershipHistory }`. The endpoint queries only the signed-in user's `USER#{sub}` partition and verifies every returned event against its authoritative event metadata or active membership record. `hasMembershipHistory` refers specifically to coordinator membership history, including revoked memberships; an owner event alone does not set it. This lets the browser distinguish an owner with no events from a coordinator whose access has been revoked.

The method/path families above are the frozen product API surface. Exact request/response fields are governed by canonical schemas and examples/fixtures added during implementation; do not invent payloads where no fixture/schema exists yet.

## Export generation and storage contract

The export source endpoint is `GET /events/{eventId}/exports/source?source=published|review|draft`; an optional `revisionId` selects a specific published/superseded revision. Draft and review exports must target the currently active draft pointer. The endpoint reads the revision, its revision-scoped assignments, active guests and venue in one server-side source load. It rejects inconsistent assignments and refuses to combine a revision with a different venue geometry version. The response includes only guest identity/name/family group, assignment fields and venue geometry needed for exports; dietary preferences, accessibility details and private notes are excluded.

The web client generates three products from this source: a visual venue seating-chart PDF; an alphabetical guest list PDF/CSV; and a table-wise guest list PDF/CSV. Every output includes the server-generated `sourceStamp` (published revision or explicit DRAFT warning). Venue charts are PDF-only. The source revision ID and version are sent back when reserving the upload, so a stale draft cannot be mislabeled as the current draft.

`POST /events/{eventId}/exports` accepts the canonical `export-create-request.schema.json`. It creates an event-scoped `EXPORT#{exportId}` manifest with `status=pending_upload` and returns a short-lived S3 PUT URL. The browser uploads the generated bytes directly to the private application bucket using the exact returned headers, including content type, object tag and SHA-256/export/event metadata. The file is limited to 20 MiB. Then call `POST /events/{eventId}/exports/{exportId}` with `{"action":"complete"}`. The pre-signed PUT also binds S3's native `x-amz-checksum-sha256` header. The API uses `HeadObject` with checksum mode enabled to verify the native S3 SHA-256 checksum, declared size, content type and export/event metadata before changing the manifest to `ready`; it requires an S3 VersionId and pins subsequent downloads to that exact object version. Reusing an unexpired upload URL cannot change the object version already referenced by a ready manifest. Repeating completion is idempotent.

`GET /events/{eventId}/exports` lists active manifests without exposing object keys. `GET /events/{eventId}/exports/{exportId}` returns a short-lived signed GET URL only for a ready, unexpired export. All routes require owner or coordinator membership. S3 objects remain private, are encrypted and versioned with the existing application bucket, and carry the `shaadise-kind=generated-export` tag. Current export objects expire after 90 days; old object versions expire after 90 noncurrent days. DynamoDB export manifests use the table's existing `expiresAt` TTL. Do not make the bucket or export objects public.

## Guest CSV import contract

`POST /events/{eventId}/imports` is owner-only and accepts:

```json
{
  "fileName": "guests.csv",
  "sizeBytes": 18432,
  "headers": [
    "Full name",
    "Age group",
    "Family group",
    "Relationship to couple",
    "Dietary preference"
  ],
  "columnMapping": [
    "fullName",
    "ageGroup",
    "familyGroupId",
    "relationshipToCouple",
    "dietaryPreference"
  ],
  "skipDuplicates": true
}
```

`headers` and `columnMapping` are optional; when no mapping is provided, the ingestion Lambda auto-maps recognised aliases. When supplied, mapping length must equal header count and each canonical field can be mapped only once. Supported import fields are `fullName`, `ageGroup`, `familyGroupId`, `relationshipToCouple`, `relationshipToGuests`, `dietaryPreference`, accessibility flags/notes, `isVip`, `notes`, `status` and the legacy frontend-only `gender` proposal (warned and not persisted). Required fields remain governed by the canonical Guest schema. Numeric age is never accepted.

The response contains `importId`, `statusUrl`, and an `upload` object with `method: "PUT"`, a short-lived presigned URL, required `Content-Type: text/csv` and `x-amz-tagging: shaadise-kind=guest-import-upload` headers, and expiry. Upload the raw CSV bytes directly to S3 using PUT; do not send the file through the Node API. The URL is valid for 10 minutes and binds the declared Content-Length and content type. Maximum size is 2 MiB; maximum row count is 2,000.

The optional `Idempotency-Key` request header (1–128 characters) makes an identical create request resolve to the same Import record. Reusing the same key for different metadata returns `409 IDEMPOTENCY_CONFLICT`.

S3 `ObjectCreated:Put` invokes the CSV-ingestion Lambda. Import statuses are `pending_upload`, `processing`, `completed`, `completed_with_issues` and `failed`. Possible duplicates are detected by normalized full name plus family group; by default they are skipped and reported, never silently merged. Invalid rows are reported and not written. Rows that reference other guests use `Name|relationship;Other Name|relationship` pairs or a JSON array of objects with `fullName` and `relationship`; ambiguous or missing references are errors. The backend import is append-only and does not replace the existing guest list.

`GET /events/{eventId}/imports/{importId}` is owner-only. It returns import status/counts and, after processing, the row-level result object with each row's line number, status (`imported`, `skipped_duplicate` or `error`), errors, warnings and optional duplicate reference. Raw CSV cells and guest names are not copied into the result report or CloudWatch logs. The original CSV and result JSON remain private S3 objects under `events/{eventId}/imports/{importId}/`. Tagged source CSV versions expire after 30 days through the bucket lifecycle rule; result JSON is retained separately.

## Seating draft and manual-edit contract

`POST /events/{eventId}/seating/draft` accepts an optional `optimizationRunId`. When supplied, the API applies that event's completed optimizer proposal. Without it, a new draft starts from the current published snapshot, or empty when no published revision exists. Only one active draft is allowed per event; a repeated request for the same optimizer run returns its active draft. To apply a new optimizer proposal over an existing editable/review draft, send `replaceDraftRevisionId` and `expectedDraftVersion` together with `optimizationRunId`. The old draft is marked `abandoned`, its draft rows are cleaned up, and the replacement draft plus active pointer are committed together. Replacements require the exact current ID/version; there is no implicit overwrite. Optimizer proposals record the seating revision ID/version used to build their input; applying a proposal against a changed draft or a superseded published revision returns `409 OPTIMIZER_PROPOSAL_STALE` rather than overwriting newer work. When a draft is based on the current published revision (including when applying an optimizer proposal), its family-group and table locks are carried forward. The route returns the draft revision and assignments.

`GET /events/{eventId}/seating/draft` returns the active draft, assignments, revision locks and effective locked guest IDs. A missing draft returns `draft: null` and an empty assignment list.

`PATCH /events/{eventId}/seating/assignments` requires `revisionId`, `expectedVersion` and 1–50 operations. Supported operation types are `move_guest`, `swap_guests`, `move_family_group`, `unassign_guest`, `set_guest_lock`, `set_family_group_lock` and `set_table_lock`. Manual moves use `source: "manual"` and do not silently lock a guest. Moving or unassigning a locked guest/family/table requires the operation's explicit `overrideLocks: true`. Every edit rechecks guest/table/chair references, duplicate guest/chair assignment and table capacity before an optimistic DynamoDB transaction. Stale versions return `409 DRAFT_VERSION_CONFLICT`; batches exceeding the 100-action DynamoDB transaction limit are rejected rather than partially applied.

Draft assignments are stored under revision-scoped keys: `ASSIGNMENT#DRAFT#<revisionId>#<guestId>`. `SEATING#STATE` stores the active draft/current published pointers and an optimistic version. Assignment rows are staged before the draft pointer is activated; a failed pointer compare-and-swap triggers cleanup of the staged rows.

## Review, publication and revision-history contract

`POST /events/{eventId}/seating/validate` requires the draft `expectedVersion`. It checks assignment uniqueness and references, capacity, chair availability, active/cancelled guest status, coverage of every active guest, venue geometry freshness, supported social constraints and venue landmarks/activity areas represented in the model. Constraint subjects or spatial requirements that cannot be certified from the saved model are surfaced as blockers for `must` priority or warnings for preferences. Accessibility needs always require private manual operational confirmation; a valid report does not certify an accessible route. A zero-blocker report moves the revision to `review`; otherwise it stays editable in `draft`. The report is stored on the revision with a version increment.

`POST /events/{eventId}/seating/reopen` requires `expectedVersion` and reopens a reviewed draft. It also recovers a revision left in transient `publishing` status after an interrupted publish attempt: partial staged immutable assignment rows are cleaned before the draft becomes editable again.

`POST /events/{eventId}/seating/publish` is owner-only and requires `revisionId` plus `expectedVersion`. Publication requires a reviewed report with zero blockers and a venue geometry version that still matches the reviewed version. If the report contains warnings, the owner must send `acknowledgeWarnings: true`; the revision records the acknowledging Cognito subject and timestamp. The API first changes the revision to `publishing` to freeze it, stages the immutable assignment snapshot under `ASSIGNMENT#<revisionId>#<guestId>`, then uses a conditional DynamoDB transaction to publish the revision, clear the active-draft pointer, supersede the prior published revision metadata and move the current-published pointer. The final transaction also checks the current venue geometry version. Previous revision assignment rows are never modified. Repeating a successful publish request is idempotent. If staging or the final transaction fails, the previous published pointer remains active; reopen and revalidate before retrying.

`POST /events/{eventId}/revisions/{revisionId}/rollback` is owner-only. It requires a previously published or superseded revision and creates a new active draft with a new revision ID/number, copied assignments and applicable family/table locks. It never rewrites the source revision or its assignment snapshot. If an active draft exists, the request must explicitly supply `replaceDraftRevisionId` and `expectedDraftVersion`; the displaced draft becomes `abandoned`. The rollback draft uses the current venue geometry version and must pass review again before it can be published.

`GET /events/{eventId}/revisions` and `GET /events/{eventId}/revisions/{revisionId}` are owner-only. The detail route returns assignment snapshots only for published or superseded revisions; draft rows are not exposed as historical immutable snapshots.

## Guest lookup and QR invitation contract

`POST /events/{eventId}/guest-invitations` is owner-only. Omit `guestIds` to issue links for all active guests (up to 500); otherwise provide 1–500 unique guest IDs. `reissue: true` explicitly rotates already-active links. Existing, unexpired links are not rotated by default. The response includes each guest's display name and a one-time `guestLinkPath` (for example `/#/find?token=gst_…`), suitable as the payload for a QR code or shareable link. The token is in the URL fragment, so it is not sent with the initial page request or as a Referer. The web app must read the fragment, immediately remove it from browser history with `history.replaceState`, then submit the token in the `POST /guest-lookup` body. Render the QR locally from this path; do not send invitation secrets to an external QR service. The raw secret is returned only at issuance/reissue time and cannot be recovered later.

Invitation secrets contain 256 bits of random entropy. DynamoDB stores only SHA-256(secret), never the raw secret. Tokens expire after 365 days by default (configurable from 30–730 days with `SHAADISE_GUEST_LOOKUP_TTL_DAYS`); the top-level DynamoDB `expiresAt` attribute enables TTL cleanup, while API code always checks expiry because TTL deletion is asynchronous. Each guest has a current invitation pointer. Reissue atomically writes the new token record and moves the pointer; the previous token immediately stops resolving. The owner can revoke the current link with `DELETE /events/{eventId}/guests/{guestId}/guest-invitation`. Cancelled guests cannot resolve a link even if an invitation record remains.

`GET /events/{eventId}/guest-invitations` lists invitation status and expiry only; it never returns token hashes or raw secrets. `GET/PUT /events/{eventId}/guest-lookup/settings` controls `showTableCompanions`, which defaults to `false`. When enabled, the guest response may include the names of people at the same table; no dietary, accessibility, relationship or private notes are returned.

Guests open the QR/share link in the web app. The token lives in the SPA hash query (`/#/find?token=…`), so it is not sent in the initial page request or as a Referer. The page removes it from browser history, then submits the invitation token to `POST /guest-lookup` in a JSON body. The endpoint resolves only the current published revision via `SEATING#STATE.currentPublishedRevisionId`. Draft and review assignments are never guest-visible. The response contains only the guest's display name, table label, optional seat number, sanitized public venue objects and table/chair geometry for a simplified walking-route map, plus an approximate straight-line distance to the nearest entrance (when an entrance exists). Internal venue/table/chair IDs and guest data are never returned. That distance is not a walking route or accessibility guarantee; guests must follow venue signage. If venue geometry no longer matches the published revision, lookup fails closed rather than drawing directions against changed geometry; the event owner must review and publish an updated plan. Table companions are omitted unless the owner explicitly enables them.

Invalid, expired, revoked, cancelled-guest, unpublished and missing-assignment lookups return the same generic not-found response. The single public guest-lookup route is the only application route without Cognito JWT authorization and is throttled at 5 requests/second with a burst of 20. Responses are `Cache-Control: no-store` and `Referrer-Policy: no-referrer`. Never log the token or return a guest ID, token hash, dietary preference, accessibility detail or private note.

## Authorization

Cognito authenticates owner/coordinator. Node verifies JWT signature, issuer, audience/client, expiry and token use; derives the subject only from the verified API Gateway JWT; reads event ownership or the event-scoped membership row on every protected request. Explicitly revoked membership is denied immediately. A Cognito account can remain enabled after one event is revoked because it may still belong to other events.

| Capability | Owner | Coordinator |
|---|---|---|
| View event and guests | Yes | Yes |
| Create, edit or cancel guests; CSV import | Yes | No (existing API tests preserve owner-only mutations/import) |
| Edit venue | Yes | Yes |
| Edit constraints and seating drafts/assignments/locks | Yes | Yes |
| Run optimization and read exports | Yes | Yes |
| Publish, revisions and rollback | Yes | No |
| Invite/list/revoke coordinators | Yes | No |

Never trust client-supplied role/owner/event membership. Guest routes are separate and return minimal permitted data only. Accessibility/dietary/private notes never appear in guest lookup.

## Optimizer boundary

The optimizer receives a versioned request conforming to `optimization-request.schema.json`, including the guest projection, complete venue snapshot, active constraints and existing assignments. When a persisted seating draft or published revision exists, the AWS API rebuilds `existingAssignments` from DynamoDB and applies persisted family/table/guest locks; caller-supplied existing assignments are not authoritative. Optimization is rejected when the venue geometry version is stale, the seating pointer is invalid or a publication is in progress. It returns a result conforming to `optimization-result.schema.json`. Python validates shared JSON Schema, returns a proposal only and never writes DynamoDB or publishes. Workflow logic validates before persistence.

## Contract change protocol

A material contract change requires review by Mann and affected consumers. Update schema, fixtures, TypeScript types/validators, Python validation/tests and docs together. Prefer additive changes during implementation; call out breaking changes explicitly.


## AI constraint interpretation (Groq adapter)

POST /events/{eventId}/ai/interpret-constraint accepts an instruction, up to 10 conversation turns, and minimal guest/venue-object context. The instruction is limited to 1,000 characters; context is limited to 150 guests, 100 venue objects and a 48 KiB JSON body. The AWS composition requires a verified Cognito owner/coordinator membership. The local composition is intended only for local development.

The Node API calls Groq's OpenAI-compatible Chat Completions API using openai/gpt-oss-20b by default and strict JSON Schema output. The model returns at most five candidate rules with interpretation, ambiguity notes, referenced entity IDs and confidence. The API checks returned references against the supplied event context and omits candidates with unknown guest, family or venue-object references. The browser validates the candidates again against its current guest and venue state.

The model receives guest ID, display name, family group ID, age group, optional VIP flag, venue-object ID/type/label, the instruction and recent conversation turns. Private notes, dietary preferences and accessibility details are not sent. Requests requiring those unavailable details should produce a clarification instead of a guess. Guest display names are still sent to the external Groq service; use demo data unless the event owner has approved that processing.

This endpoint returns suggestions only. It does not write DynamoDB, approve rules, call the optimizer or publish seating. The current UI holds candidates for review; approved constraints remain in the existing browser-side store and are included as active constraints in the next optimizer request. DynamoDB-backed AI candidate/approval persistence remains a separate integration task because the current guest and venue editor services are still local.

Configure GROQ_API_KEY only in the Node API process environment for local development. The AWS Lambda uses the Terraform variable groq_api_key and GROQ_MODEL_ID. The variable is marked sensitive and the existing S3 Terraform state backend encrypts state at rest, but the key remains in Terraform state and Lambda configuration. Do not commit the value or share state access broadly. Replace this temporary environment-variable approach with a dedicated secret store before production deployment. Provider rate limits map to HTTP 429; provider/configuration failures return sanitized 502/503 errors.