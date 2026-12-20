# DynamoDB access patterns

ShaadiSe uses one event-scoped DynamoDB table. This is the storage-key contract for Node API adapters. Keep it aligned with the canonical JSON Schemas in `packages/contracts/schemas/`.

## Table

- Name: `shaadise-app-data-<account-id>-<region>`
- Partition key: `PK` (string)
- Sort key: `SK` (string)
- Global secondary index: `GSI1`, keys `GSI1PK` + `GSI1SK`, `KEYS_ONLY` projection
- Billing: on-demand (`PAY_PER_REQUEST`)
- Encryption: DynamoDB server-side encryption
- Recovery: point-in-time recovery enabled (7 days)
- Deletion protection: enabled
- TTL: `expiresAt` (Unix epoch seconds), only for short-lived records

## Item envelope

Each DynamoDB item is an envelope:

- `PK`, `SK`: table keys
- `GSI1PK`, `GSI1SK`: optional membership index keys
- `entityType`: storage discriminator (for example `Guest`, `Event`, `Membership`)
- `data`: the canonical domain object validated against its JSON Schema
- `expiresAt`: optional TTL timestamp for short-lived records only

Keep the canonical object nested in `data`. Do not inject DynamoDB key/index attributes into the canonical object because the schemas reject undeclared properties.

## Event-scoped records

All ordinary event data uses `PK = EVENT#<eventId>`.

| Record | PK | SK | Notes |
|---|---|---|---|
| Event metadata (legacy, in use) | `EVENT#<eventId>` | `META` | Flattened EventRecord fields; do not migrate in this feature |
| Coordinator membership | `EVENT#<eventId>` | `MEMBER#<cognitoSub>` | Flattened membership record with `role=coordinator`, `status=active|revoked`, email, inviter and timestamps. GSI1 keys are retained for indexed access patterns; legacy rows with no status remain active until explicitly revoked. |
| Guest (new envelope) | `EVENT#<eventId>` | `GUEST#<guestId>` | `entityType=GUEST`; `data` is canonical Guest; `ageGroup` only |
| Venue (new envelope) | `EVENT#<eventId>` | `VENUE#<venueId>` | `entityType=VENUE`; `data` is canonical Venue |
| Constraint (new envelope) | `EVENT#<eventId>` | `CONSTRAINT#<constraintId>` | `entityType=SEATING_CONSTRAINT`; `data` is canonical SeatingConstraint |
| Optimization run (legacy, in use) | `EVENT#<eventId>` | `OPTIMIZATION#<runId>` | Flattened workflow metadata; preserve existing shape |
| Optimization proposal (legacy, in use) | `EVENT#<eventId>` | `PROPOSAL#<runId>` | Flattened proposal metadata/result; preserve existing shape |
| Seating state | `EVENT#<eventId>` | `SEATING#STATE` | `data` stores active draft/current published revision pointers, next revision number and optimistic version |
| Draft assignment | `EVENT#<eventId>` | `ASSIGNMENT#DRAFT#<revisionId>#<guestId>` | Revision-scoped draft assignment; `data` is canonical SeatingAssignment |
| Revision metadata | `EVENT#<eventId>` | `REVISION#<zero-padded-number>#<revisionId>` | `data` is canonical PlanRevision; status moves draft → review → publishing → published → superseded; replaced drafts/rollback predecessors become abandoned |
| Revision assignment | `EVENT#<eventId>` | `ASSIGNMENT#<revisionId>#<guestId>` | Immutable published assignment snapshot; old revision rows are never overwritten |
| Import (new envelope) | `EVENT#<eventId>` | `IMPORT#<importId>` | `entityType=IMPORT`; `data` holds status, declared size, upload/result keys, counts, version and processing metadata |
| Guest lookup pointer | `EVENT#<eventId>` | `GUEST_LOOKUP#<guestId>` | Current token hash, active/revoked status, expiry and version; one pointer per guest |
| Guest lookup settings | `EVENT#<eventId>` | `GUEST_LOOKUP#SETTINGS` | Owner-controlled `showTableCompanions`, default false |
| Guest lookup secret | `LOOKUP#<sha256(secret)>` | `RECORD` | `entityType=GUEST_LOOKUP_TOKEN`; secret hash partition; top-level `expiresAt` TTL |
| Export manifest | `EVENT#<eventId>` | `EXPORT#<exportId>` | `entityType=EXPORT`; status, type/format, source revision/version, SHA-256, S3 object key, size, creator and expiry |
| Idempotency | `EVENT#<eventId>` | `IDEMPOTENCY#<scope>#<key>` | TTL-backed request deduplication |

