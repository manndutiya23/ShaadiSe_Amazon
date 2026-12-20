# Workstream — Mann: Platform, Node API and AWS

**Ownership:** `apps/api/**`, `infrastructure/**`, root workspace/tooling, shared API contracts, AWS deployment and integration coordination. Coordinate any frontend cross-cutting event/auth changes with Laksh.

## Deployed foundation

- API Gateway HTTP API and `shaadise-api` Node.js 26 Lambda.
- Cognito User Pool, app client and JWT authorizer.
- Existing DynamoDB application table and private, encrypted, versioned S3 bucket.
- Python optimizer Lambda and Standard Step Functions optimization workflow.
- New CSV ingestion Lambda, scoped execution role/log group, S3 ObjectCreated notification and bucket CORS/lifecycle configuration.
- Public `POST /guest-lookup` route with API Gateway throttling.
- Updated API Lambda IAM access for event data, imports, exports, memberships, invitations and seating lifecycle.
- Live `GET /health` returned HTTP 200; final API Gateway stage route settings verified.

## Implemented API capabilities

The AWS app composition registers event/guest/venue/constraint routes, coordinator membership, Groq interpretation, CSV imports, optimizations, persistent seating/revisions, guest invitations/public lookup and exports. Canonical schemas live in `packages/contracts/schemas/`.

## Final-sprint ownership

1. **Event/auth boundary:** define and implement one event-resolution context for owners and coordinators. Ensure the same event ID is used by guest, venue, constraints, optimizer, seating, revisions, team and exports. Do not let a coordinator create a new owner event or let demo IDs leak into AWS mode.
2. **API support:** resolve endpoint/contract defects found by Laksh's UI integration. Preserve Node as the authorization and persistence boundary; Python optimizer must not write application state.
3. **Verification:** provide repeatable authenticated API checks for guest CRUD, CSV imports/status, venue, constraints, optimization, seating draft/assignments/validation/publish, invitations, exports and membership permissions. Record request/run IDs and aggregate outcomes without guest PII or tokens.
4. **Security and operations:** verify Cognito claims/roles, S3 object privacy, signed URL headers, route throttling, useful CloudWatch logs and failure behavior. Never expose environment secret values.
5. **Release setup:** keep `apps/web/.env.local` values out of Git; verify `VITE_AWS_API_BASE_URL`, `VITE_COGNITO_REGION`, `VITE_COGNITO_USER_POOL_ID` and `VITE_COGNITO_CLIENT_ID`. Current CORS defaults are local-development origins; add only the exact hosted frontend origin before Amplify release.

## Important boundaries

- Node owns application authorization, persistence, import/export manifests, revisions and orchestration.
- S3 handles direct browser uploads/downloads; do not proxy CSV/PDF file bytes through the Node request.
- The Python optimizer returns a proposal and never writes DynamoDB or publishes.
- Groq returns candidate constraints only; explicit user approval is required before persistence as an active rule.
- Public guest lookup is the only intended unauthenticated application route; return only the limited public seating view.

## Acceptance / handoff

- Owner and coordinator resolve the correct shared event and have distinct enforced permissions.
- Connected frontend workflows survive reload because the API/DynamoDB state is authoritative.
- API tests cover successful and denied paths, idempotency/version conflicts and invalid requests on the main journey.
- A Node-started 400–500 guest run completes through Step Functions and the proposal can be read back through Node.
- CloudWatch/Step Functions evidence is captured without secrets or guest personal data.
- Production CORS, Cognito public configuration and hosted frontend URL are verified before public demo.

See [Final Sprint — Integration, Acceptance and Release](../FINAL_SPRINT_PLAN.md) for the shared sequence and release gates.
