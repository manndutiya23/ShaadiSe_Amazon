# Optimizer scale report (400-500 guests)

Recorded 2026-12-20 on `main` `59ba29a`. All data is synthetic. The tables below are **local measurements**; the
Node-started 450-guest run on AWS is recorded in the next section.

## Node-started 450-guest run on AWS

Run `b3ea30ff-be48-4326-bd46-d3d830090941`, 2026-12-20 10:54 UTC, started by Laksh from the web app (their report: signed
in with the test user, venue saved, 450 guests imported through S3, browser calls sent through a local proxy because of
the CORS preflight problem). Read back from the AWS console, without changing anything:

* Step Functions: `Succeeded`, 2.464 s.
* Optimizer log: `outcome=completed durationMs=370.4 guests=450 tables=59 assigned=450 unassigned=0 violations=0`.
* Execution output: 450 assignments for 450 different guests on 45 tables, at most 10 on a table (the demo tables used
  hold 10), no violations, no locks, no chair IDs, `familiesTogether` 1.

Laksh also measured about 4 s from the click to the result in the browser (their measurement; event
`eb34763e-e05a-4343-b671-73dec3c210c0`).

**Not done:** `find_problems` against this run's S3 snapshot (the snapshot was not opened), and the Lambda memory and
billed-time line. This is one run, not a benchmark.

## Reproduce

From `services/optimizer` with the virtual environment active:

```powershell
python -m tools.scale_report --csv shaadise-synthetic-guests.csv
```

* `synthetic-*` cases: `tools/synthetic.py`, seed 7. The same request every time.
* `web-csv*` cases: the web app's **Download sample CSV (450 synthetic guests)** button, read by the web app's own
  import code with its demo venue and no seating rules. SHA-256 of the file used here:
  `1d2c32d4ae8d01235700cd6893e7d1173c00d7e3c8f596a90c33ada97f395d02`. Needs Node.
* `*-reoptimize`: a second run over the first answer with manual locks, a locked table and some cancellations.
* `infeasible-500`: 500 guests with seats for only 400.

Each case ran 5 times, each in a new Python process with a different hash seed; the fifth also had guests, tables and
rules in shuffled order. "Same answer" means all five results were identical apart from `generatedAt`. Runtime covers
one call to `app.handler` (checksum, validation, solving, result validation), without Python start-up or S3.

"Checker" is `find_problems` in `tools/verify_workflow.py`, written separately from the solver: schema, one seat per
active guest, table capacity, chair use, unchanged locked assignments, unseated guests named in an error, and unmet
`must` keep-together, keep-apart and must-not-sit rules reported.

Machine: Windows AMD64, 16 logical CPUs, Python 3.14.11.

### Data

|  | synthetic-400 | synthetic-450 | synthetic-450-reoptimize | synthetic-500 | infeasible-500 | web-csv | web-csv-reoptimize |
| --- | --- | --- | --- | --- | --- | --- | --- |
| guests | 400 | 450 | 450 | 500 | 500 | 450 | 450 |
| cancelled | 8 | 9 | 13 | 10 | 10 | 0 | 4 |
| families | 115 | 128 | 128 | 144 | 144 | 117 | 117 |
| largest family | 8 | 8 | 8 | 8 | 8 | 8 | 8 |
| elderly / child | 24 / 154 | 27 / 175 | 27 / 174 | 28 / 192 | 28 / 192 | 46 / 77 | 46 / 77 |
| VIP | 3 | 3 | 3 | 3 | 3 | 12 | 12 |
| wheelchair | 10 | 12 | 12 | 10 | 10 | 4 | 4 |
| diets | jain 40, non_vegetarian 133, vegan 32, vegetarian 187 | jain 40, non_vegetarian 165, vegan 32, vegetarian 204 | jain 39, non_vegetarian 164, vegan 31, vegetarian 203 | jain 46, non_vegetarian 181, vegan 39, vegetarian 224 | jain 46, non_vegetarian 181, vegan 39, vegetarian 224 | jain 20, non_vegetarian 171, vegan 36, vegetarian 223 | jain 20, non_vegetarian 170, vegan 36, vegetarian 220 |
| guardian links | 154 | 175 | 174 | 192 | 192 | 0 | 0 |
| must-not-sit pairs | 6 | 6 | 6 | 6 | 6 | 0 | 0 |
| tables / seats | 45 / 450 | 50 / 500 | 50 / 500 | 50 / 500 | 40 / 400 | 59 / 596 | 59 / 596 |
| venue objects | dance_floor, entrance, exit, stage, walkway | dance_floor, entrance, exit, stage, walkway | dance_floor, entrance, exit, stage, walkway | dance_floor, entrance, exit, stage, walkway | dance_floor, entrance, exit, stage, walkway | buffet, dance_floor, decoration, entrance, exit, mandap, no_placement_zone, pillar, service_area, stage, walkway | buffet, dance_floor, decoration, entrance, exit, mandap, no_placement_zone, pillar, service_area, stage, walkway |
| rules (must / prefer / low) | 3 / 6 / 0 | 3 / 6 / 0 | 3 / 6 / 0 | 3 / 6 / 0 | 3 / 6 / 0 | 0 / 0 / 0 | 0 / 0 / 0 |

### Results