### Existing production compatibility records

The deployed event API creates Event metadata at `PK=EVENT#{eventId}`, `SK=META`, with fields such as `id`, `ownerCognitoSub`, `venueId`, `status`, `createdAt` and `updatedAt` stored directly on the DynamoDB item. It does not use `SK=METADATA` or nest the Event under `data`.

Current coordinator authorization reads `PK=EVENT#{eventId}`, `SK=MEMBER#{cognitoSub}`; the role is read directly from that item. Existing optimization run and proposal items are also flattened. The new Guest, Venue and SeatingConstraint routes do not rewrite any of these items and do not migrate them.

The canonical envelope is used only for the new domain records in this feature. Keep the different formats explicit in adapters and documentation until a separate, reviewed migration is designed.

### User-scoped authorization records

Coordinator membership is mirrored at `PK=USER#<cognitoSub>`, `SK=EVENT#<eventId>`, with `entityType=USER_MEMBERSHIP`, `membershipPK`, `membershipSK`, role, status and update timestamp. The primary event membership and this user lookup record are written in one DynamoDB transaction. `/me/events` queries the user partition with `ConsistentRead=true`, then strongly reads the referenced event membership and event metadata. This avoids relying on eventual consistency of GSI1 for coordinator sign-in immediately after an invitation. Revocation updates both records atomically.
### Guest CSV import objects

- Original upload: `events/{eventId}/imports/{importId}/upload.csv`
- Row-level result: `events/{eventId}/imports/{importId}/result.json`

The source upload carries object tag `shaadise-kind=guest-import-upload`. A bucket lifecycle rule expires tagged current and noncurrent CSV versions after 30 days. Result JSON is not tagged for that expiry rule and remains private.

The `IMPORT#{importId}` item stores the declared filename/size, optional header/mapping, duplicate policy, status, upload expiry, object keys, object version, counts, errors and timestamps. Keep import result rows free of guest names and raw CSV cell values; the canonical Guest record is stored separately under `GUEST#{guestId}`.

Guest invitation lookup is a separate partition:

| Record | PK | SK | Notes |
|---|---|---|---|
| Guest lookup secret | `LOOKUP#<sha256-of-random-secret>` | `RECORD` | Store only hash, event/revision/guest reference and expiry |

Never store the raw guest lookup secret. Generate a 256-bit random secret, store only its SHA-256 hash under `PK=LOOKUP#<hash>, SK=RECORD`, and compare expiry in application code. The event-scoped `GUEST_LOOKUP#<guestId>` pointer stores the current hash; public lookup requires an active pointer with an exact hash match. Reissue transactionally inserts the new token item and compare-and-swaps the pointer, which immediately invalidates the previous token without storing recoverable secrets. Revocation version-checks the pointer and marks it revoked. The top-level token-item `expiresAt` is the Unix epoch TTL attribute; DynamoDB TTL deletion is asynchronous, so TTL is cleanup, not an authorization check. Default lifetime is 365 days (30–730 day configuration bound).

## GSI1 — membership index (available)

Coordinator membership items carry:

- `GSI1PK = USER#<cognitoSub>`
- `GSI1SK = EVENT#<eventId>`

GSI1 remains available for user-to-event membership queries and projects only keys. The current sign-in path uses the strongly consistent `USER#<sub>` mirror described above instead. Revocation sets `status=revoked` in both membership records and does not disable the Cognito identity, because membership is event scoped.

