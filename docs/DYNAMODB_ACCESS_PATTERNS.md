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
| Event metadata | `EVENT#<eventId>` | `METADATA` | `data` is canonical Event |
| Membership | `EVENT#<eventId>` | `MEMBERSHIP#<cognitoSub>` | `data` is canonical EventMembership |
| Guest | `EVENT#<eventId>` | `GUEST#<guestId>` | `data` is canonical Guest; `ageGroup` only |
| Venue | `EVENT#<eventId>` | `VENUE#<venueId>` | `data` is canonical Venue |
| Constraint | `EVENT#<eventId>` | `CONSTRAINT#<constraintId>` | `data` is canonical SeatingConstraint |
| Draft assignment | `EVENT#<eventId>` | `ASSIGNMENT#DRAFT#<guestId>` | `data` is canonical SeatingAssignment |
| Revision metadata | `EVENT#<eventId>` | `REVISION#<zero-padded-number>#<revisionId>` | `data` is canonical PlanRevision; published revisions immutable |
| Revision assignment | `EVENT#<eventId>` | `ASSIGNMENT#<revisionId>#<guestId>` | Use for smaller snapshots; large snapshots live in S3 |
| Optimization run | `EVENT#<eventId>` | `OPTIMIZATION#<runId>` | Workflow metadata and snapshot/result keys |
| Import | `EVENT#<eventId>` | `IMPORT#<importId>` | Status, row counts, error-report S3 key |
| Export | `EVENT#<eventId>` | `EXPORT#<exportId>` | Status and file S3 key |
| Idempotency | `EVENT#<eventId>` | `IDEMPOTENCY#<scope>#<key>` | TTL-backed request deduplication |

Guest invitation lookup is a separate partition:

| Record | PK | SK | Notes |
|---|---|---|---|
| Guest lookup secret | `LOOKUP#<sha256-of-random-secret>` | `RECORD` | Store only hash, event/revision/guest reference and expiry |

Never store the raw guest lookup secret. Generate a high-entropy random secret, store its SHA-256 hash, and compare expiry in application code. DynamoDB TTL deletion is asynchronous; TTL is cleanup, not an authorization check.

## GSI1 — memberships by user

Membership envelope items also carry:

- `GSI1PK = USER#<cognitoSub>`
- `GSI1SK = EVENT#<eventId>`

This supports "which events can this signed-in user access?" Query GSI1, then batch-get base membership records because the index uses `KEYS_ONLY` projection. Verify active membership on every protected operation. Store an owner membership row as well as coordinator memberships.

## Required queries

1. Load one event: `GetItem(EVENT#id, METADATA)`.
2. List a user's memberships: `Query(GSI1, USER#sub)`, then batch-get membership records.
3. List event members: `Query(PK=EVENT#id, begins_with(SK, MEMBERSHIP#))`.
4. List guests: `Query(PK=EVENT#id, begins_with(SK, GUEST#))`, paginated.
5. Load venue: `GetItem(EVENT#id, VENUE#venueId)`.
6. List constraints: `Query(PK=EVENT#id, begins_with(SK, CONSTRAINT#))`.
7. Load draft assignments: `Query(PK=EVENT#id, begins_with(SK, ASSIGNMENT#DRAFT#))`.
8. Load run/import/export/revision metadata with direct `GetItem` calls.
9. Guest lookup: `GetItem(LOOKUP#hash, RECORD)`; return only minimum published seat fields, never dietary, accessibility or private notes.

## Implementation rules

- This document defines storage keys, not new domain fields. Validate every `data` object against its canonical schema.
- Derive event ID and Cognito subject from verified server context, never caller-supplied ownership or role values.
- Query and paginate; do not use table scans for normal application paths.
- Use conditional writes or transactions for membership, publish, lock and revision transitions.
- Do not TTL events, guests, venues, assignments or published revisions.
- Keep large optimization requests/results and exports in private S3; store keys/checksums in DynamoDB.
- Never write guest names or guest data into CloudWatch logs.
