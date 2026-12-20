# Application API

**Owner:** Mann  
**Path ownership:** `apps/api/**`

## Frozen stack

- Node.js 26.14.0 + TypeScript 7.0.2
- Hono 5.0.3 for HTTP routes
- `@hono/node-server` 2.1.13 for the local Node server
- `@hono/aws-lambda` 1.0.3 for the Lambda handler
- AWS SDK for JavaScript v3 clients for DynamoDB, S3 and Step Functions
- API Gateway HTTP API → Node.js 26 Lambda in Architecture A

## Local commands

From repository root:

- `npm run dev:api` — local API at http://127.0.0.1:3000, including the C3 optimizer adapter.
- `npm run dev` — frontend + local API.
- `npm run test --workspace @shaadise/api` — health/error, local optimizer and AWS orchestration route tests.
- `npm run typecheck` and `npm run build` — JavaScript workspace checks.

Start the Python optimizer separately with the root `npm run dev:optimizer` command (activate the optimizer virtual environment first). The local Node adapter calls `OPTIMIZER_BASE_URL`, defaulting to `http://127.0.0.1:8000`.

## Local C3 optimization routes

The local server mounts:

- `POST /events/{eventId}/optimizations` — accepts an OptimizationRequest and returns `202 Accepted` with a run ID and status URL.
- `GET /events/{eventId}/optimizations/{runId}` — returns the in-memory run status and, when complete, the Python OptimizationResult.

The local adapter calls the optimizer's `POST /v1/optimize` endpoint. It checks event/venue identity on the request, verifies the optimizer response belongs to the requested event and run, and checks assignment uniqueness, active guest references, table/chair references, table capacity and preservation of valid existing guest/table/chair locks before exposing a proposal. It applies a bounded request timeout and returns sanitized failure details.

These routes and their in-memory run store are local C3 scaffolding only. They are composed by `src/local-app.ts`, which is used by `src/server.ts`.

## Production AWS routes

The production Lambda handler in `src/lambda.ts` uses `src/aws-app.ts`, not the local in-memory app. API Gateway's Cognito JWT authorizer validates the bearer token. The original API Gateway event is available to Hono routes, which derive the caller's `sub` from the verified JWT and resolve event ownership or coordinator membership in DynamoDB.

### Existing deployed event and optimization routes

These routes are deployed to `shaadise-api` from the Phase 1 release:

- `PUT /events/{eventId}` — owner creates an event record. The owner Cognito subject is taken from the verified JWT, never the request body. Repeating the same create request is safe.
- `GET /events/{eventId}` — owner/coordinator reads event metadata.
- `POST /events/{eventId}/optimizations` — validates the OptimizationRequest, checks event ownership and venue identity, writes a versioned snapshot to S3, records the run in DynamoDB, and starts Step Functions. Returns `202 Accepted`.
- `GET /events/{eventId}/optimizations/{runId}` — polls Step Functions. On success, the API reads the exact S3 snapshot version, verifies its checksum, validates the optimizer result and assignment invariants, and persists the proposal.

A real 10-guest Cognito → API Gateway → Node API → DynamoDB/S3 → Step Functions → Python optimizer flow completed on 19 Dec 2026. The proposal contained 10 assigned guests, 0 unassigned guests and 0 violations. This acceptance evidence applies to the event/optimization slice; it does not mean the new guest, venue or constraint routes have been deployed.

### Coordinator authentication on this feature branch

The feature branch adds owner-only `POST /events/{eventId}/coordinator-invitations`, `GET /events/{eventId}/members` and `DELETE /events/{eventId}/members/{membershipId}`, plus authenticated `GET /me/events`. New invitations use Cognito `AdminCreateUser`; the API role's admin permissions are scoped to the existing user pool. Membership and its strongly consistent user lookup mirror are written/revoked in one DynamoDB transaction. These changes are committed to the feature branch only and have not been applied to the deployed Lambda or IAM role.
### Persistent event-data routes on this feature branch

This feature branch adds the following AWS-backed routes. They are not deployed to AWS by this change:

- `GET /events/{eventId}/guests?limit=50&cursor=...` — owner/coordinator lists guests. Pages contain up to 100 guests and return an opaque `nextCursor`.
- `POST /events/{eventId}/guests` — owner creates a guest. The API generates the guest ID, event ID and timestamps; numeric age and undeclared fields are rejected.
- `PATCH /events/{eventId}/guests/{guestId}` — owner updates a guest with an optimistic `updatedAt` condition.
- `DELETE /events/{eventId}/guests/{guestId}` — owner cancels a guest by setting its canonical status to `cancelled`; it does not physically delete the record. This preserves references from existing relationships and seating history.
- `GET /events/{eventId}/venue` — owner/coordinator reads the event venue.
- `PUT /events/{eventId}/venue` — owner/coordinator creates or updates venue geometry in metres. A new venue starts at geometryVersion 1; each update must submit the next version. DynamoDB conditionally writes only if the previous version still matches, preventing stale overwrites. Objects referenced by existing constraints cannot be removed.
- `GET /events/{eventId}/constraints` — owner/coordinator lists all event constraints.
- `POST /events/{eventId}/constraints` — owner/coordinator creates a constraint after checking guest and venue-object references.
- `PATCH /events/{eventId}/constraints/{constraintId}` — owner/coordinator updates a constraint using an optimistic `updatedAt` condition.