| case | status | active | seated | unseated | tables used | over capacity | locked in | checker |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| synthetic-400 | completed | 392 | 392 | 0 | 40 | 0 | 0 | PASS |
| synthetic-450 | completed | 441 | 441 | 0 | 45 | 0 | 0 | PASS |
| synthetic-450-reoptimize | completed | 437 | 437 | 0 | 45 | 0 | 63 | PASS |
| synthetic-500 | completed | 490 | 490 | 0 | 49 | 0 | 0 | PASS |
| infeasible-500 | infeasible | 490 | 400 | 90 | 40 | 0 | 0 | PASS |
| web-csv | completed | 450 | 450 | 0 | 45 | 0 | 0 | PASS |
| web-csv-reoptimize | completed | 446 | 446 | 0 | 45 | 0 | 65 | PASS |

### Violations reported

| severity and code | synthetic-400 | synthetic-450 | synthetic-450-reoptimize | synthetic-500 | infeasible-500 | web-csv | web-csv-reoptimize |
| --- | --- | --- | --- | --- | --- | --- | --- |
| compromise CONSTRAINT_NOT_MET | 3 | 2 | 2 | 2 | 2 | 0 | 0 |
| compromise FAMILY_SPLIT | 0 | 0 | 0 | 0 | 3 | 0 | 0 |
| error INSUFFICIENT_CAPACITY | 0 | 0 | 0 | 0 | 1 | 0 | 0 |
| warning GROUP_SPLIT | 0 | 0 | 0 | 0 | 4 | 0 | 0 |
| warning LOCKED_GUEST_CANCELLED | 0 | 0 | 2 | 0 | 0 | 0 | 2 |

### Repeatability and runtime

| case | runs | same answer | answer id | median ms | min ms | max ms |
| --- | --- | --- | --- | --- | --- | --- |
| synthetic-400 | 5 | yes | 40d6ea429267 | 176 | 81 | 356 |
| synthetic-450 | 5 | yes | 1a31333a368f | 407 | 262 | 442 |
| synthetic-450-reoptimize | 5 | yes | 4790000b57fe | 402 | 372 | 410 |
| synthetic-500 | 5 | yes | a1d0289e826f | 467 | 436 | 520 |
| infeasible-500 | 5 | yes | ad047ddf936a | 394 | 290 | 424 |
| web-csv | 5 | yes | e086ba024f09 | 511 | 490 | 550 |
| web-csv-reoptimize | 5 | yes | 36958afecced | 511 | 364 | 548 |

## Sample CSV through the Node importer

The same file passed the row checks of `apps/api/src/csv-ingestion.ts` (run locally with the AWS SDK stubbed, so no
upload or database write was tested): 450 rows, 450 importable, 0 invalid, 0 duplicates, 450 warnings. Every warning is
"Gender is not part of the canonical Guest schema and was not imported."

## Local end-to-end check with the pending web and API branches

2026-12-20, one-off harness (not committed). Merged `main` `59ba29a`, `feat/web-event-context` `56e7a04` and
`feat/api-owner-event-discovery` `e2712ca` (clean merge, typecheck passed). The web client functions called the
deployed-app code (`apps/api/src/aws-app.ts`) with a fixed test identity; DynamoDB, S3 and Step Functions were replaced
by memory, and the workflow step ran the real `app.handler` on the input and snapshot Node wrote.

| Step | Result |
|---|---|
| Create event, list it in `/me/events` | owner role |
| Save and read back the demo venue | ok |
| Import the 450-guest sample CSV (web column mapping, import handler) | 450 imported, 0 invalid |
| Read guests back through the paged route | 450 |
| Optimize through Node, no rules | 450 seated, 0 violations, snapshot about 180 KiB |
| Optimize again with 50 locked guests | 450 seated, no locked guest moved |
| Optimize with "elderly near entrance" (`prefer`) | 450 seated, 1 `compromise`: 12 of 46 more than 15 m away |
| Apply the first run to a seating draft and read it | 450 assignments |

The checker passed on all three optimizer results. **Not covered:** Cognito sign-in, IAM permissions, S3 CORS, the
deployed Step Functions definition and Lambda versions, and the browser screens.

## How seats are chosen (for the demo)

1. Hard limits first: a table never exceeds its capacity and a guest is seated once. Locked guests do not move.
2. Couples, guardians with their children and `must` keep-together groups are one block, split only if no table fits.
3. A family goes to one table when one can hold it; otherwise it is split into as few nearby tables as possible.
4. Seating rules (near stage, near entrance, accessible route, dietary grouping and so on) steer which table is picked.
   `must` weighs most, then `prefer`, then `low`. New guests are not put on tables that overlap a walkway, entrance,
   exit, pillar or no-placement zone.
5. Anything that could not be met is returned as a violation: `error` for a hard requirement, `compromise` or `warning`
   for the rest. Nothing is relaxed silently.

It is a deterministic greedy method: no LLM assigns seats, and it does not claim to find the best possible plan.

## For the joint Node-started run

1. Sign in on the web app in AWS mode, import the sample CSV, add no rules for the first run, and generate seating.
2. Expected from the local run above: 450 seated, 0 unassigned, 0 violations. A new import gives guests new IDs, so
   the counts should match but who sits where may differ.
3. To compare exactly, download that run's snapshot and execution output and run
   `python -m tools.verify_workflow --check <snapshot.json> <output.json>`.
4. Record the run ID, Step Functions status and duration, and the optimizer's CloudWatch `event=optimize` line.

## Limitations

* Timings are from one laptop. They are not Lambda timings and include no cold start or network.
* The web CSV import creates no spouse or guardian links, so only `familyGroupId` keeps people together in `web-csv`.
  Couple and guardian handling is exercised by the synthetic cases.
* The optimizer assigns tables, not chairs. A chair ID is kept only if a locked or kept assignment already has one.
* Synthetic data has at most 3 `must` rules per case; larger rule sets were not measured at this size.
* The checker does not judge soft preferences or walking routes, and this is not a venue-safety check.
