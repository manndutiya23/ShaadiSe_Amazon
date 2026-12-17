# Decisions to confirm with the team

Written by Gandharva's optimizer workstream. Each row is something the shared docs or schemas leave open. The
**Recommendation** is what the optimizer does today (or will do) and what I think fits ShaadiSe best. If the team says
otherwise, the **If changed** column says what moves. Nothing here changes a shared contract on its own: schema edits go
through Mann.

Evidence: all of this is covered by `pytest` in `services/optimizer/tests` (110 tests on the day of writing, local only,
nothing deployed to AWS).

## For Mann (contracts, workflow, AWS)

| # | Question | Recommendation | Why | If changed |
|---|---|---|---|---|
| M1 | How does Step Functions call the optimizer, and with what payload? Mangum only understands HTTP-style events. | The Lambda accepts **both** an API Gateway v2 style event and a raw `OptimizationRequest` JSON, and runs the same FastAPI app either way. Step Functions sends the raw request. | No extra adapter Lambda is needed, and local FastAPI stays the single code path. | Handler wrapper in Step 8 only. |
| M2 | Inline request or S3 pointer (`OptimizationExecutionInput`)? | **Inline** `OptimizationRequest` for v1. Measured on this laptop: 450 guests + 50 tables with chairs is a 174 KiB request and an 81 KiB result, under the 256 KiB Step Functions limit but with little margin. Switch to the S3 pointer if chairs/constraints grow. | Keeps the optimizer free of S3 permissions. | An S3 read-only permission and a loader. |
| M3 | Lambda settings: region, architecture, memory, timeout, runtime availability. | `ap-south-1` (from `.env.example`), runtime `python3.14` (please confirm it is offered there), **x86_64**, 1024 MB, 30 s timeout as a starting point to be measured in Step 7. | x86_64 avoids cross-building wheels under Docker on Windows. Memory/timeout are guesses until measured. | Build target of the zip (Step 9). |
| M4 | Who uploads the zip, and how? | I produce `dist/optimizer-lambda.zip` plus its sha256 from a documented script; Mann's IaC uploads it. Handler: `app.handler.handler`. | Infra stays Mann's. | None. |
| M5 | IAM for the optimizer function. | Only the basic CloudWatch Logs execution role. **No** DynamoDB, **no** S3, no VPC. For my invoke test: a profile with `lambda:InvokeFunction` on that one function and read access to its log group. | Matches "proposal only, no DynamoDB write". | Add S3 read if M2 flips. |
| M6 | Bundle the shared schemas into the zip at build time? | Yes: the build copies `packages/contracts/schemas/*.json` into the artifact; nothing is duplicated in git. | One source of truth. | Build script only. |
| M7 | Route and status codes. | Internal route `POST /v1/optimize`. `200` for every valid request (including `infeasible`), `400` for schema errors, `500` for optimizer faults, error body as in `API_CONTRACT.md`. | Node can tell "bad request" from "no perfect plan". | One constant. |
| M8 | Relationship vocabulary. | Couple words are `spouse`, `partner`, `husband`, `wife`, `fiance`/`fiancee` (case-insensitive, either guest may declare it). Guardian links use `guardianGuestId`, no string needed. Please document this list in `DATA_MODEL.md` and normalise it in CSV import. | `PROJECT_BRIEF.md` itself uses `spouse` as the example. | `COUPLE_RELATIONSHIPS` in `app/solver/groups.py`. |
| M9 | Meaning of constraint subjects and `parameters`. | `guest` subjects are guest UUIDs, `family_group` subjects are `familyGroupId` strings, `relationship_group` is **not defined yet** (reported, not applied). `keep_together` = union at one table; `keep_apart` = different subjects apart. Parameters: `maxDistanceMeters` (near, proximity) and `minDistanceMeters` (avoid). Please document them. | Smallest set that makes the demo constraints work. | `app/constraints/resolve.py`, `app/solver/spatial.py`. |
| M10 | Presets and implicit rules. | **Explicit constraints only.** Node expands a preset or an AI instruction into constraints (`source: preset` / `ai`), including the guest ids for "all elderly". The optimizer applies no hidden accessibility/age/VIP rules. | The brief says a preset is "a set of editable constraints, not an opaque mode"; users can see and edit every rule. | New rule module if the team wants implicit ones. |
| M11 | `mode` and `objectiveWeights`. | `mode` is only a label. `objectiveWeights` keys will be defined in Step 7 (proposal: `spatial`, `proximity`, `movement`, `grouping`); unknown keys ignored. | Needs no schema change. | Step 7. |
| M12 | `infeasible` handling in the workflow. | `infeasible` still returns a best-effort plan. The validation Lambda should **accept** it, store it as a draft with its violations, and never auto-publish it. | Matches "return a conflict with a reason and possible alternatives". | Workflow only. |
| M13 | Capacity vs chairs. | `capacity` is authoritative; `chairs` are optional. New guests get no `chairId`; a `chairId` already on a locked or kept assignment is returned unchanged. A chair id must belong to its table (else 400). | Brief: table-level seating is the default. | Chair assignment (new work). |
| M14 | Meaning of table lock and chair lock. | Locking a table or chair **freezes the guests already there**; new guests may still use its free seats. | Nearest to "lock guests/groups/tables" in the brief. | `plan_fixed` in `app/solver/existing.py`. |
| M15 | How does Node ask for a full reshuffle of unlocked guests? | Add an **optional** request field, for example `reoptimizationMode: "keep_existing" \| "reshuffle_unlocked"` (default `keep_existing`). Until then the optimizer always keeps valid unlocked seats (the code already supports `keep_unlocked=False`). | Brief: minimise movement by default, but "re-optimize remaining" needs a way to ask. | Wire one flag. |
| M16 | Blocked-area rule. | Tables overlapping `no_placement_zone`, `walkway`, `pillar`, `entrance` or `exit` get no new guests and are reported; tables are never moved. Please confirm the type list (stage, mandap, buffet, service area are *not* checked) and whether chairs need an extra clearance margin (today: none, exact footprint). | Brief: blocked areas and walkways cannot be seating space. This is an encoded rule, not a fire-code check. | `BLOCKING_TYPES` in `app/solver/spatial.py`. |
| M17 | What "near" means and how `must` behaves for spatial rules. | Near = within `maxDistanceMeters`, default 25 % of the longer venue side (7.5 m for a 30 m venue). `must` is a strong preference (closest table wins) and an unmet `must` is an **error** that makes the result `infeasible`; it is not a filter that leaves guests unseated. | A plan is always produced, nothing is relaxed silently. | `WEIGHT`, `NEAR_FRACTION`. |
| M18 | Doc vs schema mismatches in `PROJECT_BRIEF.md`. | Fix the TypeScript sketches to match the schemas: `guestId` (not `relatedGuestId`), `rotationDegrees` (not `rotation`), no `lockedAssignmentIds`, Venue has `tables`. I follow the schemas as `AGENTS.md` says. | Avoids two sources of truth. | Docs only. |
| M19 | Bedrock candidate-constraint contract (Steps 15-16). | Node calls Bedrock. A new shared schema `candidate-constraint` = `{constraint (a SeatingConstraint with source "ai", status "pending_approval"), interpretation, ambiguities[], referencedEntities[]}`. The optimizer offers an offline `POST /v1/constraints/check` that validates references and conflicts before Node stores the pending constraint. | AI only proposes; a deterministic check runs before the user approves. | New schema (Mann) and endpoint (me). |