Guest, venue and constraint writes validate the canonical schema fields and nested structures in `packages/contracts/schemas/`. Guest references are checked within the same event. Constraint priorities are `must`, `prefer` or `low`; supported statuses are `pending_approval`, `active`, `rejected` and `disabled`. An AI-sourced constraint cannot be created as active. A user must explicitly change its status through PATCH to approve it.

### Real CSV guest import pipeline on this feature branch

These routes and the ingestion handler are implemented on `feat/aws-persistent-event-data`; they are not deployed to AWS by this change:

- `POST /events/{eventId}/imports` — owner-only. Accepts `fileName`, `sizeBytes`, optional `headers` and `columnMapping`, and `skipDuplicates`. It creates an event-scoped Import record and returns a short-lived S3 `PUT` URL. An optional `Idempotency-Key` makes retries return the same import record.
- Browser uploads the CSV directly to the private S3 object using the returned URL and the exact `Content-Type: text/csv` header. The signed URL is bound to the declared Content-Length and expires after 10 minutes. The API request never carries the CSV bytes.
- S3 `ObjectCreated:Put` for `events/{eventId}/imports/{importId}/upload.csv` invokes the independent `shaadise-csv-ingestion` Lambda.
- `GET /events/{eventId}/imports/{importId}` — owner-only. It returns status and counts; after processing, it also returns the row-level result JSON read from private S3.

The ingestion handler enforces a 2 MiB file limit, 2,000-row limit and 64-column limit. It parses quoted CSV fields, checks required columns and values against the canonical Guest contract, rejects numeric age, validates age-group and dietary enums, validates optional accessibility/VIP/notes/status values, and reports possible duplicates rather than merging them silently. Duplicate detection uses normalized full name plus family group. The default is to skip possible duplicates, and skipped rows are included in the result.

Guest relationship references can be supplied in the optional `relationshipToGuests` mapping using `Name|relationship;Other Name|relationship` pairs or a JSON array of `{ "fullName": "...", "relationship": "..." }` objects. References are resolved against existing guests and this upload within the same event; ambiguous or missing names are reported as row errors.

Only valid rows are written as canonical Guest objects under `GUEST#{guestId}`. IDs are deterministic for an import ID and CSV row number, so an S3 retry does not create duplicate guest records. Row errors, warnings and per-row statuses are written to `result.json`; DynamoDB retains the status, counts, object key/version and processing metadata. Logs contain event/import identifiers and aggregate counts, never guest names or CSV row contents.

Import status transitions are `pending_upload` → `processing` → `completed`, `completed_with_issues` or `failed`. A completed-with-issues result can include imported, skipped-duplicate and invalid rows. The original uploaded CSV remains private and versioned, and its required S3 object tag selects a lifecycle rule that expires current and noncurrent source versions after 30 days. The row-result JSON is not subject to that source-upload retention rule.

The backend is append-only in this slice. It does not implement the frontend's current mock-only "replace guest list" mode. `gender` is a frontend-proposed field and is not in the canonical Guest schema; the importer reports a warning and does not persist it. The React guest service remains mock/local until the final frontend integration work.

Terraform on this branch adds S3 CORS for local development, the ingestion Lambda execution role/function, the S3 ObjectCreated notification, scoped DynamoDB permissions, a rate-limited public guest-lookup route, and a configurable exact-origin HTTP API CORS allowlist. It does not create another bucket or table. Do not apply Terraform or deploy until the consolidated validation stage after all AWS work is complete.

### Export generation and private S3 storage

The AWS API mounts `src/routes/aws-exports.ts` and `src/aws/aws-export-adapters.ts`:

- `GET /events/{eventId}/exports/source?source=published|review|draft` — owner/coordinator loads a consistent persisted source, optionally selecting a revision ID.
- `POST /events/{eventId}/exports` — reserves a manifest and returns a short-lived S3 PUT URL bound to content type, byte size and SHA-256 metadata.
- `POST /events/{eventId}/exports/{exportId}` with `{"action":"complete"}` — verifies the uploaded object using S3 HeadObject and marks the manifest ready.
- `GET /events/{eventId}/exports` — lists ready and pending exports.
- `GET /events/{eventId}/exports/{exportId}` — returns a short-lived signed download URL for a ready object.

