# Venue edited after seating: what happens, and a suggested draft lifecycle

For Mann (API owner). 2026-12-20, `main` `b85ad7a`. This is a suggestion: nothing under `apps/**` was changed.

## Reproduce

From the repository root, after `npm ci` and the optimizer virtual environment are set up:

```powershell
npx tsx services/optimizer/tools/stale_geometry_repro.mts
```

It runs the Node API's AWS app and the real optimizer handler with DynamoDB, S3 and Step Functions replaced by memory.
It exits 1 while a case has no way back to optimizing. It was not run against the deployed API.

## What it showed

Every venue save raises `geometryVersion`, even a small table move. A draft or published revision keeps the old number.

| Case | Result |
|---|---|
| **A.** Never-published draft, a table is moved | **Stuck.** Optimize 409 `VENUE_GEOMETRY_STALE`, validate blocked, new draft 409 `ACTIVE_DRAFT_EXISTS`, replacing with the applied run 409 `OPTIMIZER_PROPOSAL_STALE`. Editing the draft keeps the old version. There is no discard route. |
| **B.** As A, with a second run made before the edit and never applied | Replacing the draft with that run works (201), then optimize works. Only luck gets you here. |
| **C.** Published plan, a table is moved | **Guest seat lookup returns 404** and export returns 409 `EXPORT_SOURCE_CHANGED` until a new revision is published. Optimize works after creating a new draft. |
| **D.** Published plan, an occupied table is removed | New draft 409. Only route: roll back to the published revision, move each stranded guest by hand, then optimize. |
| **E.** Optimizer alone, seat at a missing table | Unlocked: `completed`, guest reseated. Locked: `infeasible` with `LOCKED_TABLE_MISSING`, guest reseated. |

Publishing stores the assignments only, not the venue, which is why C reads the current venue and refuses.

## Suggested lifecycle

1. **A venue save never deletes or rewrites seating.** A draft whose `venueGeometryVersion` is behind is *stale*.
   `GET .../seating/draft` should say so and list the seats that no longer fit (table or chair gone, over capacity).
2. **Optimizing from a stale draft is allowed.** Replace the `VENUE_GEOMETRY_STALE` refusal in the optimizations route:
   keep the seats and locks that still fit the current venue, leave the others out of `existingAssignments`, and return
   them to the caller. Do not send a lock on a missing table to the optimizer: the run comes back `infeasible`, and
   only a `completed` run can be applied. Never drop a lock without telling the user.
3. **Applying that run replaces the draft** and stamps the current version. The replace path already does this (B).
4. **Optional shortcut for small moves:** a "re-check draft" action that, when every seat still fits, moves the draft to
   the current version and sends it back through validation (distance rules may now be unmet).
5. **A published revision stays readable.** Store the venue with the revision at publish time and let guest lookup and
   export use that copy. Then editing the venue for the next revision does not take the live seat finder down.
6. **In the web app:** warn before saving a venue that has a draft or a published plan.

## Optimizer side

No change needed. It already releases seats that no longer fit and reports released locks. If Node should instead send
stale locks and accept the result, say so: that would change how run status is decided, and needs both sides.