## For Laksh (frontend)

| # | Question | Recommendation | Why | If changed |
|---|---|---|---|---|
| L1 | Is `position` of a table or venue object its **centre**? Does `rotationDegrees` turn it around that centre? | Yes to both. The shared venue fixture only makes sense that way (stage at x=15 in a 30 m venue, chair offsets around the table centre). In Konva set `offsetX/offsetY` to half the size, or convert when drawing. | One model for 2D, 3D and the optimizer. | `app/solver/geometry.py` (one place). |
| L2 | How are violations and explanations shown? | Group by `severity` (error, warning, compromise). Use `code` for icons or links and `message` for text. Highlight `changedGuestIds`. Full list in `VIOLATION_CODES.md`. | Stable machine codes, human text. | Docs only. |
| L3 | Locks in the UI. | Show lock state from the `locked` flag of each assignment, and treat a locked table or chair as locking its occupants (see M14). A manual move must **not** lock automatically (brief). | Matches the brief. | None. |

## For the whole team

| # | Question | Recommendation |
|---|---|---|
| T1 | First end-to-end slice | Use the committed request fixture `services/optimizer/tests/fixtures/optimization-request.valid.json` (promote it to `packages/contracts/fixtures/` through Mann) so Node, web and optimizer test against the same example. |
| T2 | When Step Functions calls the optimizer for the first time | Send `existingAssignments: []`; for re-runs send the whole current draft (locked and unlocked) so unchanged guests stay put. |
| T3 | Determinism in tests | The result is identical for identical input except `generatedAt`; compare results ignoring that field. |