The browser creates the visual PDF/CSV bytes from the API's persisted source: venue seating chart PDF, alphabetical guest list PDF/CSV and table-wise guest list PDF/CSV. Draft/review files carry an explicit DRAFT stamp; the API pins the source revision ID/version and rejects mismatched venue geometry or stale draft sources. Export payloads omit dietary/accessibility details and private notes.

Generated files are uploaded directly to the existing private, encrypted, versioned application bucket under `events/{eventId}/exports/{exportId}/`. The API verifies the declared size, content type, native S3 SHA-256 checksum and export/event metadata with `HeadObject`, then pins the ready manifest to the exact S3 VersionId before it becomes downloadable. S3 current objects expire after 90 days; noncurrent versions after 90 days. The existing DynamoDB `expiresAt` TTL cleans up expired manifests. No public bucket policy or extra bucket is created.

### Guest lookup and QR invitations

The production AWS API mounts `src/routes/aws-guest-lookup.ts` with `src/aws/aws-guest-lookup-adapters.ts`:

- `POST /events/{eventId}/guest-invitations` — owner issues one-time links for 1–500 active guests (or all active guests when `guestIds` is omitted). The response contains a QR-ready `guestLinkPath`; render the QR locally in the web app. Use `reissue: true` to rotate links that were already issued.
- `GET /events/{eventId}/guest-invitations` — owner lists link status/expiry without retrieving secrets.
- `DELETE /events/{eventId}/guests/{guestId}/guest-invitation` — owner revokes the current link.
- `GET/PUT /events/{eventId}/guest-lookup/settings` — owner controls table-companion visibility; disabled by default.
- `POST /guest-lookup` — public, rate-limited resolution against the current published seating revision only. Invitation tokens are sent in the JSON body, never in an API path.

Each invitation uses a 256-bit random secret. Only its SHA-256 hash is stored in DynamoDB. A per-guest pointer enables atomic reissue and immediate revocation; secrets expire after 365 days by default. Public responses contain the guest's own name, table/seat, sanitized venue objects and table/chair geometry for a simple route map, and an approximate straight-line distance to the nearest entrance when available. Table companions are included only when the owner enables them. Private guest fields are never returned.

The API Gateway configuration gives Cognito-free access only to the exact `POST /guest-lookup` route; all other application routes remain JWT-protected. Public lookup routes are throttled at 5 requests/second with burst 20. The QR should encode the returned `guestLinkPath` with the current web origin. The secret is carried in the URL fragment; the guest page should read it and immediately clear the fragment with `history.replaceState` before posting it to the API. Do not send invitation tokens to third-party QR services.

### AWS seating lifecycle

The feature-branch AWS API includes a persistent seating lifecycle in `src/routes/aws-seating.ts` and `src/aws/aws-seating-adapters.ts`:

- `GET/POST /events/{eventId}/seating/draft` reads the active draft or creates one from a completed optimizer proposal/current published snapshot. Applying a new proposal over an existing draft requires its exact ID/version; the displaced draft becomes abandoned.
- `PATCH /events/{eventId}/seating/assignments` applies manual moves, swaps, family-group moves, unassignment and guest/family/table locks with version-checked DynamoDB transactions.
- `POST /events/{eventId}/seating/validate` checks active guest coverage, duplicate assignments, table capacity, chair references, venue geometry version and supported constraints. Unverifiable accessibility or spatial requirements require manual review rather than a false certification.
- `POST /events/{eventId}/seating/reopen` reopens review or recovers an interrupted publication attempt.
- `POST /events/{eventId}/seating/publish` is owner-only. It requires a blocker-free review, current venue geometry and explicit warning acknowledgement where warnings exist. The API stages immutable revision assignments and atomically moves the published pointer.
- `GET /events/{eventId}/revisions[/{revisionId}]` reads owner-only history and immutable published snapshots.
- `POST /events/{eventId}/revisions/{revisionId}/rollback` creates a new draft from a prior immutable snapshot; it never edits history.
- AWS optimizer requests now replace caller-provided existing assignments with the persisted revision and persisted guest/family/table locks. Proposals record their base revision/version so a stale optimizer result cannot overwrite later manual edits.

Coordinator access is enforced in the API: coordinators can edit and review drafts, but cannot publish, roll back or read revision history. Draft edit and publish transitions use DynamoDB transactions with optimistic versions; the final publication transaction checks the venue geometry version and supersedes prior revision metadata without modifying its snapshot. Interrupted staging leaves the previous published pointer intact and can be recovered by reopening the draft.

