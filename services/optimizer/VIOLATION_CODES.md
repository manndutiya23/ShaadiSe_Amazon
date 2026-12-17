# Optimizer result: status and violation codes

For Laksh (UI) and Mann (workflow validation). Everything here is produced by `services/optimizer` today and covered by
tests. `explanations` are plain English sentences for people; `violations[].code` is the stable machine value.

## `status`

| status | Meaning | `assignments` |
|---|---|---|
| `completed` | Every active guest has a seat and no violation has severity `error`. Warnings and compromises are allowed. | full plan |
| `infeasible` | A guest has no seat, or a hard rule could not be met (any violation with severity `error`). | best-effort plan, never silently relaxed: read `violations` |
| `failed` | Reserved for an optimizer fault. The HTTP API returns an error envelope instead (see below). | empty |

Suggested workflow rule: never auto-apply or publish an `infeasible` proposal; show its `error` violations to the owner.

HTTP: `200` for any valid request (also `infeasible`), `400 VALIDATION_ERROR` for a request that breaks the schema or has
duplicate guest/table/chair ids, `500 INTERNAL_SERVER_ERROR` for any internal fault (an invalid result or any unexpected exception), `404 NOT_FOUND` / `405 METHOD_NOT_ALLOWED` for a wrong route or method.
Error body: `{"error": {"code", "message", "details": [{"path", "rule", "message"}]}, "requestId"}`; values are never echoed.

## Violation codes

| code | severity | When | Fields set |
|---|---|---|---|
| `INSUFFICIENT_CAPACITY` | error | Not enough seats in total. | affectedGuestIds (unseated) |
| `HARD_CONSTRAINT_UNSATISFIABLE` | error | Seats exist but every one holds someone the guest must not sit with. This greedy method found no seat. | affectedGuestIds |
| `CONSTRAINT_CONFLICT` | error | A hard keep_together clashes with a must-apart rule; the apart rule wins and the keep_together is not applied. | constraintId |
| `CONSTRAINT_VIOLATED` | error | A `must` constraint is unmet (keep_together, keep_apart or spatial). | constraintId, affectedGuestIds, affectedTableIds |
| `MUST_NOT_SIT_WITH_VIOLATED` | error | Two guests who must not sit together share a table (only possible when both are locked there). | affectedGuestIds, affectedTableIds |
| `CONSTRAINT_NOT_MET` | compromise | A `prefer` or `low` constraint is unmet. | constraintId, affectedGuestIds, affectedTableIds |
| `FAMILY_SPLIT` | compromise | A family is seated at more than one table. | affectedGuestIds, affectedTableIds |
| `GROUP_SPLIT` | warning | A couple or guardian group is not at one table. | affectedGuestIds, affectedTableIds |
| `CONSTRAINT_SUBJECT_UNKNOWN` | warning | A constraint names a guest or family that is not in the request. | constraintId |
| `CONSTRAINT_NOT_APPLIED` | warning | `relationship_group` subjects are not supported yet. | constraintId |
| `CONSTRAINT_TARGET_UNKNOWN` | warning | `targetObjectId` is not a venue object; the constraint was not applied. | constraintId |
| `CONSTRAINT_TARGET_MISSING` | warning | The venue has no object of the type the constraint refers to; not applied. | constraintId |
| `LOCKED_OVER_CAPACITY` | error | More guests are locked to a table than it has seats; capacity wins and the extra locked guests are released. | affectedGuestIds, affectedTableIds |
| `LOCKED_TABLE_MISSING` | error | A locked assignment points to a table that is not in the venue. | affectedGuestIds |
| `LOCKED_GUEST_CANCELLED` | warning | A locked guest is cancelled; the seat is released. | affectedGuestIds, affectedTableIds |
| `TABLE_IN_BLOCKED_AREA` | warning, or error if guests still sit there | A table overlaps a no-placement zone, walkway, pillar, entrance or exit; no new guests are seated there. Tables are never moved. | affectedTableIds, affectedGuestIds |

`changedGuestIds` lists guests who are newly seated, moved, or whose seat was released (for example cancelled guests).
Unchanged existing assignments are returned as they were sent (same `source`, `locked` flag and `chairId`).

## Errors when the Lambda is invoked directly (not through API Gateway)

When the event is a raw `OptimizationRequest` (for example from a Step Functions task) the function does not return an
HTTP envelope. It returns the `OptimizationResult` on success and **raises** on failure:

| Error name | Meaning | Retry? |
| --- | --- | --- |
| `InvalidOptimizationRequest` | The event is not a valid request (schema or semantic problem). The message lists JSON pointers and rule names only, for example `2 schema violation(s): /guests/0/id (format); / (required)`. | No: the same input fails again. |
| `OptimizerFailure` | A fault on our side: the result broke the shared contract, or any unexpected exception. The message is always generic; the cause is in the CloudWatch log for the same request id. | Once is fine; then report it to Gandharva. |

Through API Gateway the same two cases are HTTP 400 `VALIDATION_ERROR` and HTTP 500 `INTERNAL_SERVER_ERROR`. A plan with
`status: "infeasible"` is a normal successful return, not an error.
