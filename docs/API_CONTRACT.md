# ShaadiSe — API Contract

**Status:** Initial outline. Exact routes/schemas freeze at Checkpoint 0. Canonical schemas: `packages/contracts/schemas/`.

## Conventions
- JSON over HTTPS.
- IDs are opaque UUID/ULID strings (choice freezes at C0).
- Timestamps are ISO 8601 UTC strings.
- Every protected resource is event-scoped; verify membership and role.
- Venue geometry uses canonical coordinates/metres (freeze at C0).
- Version optimizer and API payloads where compatibility matters.
- Every request/response has a committed example fixture.
- Never expose stack traces, credentials, tokens or raw AWS messages.

## Error convention

```json
{
  "error": {"code": "VALIDATION_ERROR", "message": "The request contains invalid fields.", "details": []},
  "requestId": "example-request-id"
}
```

Optimization start returns `202 Accepted` with an `optimizationRunId`, status and status URL. The frontend polls status; do not hold HTTP open for the entire optimization.

## Initial endpoints (proposed)

| Method | Path | Authorization | Purpose |
|---|---|---|---|
| GET | `/health` | Minimal public | Health |
| POST | `/events/{eventId}/coordinator-invitations` | Owner | Invite coordinator |
| GET | `/events/{eventId}/members` | Owner | Memberships |
| DELETE | `/events/{eventId}/members/{membershipId}` | Owner | Revoke |
| GET | `/events/{eventId}/guests` | Owner/coordinator | Guest list |
| POST/PATCH/DELETE | `/events/{eventId}/guests[/{guestId}]` | Owner | Guest management |
| POST | `/events/{eventId}/imports` | Owner | Create S3 upload |
| GET | `/events/{eventId}/imports/{importId}` | Owner | Import status/errors |
| GET/PUT | `/events/{eventId}/venue` | Owner/coordinator | Venue read/update |
| GET/POST/PATCH | `/events/{eventId}/constraints[/{constraintId}]` | Owner/coordinator | Constraints |
| POST | `/events/{eventId}/ai/interpret-constraint` | Owner/coordinator | Bedrock preview |
| POST | `/events/{eventId}/optimizations` | Owner/coordinator | Start Step Functions |
| GET | `/events/{eventId}/optimizations/{runId}` | Owner/coordinator | Status/result |
| GET | `/events/{eventId}/seating/draft` | Owner/coordinator | Draft |
| PATCH | `/events/{eventId}/seating/assignments` | Owner/coordinator | Manual edits |
| POST | `/events/{eventId}/seating/validate` | Owner/coordinator | Review validation |
| POST | `/events/{eventId}/seating/publish` | Owner | Publish immutable revision |
| POST | `/events/{eventId}/revisions/{revisionId}/rollback` | Owner | Create revision from snapshot |
| POST | `/guest-lookup` | Public/rate-limited | Invitation secret lookup |
| POST/GET | `/events/{eventId}/exports[/{exportId}]` | Authorized | Create/download export |

## Authorization

Cognito authenticates owner/coordinator. Node verifies JWT signature, issuer, audience/client, expiry and token use; resolves Cognito `sub` to event membership/role; checks role on every protected operation. Never trust client-supplied role/owner/event membership. Guest routes are separate and return minimal permitted data only. Accessibility/dietary/private notes never appear in guest lookup.

## Optimizer contract

Versioned request includes run/event/venue IDs, geometry version, guest/constraint snapshot versions, existing assignments, locked assignments, mode and active validated constraints. Result includes status (`completed | infeasible | failed`), proposed assignments, violations, explanations, changed guest IDs, optional metrics and timestamp. Python validates shared JSON Schema, returns proposal only and never writes DynamoDB/publishes. Workflow validates before persistence.

## Contract change protocol

Update schema, TS types, fixtures, Node/Python validation/tests and docs together; notify consumers and record breaking changes in `docs/DECISIONS.md`. Prefer additive changes during hackathon.