These routes and their tests are committed but have not been run in this implementation pass. Full validation remains for the consolidated AWS verification stage. The frontend seating editor still needs to replace its local mock with these APIs.

### DynamoDB compatibility and IAM

The existing event and optimization records are intentionally not migrated by this feature:

- Event metadata remains the legacy flattened record at `PK=EVENT#{eventId}`, `SK=META`.
- Existing coordinator membership reads remain at `PK=EVENT#{eventId}`, `SK=MEMBER#{cognitoSub}`.
- New Guest, Venue and SeatingConstraint records use `PK=EVENT#{eventId}`, their respective sort-key prefixes, and a `data` field containing the canonical domain object.
- Existing OptimizationRun and OptimizationProposal records retain their current flattened shapes and sort keys.

The Terraform feature-branch change adds only `dynamodb:Query` and `dynamodb:DeleteItem` to the API Lambda's policy, still scoped to the existing application table. Do not apply Terraform or deploy this feature until the branch has been reviewed and the consolidated tests/build have passed.

Required Lambda environment variables remain:

- `SHAADISE_TABLE_NAME`
- `SHAADISE_BUCKET_NAME`
- `SHAADISE_OPTIMIZATION_STATE_MACHINE_ARN`
- `SHAADISE_IMPORT_UPLOAD_URL_TTL_SECONDS` — optional; defaults to 600 seconds and is clamped to 60–900 seconds.
- `SHAADISE_GUEST_LOOKUP_TTL_DAYS` — optional; defaults to 365 days and is accepted only from 30–730 days.

S3 optimization snapshots use `events/{eventId}/snapshots/{runId}.json`. The API records the S3 VersionId and SHA-256 so the optimizer reads the exact immutable snapshot version.

**Scope boundary:** persistent guests, venue geometry, seating constraints, the real S3 CSV-ingestion backend, and the guest invitation/QR lookup backend are implemented on this feature branch. The guest invitation manager and QR guest landing page are connected to those APIs. The optimizer and guest invitation manager share the same owner/venue AWS event ID. The owner guest editor and CSV review screen are still browser-local mocks and need their separate live-service integration. Coordinator invitation issuance/revocation and Bedrock constraint interpretation remain later work. Export generation/storage is implemented on this branch but is not deployed or verified yet.

## Request tracing and errors

Every request receives a server-generated UUID in the `X-Request-Id` response header. Caller-provided request IDs are not trusted.

Unknown routes return the standard 404 error envelope. Unhandled errors return a generic HTTP 500 envelope; internal diagnostics are logged with the request ID for correlation. Stack traces and internal error messages are not returned to clients.

Node owns application authorization and canonical application data access. The Python optimizer returns a proposal only and never writes application state or DynamoDB.


Coordinator invitations use the existing `COGNITO_USER_POOL_ID`; new users receive Cognito's standard invitation and first-password flow. Existing Cognito accounts are linked only when their email is already verified. The API does not mark an invitee's address as verified. Membership is stored at `EVENT#{eventId}/MEMBER#{cognitoSub}` with `role`, `status`, inviter and timestamps plus `GSI1PK=USER#{cognitoSub}` / `GSI1SK=EVENT#{eventId}`. Revocation writes `status=revoked` and does not disable the Cognito identity.

## AI constraint interpretation through Groq

The API exposes POST /events/{eventId}/ai/interpret-constraint in both local and AWS compositions. It calls Groq's OpenAI-compatible Chat Completions endpoint with strict JSON Schema output using openai/gpt-oss-20b by default. Set GROQ_MODEL_ID to override the model.

- Local Node API: set GROQ_API_KEY in the API process environment before starting npm run dev:api.
- AWS Lambda: Terraform maps the sensitive groq_api_key variable to the Lambda environment and uses groq_model_id for the model name. Keep the actual value in an untracked infrastructure/aws/terraform.tfvars.
- Terraform marks the value sensitive and the existing S3 backend encrypts state at rest, but the value is still in Terraform state and Lambda configuration. Restrict state-bucket and Lambda-configuration access; never commit the key or state file. A dedicated secret-store integration should replace this for long-term production use.
- The endpoint accepts only the fields needed for interpretation: guest UUID, display name, family group, age group, VIP flag and venue-object references. It rejects request contexts above 150 guests to keep free-tier token use bounded. Do not send private guest notes or sensitive details.
- The model returns proposals only. The API checks returned IDs against the supplied event context, and the browser re-checks every candidate against the current guest/venue context. User approval remains separate; the model cannot call the optimizer or write DynamoDB.

Groq Free Plan limits are organization-wide and vary by model; check the Groq console Limits page before a demo. The API maps provider rate limits to HTTP 429 and unavailable/misconfigured provider responses to sanitized errors.
