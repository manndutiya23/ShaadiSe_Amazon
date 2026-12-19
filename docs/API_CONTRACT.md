# ShaadiSe — API Contract

**Status:** Frozen v1 route and interface baseline for implementation. Canonical JSON Schemas live in `packages/contracts/schemas/`. Runtime validation and cross-language contract tests are implemented incrementally; no workstream may invent competing field names or routes.

## Conventions

- JSON over HTTPS through API Gateway HTTP API → Hono 5 on Node.js 26 Lambda.
- Local API uses `@hono/node-server`; Lambda uses `@hono/aws-lambda`.
- IDs are UUID strings wherever canonical schemas declare `format: "uuid"`.
- Timestamps are ISO 8601 date-time strings.
- Every protected resource is event-scoped; verify membership and role.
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

The event creation route is an implementation addition: the caller supplies a UUID and venue ID, while Node derives `ownerCognitoSub` from the API Gateway-validated Cognito JWT. The method/path families above are the frozen product API surface. Exact request/response fields are governed by canonical schemas and examples/fixtures added during implementation; do not invent payloads where no fixture/schema exists yet.

## Authorization

Cognito authenticates owner/coordinator. Node verifies JWT signature, issuer, audience/client, expiry and token use; resolves Cognito `sub` to event membership/role; checks role on every protected operation. Never trust client-supplied role/owner/event membership. Guest routes are separate and return minimal permitted data only. Accessibility/dietary/private notes never appear in guest lookup.

## Optimizer boundary

The optimizer receives a versioned request conforming to `optimization-request.schema.json`, including the guest projection, complete venue snapshot, active constraints and existing assignments. It returns a result conforming to `optimization-result.schema.json`. Python validates shared JSON Schema, returns a proposal only and never writes DynamoDB or publishes. Workflow logic validates before persistence.

## Contract change protocol

A material contract change requires review by Mann and affected consumers. Update schema, fixtures, TypeScript types/validators, Python validation/tests and docs together. Prefer additive changes during implementation; call out breaking changes explicitly.