## Required queries

1. Load a current production event: `GetItem(EVENT#id, META)`.
2. Check a current coordinator membership: `GetItem(EVENT#id, MEMBER#cognitoSub)`.
3. List a user's canonical memberships: `Query(GSI1, USER#sub)`, then batch-get membership records (planned membership-index pattern; not used by the current coordinator route).
4. List guests: `Query(PK=EVENT#id, begins_with(SK, GUEST#))`, paginated.
5. Load venue: `GetItem(EVENT#id, VENUE#venueId)`.
6. List constraints: `Query(PK=EVENT#id, begins_with(SK, CONSTRAINT#))`, paginated.
7. Load seating state: `GetItem(EVENT#id, SEATING#STATE)`; resolve the active draft/current published revision.
8. Load draft assignments: `Query(PK=EVENT#id, begins_with(SK, ASSIGNMENT#DRAFT#revisionId#))`.
9. Load optimization run/proposal and import/export/revision metadata with direct `GetItem` calls or revision-prefix queries.
10. Guest lookup: `GetItem(LOOKUP#sha256(secret), RECORD)`, then `GetItem(EVENT#id, GUEST_LOOKUP#guestId)` to check active pointer equality, `GetItem(EVENT#id, SEATING#STATE)`, current published revision, published assignment, guest and venue. Return the guest's minimum published seat fields plus sanitized public venue-object/table/chair geometry for the map; omit internal IDs, dietary/accessibility details and private notes.
11. Owner invitation listing: `Query(PK=EVENT#id, begins_with(SK, GUEST_LOOKUP#))`; the settings record shares this prefix and is filtered by sort key.
12. Export source: `GetItem(EVENT#id, SEATING#STATE)`, revision metadata, `Query(REVISION#)` when selecting a historical published revision, `Query(ASSIGNMENT#revision#)` or `Query(ASSIGNMENT#DRAFT#revision#)`, `Query(GUEST#)` and `GetItem(VENUE#venueId)`. Recheck the active draft pointer/version after reading a draft/review export source.
13. Export storage: `PutItem(EVENT#id, EXPORT#exportId)`; upload/download bytes directly from the private S3 `events/{eventId}/exports/{exportId}/...` namespace. Verify the uploaded object's size, content type, native SHA-256 checksum and signed metadata with S3 `HeadObject`; require and persist the S3 VersionId, then pin downloads to that exact version before marking the manifest ready.

## Implementation rules

- This document defines storage keys, not new domain fields. Validate every `data` object against its canonical schema.
- Derive event ID and Cognito subject from verified server context, never caller-supplied ownership or role values.
- Preserve the legacy `META`, `MEMBER#`, `OPTIMIZATION#` and `PROPOSAL#` item formats; do not silently migrate them as part of new event-data features.
- Query and paginate; do not use table scans for normal application paths.
- Use `TransactWriteItems` with optimistic `data.version` conditions for draft edits, seating-state pointer changes and invitation issue/reissue (token record plus current guest pointer). Publication uses a `ConditionCheck` on the venue geometry version in the same final transaction. The API Lambda role must include the underlying `dynamodb:PutItem`/`dynamodb:DeleteItem` permissions plus `dynamodb:ConditionCheckItem`. DynamoDB authorizes each action inside `TransactWriteItems` through these item-level IAM actions.
- Draft assignment rows are revision-scoped. Publication stages a separate immutable assignment snapshot before atomically switching `SEATING#STATE.currentPublishedRevisionId`. Rollback creates a fresh draft from a published snapshot; it never mutates historical assignment rows.
- The optimizer adapter reads the active draft or current published revision and its assignments/locks directly from DynamoDB. Do not trust client-supplied lock flags to replace persisted seating state.
- Do not TTL events, guests, venues, assignments or published revisions.
- Keep large optimization requests/results and exports in private S3; store keys/checksums in DynamoDB.
- Never write guest names or guest data into CloudWatch logs.
