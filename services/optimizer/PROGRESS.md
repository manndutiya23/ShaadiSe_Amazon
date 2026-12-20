# Optimizer progress (Gandharva)

Owner: Gandharva. Path: `services/optimizer/**`. Branch: `feat/optimizer-seating-and-lambda-handler`.
Only evidence-backed statements go here. Nothing here is deployed to AWS.

## Done

- **Step 0 — local setup baseline** (2026-12-17)
  - Python 3.14.11 installed (user scope) and `services/optimizer/.venv` created.
  - Pinned runtime deps from `requirements.txt` install cleanly on Python 3.14.11
    (fastapi 0.168.1, uvicorn 0.58.0, mangum 0.22.0, pydantic 2.14.4).
  - `GET /health` verified locally: HTTP 200, `{"status":"ok","service":"shaadise-optimizer"}`
    (uvicorn on 127.0.0.1:8000).
  - Added `requirements-dev.txt` (pytest 9.2.0, httpx2 2.18.1 (Starlette deprecates plain httpx for TestClient)), `pytest.ini`, `tests/test_health.py`.

- **Step 1 — contract validation and `POST /v1/optimize` skeleton** (2026-12-17)
  - `app/core/contracts.py` loads the 14 canonical schemas from `packages/contracts/schemas/`
    (nothing redefined) and validates with JSON Schema Draft 2020-12, `uuid` and `date-time` formats on.
    Lookup order: `SHAADISE_SCHEMA_DIR`, bundled `app/contract_schemas` (Lambda build will copy it), repo path.
  - `POST /v1/optimize`: validates request, calls `optimize()`, validates result before returning.
    Errors use the `docs/API_CONTRACT.md` envelope (`error.code/message/details`, `requestId`; `x-request-id`
    header; changed in the review fixes below: ids are now always server-made). Error details hold JSON pointers and rule names only, never submitted values.
  - `optimize()` started as a placeholder returning a schema-valid `status: "failed"` / `NOT_IMPLEMENTED` result
    (replaced from Step 2 on).
  - Added synthetic fixture `tests/fixtures/optimization-request.valid.json` (10 guests, 4 tables, 3 venue objects,
    3 constraints) and `jsonschema==4.26.0` to `requirements.txt`.
  - Evidence: `pytest` 23 passed. Live check with uvicorn: valid fixture gives 200 with a schema-valid result;
    guest with numeric `age` gives 400 `VALIDATION_ERROR` pointing at `/guests/0`.
  - The 4 committed shared fixtures (guest, optimizer-guest, venue, constraint) all validate against their schemas.

- **Step 2 — baseline deterministic assignment** (2026-12-17)
  - `app/solver/assign.py`: pure, input-order independent. Active guests sorted by family then id; tables sorted by
    natural label order then id; each table filled up to `capacity`. Cancelled guests are never seated.
  - Not enough total capacity gives `status: "infeasible"`, a partial proposal, and an `INSUFFICIENT_CAPACITY`
    error violation listing the unseated guests. Otherwise `completed`. `metrics` are filled in.
  - `existingAssignments` (locks) are refused with `failed / NOT_IMPLEMENTED` until Step 5, so a lock is never
    silently ignored.
  - `app/core/semantics.py` rejects duplicate guest or table ids (400), which the schema cannot express.
  - Evidence: `pytest` 34 passed. Mutation check: allowing one seat over capacity made 4 tests fail; restored.
    Live uvicorn check on the fixture: `completed`, 10 assigned, 3 of 4 tables used, 0 violations.
  - This is **not** a good seating plan yet: it ignores families, constraints and venue geometry. The 450-guest test
    checks correctness only; no performance has been measured.

- **Step 3 — families, couples, guardians, family splitting** (2026-12-17)
  - `app/solver/groups.py` builds *units* (guests who must not be separated): couple links from
    `relationshipToGuests` plus `guardianGuestId` links, merged transitively. Unknown or cancelled references are ignored.
  - `app/solver/assign.py`: families are placed largest first. A family goes whole to the tightest table that fits it.
    If none fits, it is split along unit boundaries into as few tables as possible. A unit is only broken if no table
    has room for it; that is reported as a `GROUP_SPLIT` warning.
  - Splits are reported: each family seated at more than one table gets a `FAMILY_SPLIT` violation (severity
    `compromise`) and an explanation such as "spread over 2 tables (3 + 3)". Fully unseated groups are not called splits.
  - Evidence: `pytest` 46 passed. Mutation checks: ignoring guardian links failed 4 tests, ignoring couple links
    failed 6, first-fit instead of best-fit failed 1. Two tests passed by luck of id order at first; I made partners
    non-adjacent so only real couple detection can pass them.
  - Live uvicorn check on the fixture: `completed`, all 4 families at one table, 3 of 4 tables used, 0 violations.
  - Still not implemented: constraints (Step 4), locks (Step 5), venue geometry (Step 6), soft preferences (Step 7).
    Tables are chosen by label order only, so family tables are not yet placed near each other.

- **Step 4 — hard constraints and conflict detection** (2026-12-17)
  - `app/constraints/resolve.py` turns active `keep_together` / `keep_apart` constraints (plus each guest's
    `mustNotSitWithGuestIds`) into guest sets. `app/solver/groups.py` glues guests into blocks with precedence:
    must-apart rules > hard keep_together > couple/guardian units. `app/solver/assign.py` never puts a must-apart pair at
    one table. `app/constraints/evaluate.py` re-checks the finished proposal, so a broken hard rule is always reported.
  - New violation codes: `CONSTRAINT_CONFLICT` (error: a hard keep_together clashes with a must-apart rule; the
    apart rule wins and the clashing constraint is not applied), `CONSTRAINT_VIOLATED` (error, hard constraint unmet,
    e.g. a group bigger than any table), `CONSTRAINT_NOT_MET` (compromise, soft constraint unmet),
    `MUST_NOT_SIT_WITH_VIOLATED` (error), `HARD_CONSTRAINT_UNSATISFIABLE` (error: seats exist but apart rules forbid
    them), `CONSTRAINT_SUBJECT_UNKNOWN` and `CONSTRAINT_NOT_APPLIED` (warnings), and `GROUP_SPLIT` when an apart rule
    forces a couple/guardian group apart.
  - `status` is now `infeasible` if any guest is unseated or any violation has severity `error`; the proposal is still a
    best effort. Warnings and compromises keep `completed`.
  - Evidence: `pytest` 63 passed. Mutation checks: ignoring apart rules in placement failed 7 tests, in block merging
    failed 2, and silencing the evaluator failed 3. Live uvicorn: the fixture is `completed` with its must-keep-together
    and must-not-sit-with rules honoured; a request with a conflicting keep_together/keep_apart pair is `infeasible`
    with a `CONSTRAINT_CONFLICT` error.
  - Limits: the placement is a greedy heuristic, not an exact solver. A `HARD_CONSTRAINT_UNSATISFIABLE` result means this
    method found no seat, not that none exists. `prefer` / `low` constraints are only reported (Step 7 optimises them).
    Spatial constraint types are counted in the explanations and not applied (Step 6).

- **Step 5 — locks, kept assignments, targeted re-optimization** (2026-12-17)
  - `app/solver/existing.py` decides which existing assignments stay: locked ones always (own `locked` flag, or its
    table is `locked`, or its chair is `locked`); unlocked ones stay while still valid, to minimise movement. An
    unlocked assignment is released only for: cancelled/unknown guest, missing table, table over capacity, a
    must-not-sit clash with a locked or earlier seat, or splitting a hard keep_together set (it then moves to the
    anchor table: a locked member's table, else the table with most members).
  - `app/solver/assign.py` takes the fixed seats as given. Guests who are not yet seated (new, released, unassigned)
    join already seated partners first, then the family's main table, then the normal best-fit rules. Found and fixed
    a gap while testing: tables of already fully seated family members were not counted as family tables.
  - Result: fixed guests keep their original record (source, lock flag, chair id). `changedGuestIds` = guests newly
    seated, moved, or whose seat was released (cancelled/unknown). Re-running a result as `existingAssignments`
    changes nothing.
  - New violation codes: `LOCKED_OVER_CAPACITY` (error: capacity wins, the extra locked guests are released),
    `LOCKED_TABLE_MISSING` (error), `LOCKED_GUEST_CANCELLED` (warning). Hard-constraint conflicts and unmet hard
    constraints now also add an "Alternatives" sentence to the explanations (the brief asks for alternatives).
  - `GROUP_SPLIT` is now computed from the final seating for every couple/guardian group, so it also covers splits
    that come from existing seats.
  - Request semantics: duplicate guest or chair in `existingAssignments`, or a chair that is not on its table, give
    400. `optimize(..., keep_unlocked=False)` exists for a full reshuffle of unlocked guests but is NOT reachable from
    the API (see open questions).
  - Evidence: `pytest` 85 passed. Mutation checks: never keeping unlocked seats failed 5 tests, ignoring locks failed 7,
    ignoring table/chair locks failed 2 (after I strengthened a chair-lock test that had passed by luck), removing
    "join seated relatives" and "family tables from seated members" each failed a dedicated test, and breaking
    `changedGuestIds` failed 16. Scale tests: with 1 in 7 seats locked and 4 guests cancelled, only those 4 changed
    and every locked record was identical; adding 15 new guests changed only those 15; shuffling input order gave
    identical output. Live uvicorn on the fixture: re-run gave `changed: []`; lock + cancel + new Mehta cousin gave
    `changed` = the cancelled guest and the new guest, new cousin seated at the Mehta table, lock preserved.
  - Limits: unlocked couple/guardian groups that are already split in the existing plan are reported (`GROUP_SPLIT`)
    but not repaired; only hard keep_together splits are repaired. Still greedy, not exact.

- **Step 6 — spatial scoring from venue geometry** (2026-12-17)
  - `app/solver/geometry.py`: rotated rectangles, point-to-rectangle distance, overlap tests (metres, +Y down,
    rotation clockwise, position = centre). `app/solver/spatial.py`: `near_entrance`, `near_stage`, `accessible_route`,
    `avoid_activity_area` and `family_proximity` are scored by distance from a table's centre to the target object
    (explicit `targetObjectId`, else the nearest object of the default type). Priority weights: must 10, prefer 3, low 1.
  - Placement: families covered by spatial rules go first (must, then prefer, then low); each picks the table with the
    lowest spatial cost before any packing rule. Split families now open their next table near their first one (before:
    label order). Existing kept seats are never moved for geometry; they are reported if they miss a wish.
  - Tables overlapping `no_placement_zone`, `walkway`, `pillar`, `entrance` or `exit` get no new guests
    (`TABLE_IN_BLOCKED_AREA`); unlocked guests there are moved, locked ones stay and make the result an error. Tables are
    never moved. Unknown/missing targets give warnings (`CONSTRAINT_TARGET_UNKNOWN` / `_MISSING`).
  - Unmet spatial constraints are reported like the others (`must` -> `CONSTRAINT_VIOLATED` error + Alternatives text;
    prefer/low -> `CONSTRAINT_NOT_MET` compromise). Default "near" radius is 25 % of the longer venue side; override with
    `parameters.maxDistanceMeters` / `minDistanceMeters`.
  - Evidence: `pytest` 110 passed. Mutation checks: spatial cost forced to 0 failed 11 tests, ignoring priority order 1,
    ignoring split-family proximity 1, using blocked tables 3, keeping unlocked guests at blocked tables 1, not reporting
    spatial misses 2, flipping rotation direction 2 and 1 (my first flip test was not caught, so I added a
    direction-sensitive rectangle test). Live uvicorn on the fixture: the wheelchair guest sits at table 3 (closest to the
    entrance); moving the entrance to the top-left moved the guest to table 1; putting a no-placement zone on table 3
    moved them to table 2 with a `TABLE_IN_BLOCKED_AREA` warning and a `CONSTRAINT_NOT_MET` compromise.
  - Size data point (this laptop, one run, not a benchmark): 450 guests + 50 tables with chairs = 174 KiB request,
    81 KiB result, schema validation 0.20 s, optimize 0.03 s.
  - Limits: distance is table centre to target rectangle (chairs not modelled); no walking-path or sight-line model; only
    the five spatial types above; this is not a fire-code, accessibility-code or venue-safety check.
  - New docs: `VIOLATION_CODES.md` (for Laksh and Mann) and `DECISIONS_TO_CONFIRM.md` (every open assumption with my
    recommendation, grouped by Mann / Laksh / team).

- **Step 7 — soft preferences, objectiveWeights, satisfaction metrics, 400-500 guest data** (2026-12-17)
  - `app/solver/prefs.py` (soft rules), `app/solver/scoring.py` (spatial + soft in one scorer, `objectiveWeights`),
    `tools/synthetic.py` (seeded 400-500 guest wedding), `tools/benchmark.py`.
  - Soft rules now steer table choice: `keep_together` / `keep_apart` with priority `prefer` or `low`, each guest's
    `preferredCompanionIds` (treated as mutual), `dietary_grouping` and `age_preference`. All of them only choose between
    tables that already have room: they never override capacity, locks, hard constraints or family cohesion.
  - `objectiveWeights` (proposal, nothing in the schema defines keys): `spatial`, `proximity`, `grouping`, `dietary`,
    `age`, each a multiplier that defaults to 1. `0` switches that kind of steering off (misses are still reported).
    Unknown keys are ignored and named in the explanations.
  - `metrics.softPreferenceSatisfaction` (schema: free keys, each 0..1): `familiesTogether`,
    `couplesAndGuardiansTogether`, `keepTogether`, `keepApart`, `preferredCompanions`, `dietaryGrouping`,
    `agePreference`, `spatial`. A key appears only when there is something to judge. `must` rules are not in this metric;
    they are errors in `violations`.
  - Looking ahead: a greedy packer used to fill the first family's table and strand its wish partner. Now (a) families in
    one soft rule are placed one after another, (b) the first family leaves room for its partners and (c) a half-seated wish
    holds the missing members' seats against strangers. These holds are part of the weighted cost, and they switch
    themselves off as the venue fills (none at 3 % spare seats or less, full at 8 % or more), because keeping families
    whole matters more than a wish. I measured that, see below.
  - Dietary/age rules (ASSUMED, not in the contract): subjects are split by `dietaryPreference` / `ageGroup`;
    `parameters.mode` = `"together"` (default) or `"separate"`. With `must` they cannot be a filter, so an unmet one is an
    error (`CONSTRAINT_VIOLATED`) like the other `must` rules.
  - Evidence: `pytest` 139 passed. Mutation checks, all caught by a test: scorer cost 0, seat holds off, partner
    lookahead off, hold ignores spare room, half-seated holds off, objectiveWeights ignored, spatial weight ignored,
    keep_apart pushed together, wish not mutual, wrong satisfaction share, must grouping not reported, separate mode
    ignored, hard rules counted in the soft metric, attribute ordering off. Five of these were first MISSED; I added
    tests until each failed.
  - Measured, 30 seeds x 400/450/500 guests (90 runs, this laptop, not a benchmark of AWS): every run `completed`; family
    splits 1 of 90 (a 98 %-full venue); mean `keepTogether` 0.77 (0.70 with reservations off, 0.81 when always on but then
    10 of 90 families split, which is why the spare-seat switch exists); mean `spatial` 0.79; `dietaryGrouping` 0.60;
    `preferredCompanions` 0.29 (about 59 wishes compete for few free seats, so low values are normal).
  - Timing (`tools/benchmark.py`, median of 5, one laptop, single run each, noisy between runs): 400 guests 0.05 s,
    450 guests 0.06 s, 500 guests 0.06 s to optimise; schema + semantic validation 0.05-0.09 s; request 126-154 KiB.
    Live `POST /v1/optimize` with 450 guests through uvicorn on localhost: HTTP 200 in 0.14-0.20 s, 80.6 KB response.
    This is **not** a Lambda number (cold start, memory size and API Gateway are not included).
  - Limits: greedy, so one wish can still lose to another; the weights are my defaults and are not tuned on real
    weddings; `must` dietary/age and `must` spatial rules are strong preferences, not filters; synthetic data only.

- **Step 8 — Lambda handler (local only; nothing deployed)** (2026-12-17)
  - `app/handler.py`, handler path **`app.handler.handler`**. One function, two kinds of event:
    (1) HTTP-style events (API Gateway REST v1, HTTP API v2, Function URL; they carry `requestContext`, `httpMethod` or
    `rawPath`) go to Mangum and the same FastAPI app as local development; (2) anything else is treated as a raw
    `OptimizationRequest`: the event is the request and the return value is the `OptimizationResult`.
  - Raw errors are exceptions so a state machine can `Catch` them by name: `InvalidOptimizationRequest` (the message lists
    JSON pointers and rule names only, never submitted values) and `OptimizerFailure` (our result broke the contract).
  - New `app/core/service.py` is the single pipeline (validate request, semantic checks, optimize, validate result) for
    both entry points, so they cannot drift apart. `app/api/optimize.py` shrank to HTTP plumbing.
  - Logging: one line per invocation, `event=optimize outcome=completed|rejected|invalid_result entry=http|invoke
    requestId=... durationMs=... runId=... resultStatus=... guests=N tables=N assigned=N unassigned=N violations=N`. Only
    counts and ids; no guest data (the optimizer's guest has no names anyway). The logger sets itself to INFO because
    Lambda's root logger starts at WARNING. On Lambda, `requestId` is the Lambda request id (so a log line matches a
    CloudWatch invocation). (Review fixes below: a caller-sent `x-request-id` is no longer used.)
  - Evidence: `pytest` 164 passed (25 new in `tests/test_handler.py`: raw, HTTP API v2, REST v1, base64 body, 400 envelope,
    health, 404/405, request ids, no network connection opened, log content). Mutation checks: all 12 caught (event
    detection flipped three ways, raw errors returned instead of raised, non-dict event accepted, context request id
    ignored, logger level, result validation removed, success log removed, guest ids in the log, request validation
    removed). `python tools/smoke_local.py` calls the handler with 6 events; all passed on the fixture and on a 450-guest
    synthetic request. Live `uvicorn app.main:app` still serves `/health` and `POST /v1/optimize` (HTTP 200).
  - Not proven: Mangum was tested with hand-written event samples, not with events captured from real API Gateway;
    nothing ran in a Lambda runtime (that is Step 10 in the emulator and Step 13 on AWS).
  - Limits: the "raw vs HTTP" test is by key (`requestContext`, `httpMethod`, `rawPath`); a raw request that someone
    extends with such a key would be routed to Mangum, but the request schema forbids extra properties anyway.

- **Review fixes after Mann's feedback** (2026-12-17)
  - Mann asked for: fix unexpected exception handling and add the missing tests; update README and progress docs; sync with
    latest `main` and rerun all tests. Done as below (local evidence only).
  - **Gaps found and fixed.** Before: any unexpected exception (a bug in the solver or in validation) over HTTP produced
    Starlette's plain-text 500, not the shared envelope, with no log line carrying the request id; on a raw Lambda invoke
    it escaped as the original exception, so its class and message would reach the caller (and a Step Functions
    state's error output). Unknown routes and wrong methods returned FastAPI's `{"detail": ...}`, not the envelope. A
    caller-supplied `x-request-id` was trusted and written into logs (forgeable, newlines possible), unlike the Node API
    which generates ids server-side.
  - **Now:** `run_optimization` turns every unexpected exception into `UnexpectedFailure` after one ERROR log line
    (`outcome=failed`, `errorName`, stack, same `requestId`). `RequestRejected` stays 400. Both entry points handle the new
    `OptimizerFault` base (`ResultInvalid` and `UnexpectedFailure`): HTTP gives the generic 500 envelope, raw invoke raises
    `OptimizerFailure` with fixed text. New `app/api/errors.py` holds the envelope, the server-made request id (Lambda
    request id when behind API Gateway, else a uuid), a 404/405 envelope and a catch-all handler for bugs outside the
    pipeline. Error codes now match the Node API: `INTERNAL_SERVER_ERROR` (was `INTERNAL_ERROR`) and `NOT_FOUND`;
    `METHOD_NOT_ALLOWED` is mine (the API contract defines none).
  - **Evidence:** `pytest` 182 passed (164 before; 18 new in `tests/test_failures.py`, 3 existing tests updated for the new
    id rule and error code). New tests cover: solver bug and validation bug over HTTP, raw invoke and through the gateway;
    generic text with no leaked message, class or traceback; the real cause and request id in the log with the stack;
    a bad request still 400 when the solver would also crash; catch-all handler; 404/405 envelopes; JSON bodies that are not
    requests (`[]`, `null`, `42`, string, `{}`); forged `x-request-id` ignored; one id per request.
    Mutation checks: 14 more mutations tried; the first run MISSED two, so I added a test (one id per request: the id used
    while working equals the id returned) and re-checked the handler `from None` mutation; all caught after that. One
    service-level mutation (`from exc` instead of `from None`) is harmless because the handler cuts the chain.
  - **Sync with main:** merged `origin/main` at `e3719a8` (it only changed `apps/api/**`; no conflict, none of my files
    touched). `pytest` rerun after the merge: 182 passed. Only `services/optimizer/**` differs from `main`.
  - **README rewritten** (it still said the scaffold had no seating algorithm): stack, setup, tests, entry points, error
    table, layout, honest "not done yet" list.
  - Limits: the log line holds the exception class and stack, which can contain ids from the request; logs stay inside
    CloudWatch and are never returned. Not tested on a real Lambda runtime.

- **Step 9 — reproducible Lambda zip with Docker (build only; nothing uploaded)** (2026-12-18)
  - `python scripts/build_lambda_zip.py build` pulls `public.ecr.aws/lambda/python:3.14` (linux/amd64, Python 3.14.11,
    digest `sha256:ac9733382b5be786342d4b61733b9ffac44c1d8868158137052ac542b20437f7`), installs the runtime dependencies
    inside it, adds `app/` and copies the 14 canonical schemas into `app/contract_schemas/` at build time (not committed).
  - Dependencies: `requirements-lambda.in` (fastapi, mangum, jsonschema, same pins as `requirements.txt`; **`uvicorn` is not
    packaged**) and `requirements-lambda.x86_64.lock` (17 packages, exact versions, sha256 hashes, made by
    `scripts/build_lambda_zip.py relock` inside the image; pip installs with `--require-hashes`).
  - Reproducible by construction: pinned hashed packages, sorted entries, fixed timestamps (1980-01-01), fixed Unix
    permissions, no `.pyc`, CRLF turned into LF for `.py`/`.json` (a Windows checkout has CRLF).
  - **Result on this machine:** `dist/optimizer-lambda-x86_64.zip` 3,904,786 bytes (3.72 MiB; limit 50 MiB direct upload),
    12.2 MB unzipped (limit 250 MiB), 610 files, sha256 `0e5070873c2fb1d97136e459d05c650353a612e39b74cfa5ffb9b20035137317`,
    content digest `9ed032dca275b15d4b2c75b6c340010d8f452b6a4df70f317d11980da5350e91`. Three builds (one into another
    folder) gave the identical sha256. The compiled modules are `linux-gnu` x86_64 (`pydantic_core`, `rpds`).
  - Import check inside the Lambda image with the network disabled: `app.handler.handler` imports and the schemas resolve
    to `/var/task/app/contract_schemas` (so the build-time copy works). This is an import check only; invoking the handler
    in the emulator is Step 10.
  - Evidence: `pytest` 207 passed (25 new in `tests/test_build_script.py`, no Docker needed: LF normalising, determinism,
    fixed zip metadata, what is and is not packed, stale schema copy ignored, package checks, lock has a hash for every
    package and includes the direct dependencies, no uvicorn). Mutation checks: 17 tried; the first run MISSED "caches inside
    app/ packed" (the test relied on the real folder having none), I added a test with a fake folder and it is caught.
  - Limits: the zip sha256 is stable on this machine; another machine with a different zlib could produce different
    compressed bytes, so compare the content digest too. Only `x86_64` is built (arm64 needs its own lock and build; the
    architecture is Mann's decision). The base image is pulled by tag (its digest is printed and recorded above), and the
    image itself is not part of the zip. Not uploaded anywhere; no AWS call was made.

- **Step 10 — smoke test of the zip in the Lambda emulator (local Docker; no AWS)** (2026-12-18)
  - `python scripts/smoke_lambda_rie.py` builds a throw-away image (`FROM public.ecr.aws/lambda/python:3.14`, `COPY` the
    unzipped package to `/var/task`), runs it with `--read-only`, a 512 MiB `/tmp` tmpfs and a 1024 MiB memory limit, and
    calls `app.handler.handler` through the emulator's invoke API. It removes the container and image it created.
  - **Result: 12 of 12 checks passed** on the real zip (sha256 `0e50708...7317`): HTTP API v2 health (first call), raw
    request (valid result and **the same plan as the local code**, ignoring `generatedAt`), raw 450-guest request
    (`completed`, 441 assigned, 83 KiB response, same plan as local), HTTP API v2 and REST v1 POST, HTTP 400 and 404
    envelopes, raw invalid request and a non-object event (both raise `InvalidOptimizationRequest`, which the emulator reports as
    a function error with that `errorType`), no file written (`docker diff` empty on a read-only root fs), every optimizer
    log line carries the request id of its own invocation (6 lines in 9 invocations, 0 mismatches; that id is the
    `aws_request_id` of the Lambda context, as assumed in M24), and no guest id in the log.
  - **Negative control:** the same script on a zip with the schemas removed FAILED 6 checks (handler imports, but every
    request becomes the generic `OptimizerFailure` / HTTP 500), so the smoke test does catch a broken package.
  - Sample log line as the emulator printed it: `[INFO] <time> <requestId> event=optimize outcome=completed entry=invoke
    requestId=<same id> durationMs=... runId=... resultStatus=completed guests=10 ...` between `START` and `END`/`REPORT` lines.
  - Timings (this laptop, emulator, **not Lambda**): first call 1.7 s, later calls 15-20 ms for the 10-guest fixture and about
    170 ms for 450 guests; container peak memory 56 MiB (cgroup). Note: a first attempt that bind-mounted the folder from
    Windows took 18.7 s for the first call; that was Docker file sharing, not the optimizer, and is not used. The package has
    no `.pyc` files (so it is reproducible); precompiling hash-based `.pyc` could shorten a real cold start. That is
    unmeasured and left for Step 13.
  - Differences from real Lambda that I know of: the emulator sends no `X-Amz-Function-Error` header on a raise (real Lambda
    does; the script also accepts the body `errorType`), its `REPORT` memory fields are not meaningful, and there is no IAM,
    VPC, API Gateway or CloudWatch.
  - Evidence: `pytest` 216 passed (9 new in `tests/test_rie_script.py`: function-error detection against a fake invoke
    server, request-id log check, `strip_time`). 8 mutations tried, all caught.

- **Step 13 (first part) — deployed to real AWS and invoked; done by hand in the console** (2026-12-18)
  - Mann gave me an IAM user in the team AWS account and asked me to put the optimizer on Lambda. I created exactly these
    resources in **ap-south-1 (Mumbai)**, all named `shaadise-optimizer*`, and touched nothing else in the account (it also
    holds other people's functions and roles):
    1. IAM role `shaadise-optimizer-lambda-role`: trusted entity `lambda.amazonaws.com`, only the AWS managed policy
       `AWSLambdaBasicExecutionRole` (CloudWatch Logs write). No DynamoDB, S3, Bedrock or other permission.
    2. Lambda function `shaadise-optimizer`: runtime Python 3.14, x86_64, handler `app.handler.handler`, 1024 MB, 30 s timeout,
       512 MB ephemeral storage, zip upload of `dist/optimizer-lambda-x86_64.zip` (3.7 MB), no environment variables, no VPC,
       no Function URL, no API Gateway, no trigger.
    3. CloudWatch log group `/aws/lambda/shaadise-optimizer` (created by Lambda), retention set to 14 days.
  - **The deployed code is the local zip:** the Code SHA-256 shown by Lambda is `DlBwhzwvsdlxNuRZ0FxlA1OmEuObdM+l/7myADUTcxc=`,
    which is the base64 form of my zip's sha256 `0e5070873c2f...7317`.
  - **Three real invocations from the Lambda console test tab** (synthetic data only):
    1. Raw `OptimizationRequest` (the 10-guest fixture): "succeeded", Duration 26.20 ms, Init Duration 1486.77 ms (cold
       start; AWS labels it "Slow cold start"), Max Memory Used 90 MB. Request ID `f2794cf2-9383-4fa6-ba1d-17f2cd5864b7`.
    2. HTTP API v2 style event `GET /health` (through Mangum): response `statusCode 200`, body
       `{"status":"ok","service":"shaadise-optimizer"}`, Duration 141.27 ms (first use of the Mangum path), 95 MB.
       Request ID `5bfe3d16-c2e4-4921-a82e-d212bebc6d0c`.
    3. Raw event `{"eventId":"not-a-valid-request"}`: function error `errorType: InvalidOptimizationRequest`, message
       `12 schema violation(s): / (required); ...` (pointers and rule names only), 2.90 ms. Request ID
       `900a12dd-7596-4475-a599-4902f4b5dac2`.
  - **CloudWatch evidence** (Logs Insights query on `/aws/lambda/shaadise-optimizer`, last hour): the first invocation shows
    `INIT_START Runtime Version: python:3.14.mainline.v120`, `START RequestId: f2794cf2-...`, then my line
    `event=optimize outcome=completed entry=invoke requestId=f2794cf2-... durationMs=12.7 runId=80000000-... resultStatus=completed
    guests=10 tables=4 assigned=10 unassigned=0 violations=0`, then `END` and `REPORT`. **The `requestId` in my log line equals
    the Lambda request id**, so the M24 assumption holds on real Lambda, not only in the emulator. The rejected request
    logged `outcome=rejected ... violations=12`. No guest ids appear in the log lines.
  - What the console showed that the emulator did not: real Lambda sets the function error for a raise, and the error output
    contains a `stackTrace` with file paths and source lines of `app/handler.py` (this is standard Lambda behaviour; a Step
    Functions `Catch` will receive it in `Cause`). It holds no guest data. Mann may want to know when designing error handling.
  - **Not done / not proven yet:** no 450-guest invocation on AWS (the console test box is awkward for 150 KiB; a scripted
    invoke needs AWS CLI credentials, which this laptop does not have), no API Gateway, no Step Functions, no measured
    cold start beyond this one sample (1.49 s init; `.pyc` precompilation might shorten it, untested), no load or concurrency test.
    `docs/PROTOTYPE_STATUS.md` is Mann's file and I did not edit it; he can cite this section as the evidence.
  - Cleanup if wanted: delete the function, the role and the log group (all named `shaadise-optimizer*`).

- **Step 11 — `LAMBDA.md` handoff for Mann** (2026-12-18)
  - Covers: what is and is not deployed, function settings, raw and HTTP-style calls, errors with a Step Functions state
    example, caller responsibilities, build/deploy/verify/roll back, logs, measured numbers, removal.
  - **Gap found while writing it:** the canonical `optimization-execution-input.schema.json` hands the workflow only an S3
    reference (`bucket`, `key`, `sha256`), and `ARCHITECTURE.md` says to pass references. The function accepts only an inline
    `OptimizationRequest`, so sending it the execution input fails with `InvalidOptimizationRequest`. Two options are in
    `LAMBDA.md` section 2 (M2); I recommend the function loading the snapshot itself with `s3:GetObject` only. Not built:
    it needs Mann's decision.
  - Payload sizes (compact JSON, seeded synthetic data): 500 guests give a 145 KiB request, 87 KiB result, 210 KiB
    re-optimization request; request plus result is 232 KiB against the 256 KiB Step Functions state limit.
  - Evidence: `pytest` 223 passed (7 new in `tests/test_lambda_doc.py`: the doc's example request runs and seats everyone,
    a wrapped request and an execution input are rejected as the doc says, the state example names the real error classes
    and does not retry a bad request, the log query matches a real log line, no account id in the doc). 6 mutations of the
    doc all caught. The documented PowerShell hash command returns the deployed Code SHA-256. The Step Functions example
    and the AWS CLI deploy command have **not** been run.

- **Step 12 — reproducible invocation test** (`scripts/invoke_lambda.py`, 2026-12-18)
  - Dry run by default. `--run` invokes once with a synthetic request and checks status, function error, that the result
    belongs to the request, and that the log line carries the same request id. Options: `--also-invalid`, `--cloudwatch`
    (reads the lines back from the log group), `--check-code <zip>`. Only needs boto3, so it runs in AWS CloudShell
    without creating access keys.
  - Evidence: `pytest` 237 passed (14 new, fake Lambda around the real handler, including six wrong answers that must
    fail). In the Lambda base image with the network off, boto3 1.43.127 accepted every call parameter (responses
    stubbed). **Not run against AWS yet.**

- **CloudShell run of `scripts/invoke_lambda.py`: blocked** (2026-12-18). Opening AWS CloudShell in ap-south-1 failed with
  "Unable to create the environment. Your account verification is in progress" (AWS says up to two days for new
  accounts). A retry in ap-south-1 and one try in us-east-1 failed the same way (`AccountNotVerified`), so the block is on
  the account, not the region. The script was not uploaded or run and nothing was invoked. Retry later: CloudShell, Actions, Delete the
  environment, then open it again. The console Test tab still works for manual invocations.

- **Step 13 (rest) — 450-guest invocation on real Lambda** (ap-south-1, 2026-12-18, console Test tab, one invocation)
  - Input: `tools.synthetic.make_request(7, 450)`, 135,355 bytes compact JSON, 450 guests, 50 tables, 9 constraints.
    Synthetic data; no test event was saved.
  - Deployed code: Code SHA-256 `DlBwhzwvsdlxNuRZ0FxlA1OmEuObdM+l/7myADUTcxc=` (the zip from Step 9).
  - Result: `completed`, 441 assigned, 0 unassigned, 2 `compromise` `CONSTRAINT_NOT_MET`. The other 9 of the 450 guests
    have `status: cancelled` in the synthetic data (about 2%, on purpose); the optimizer seats only `active` guests and
    says "Skipped 9 cancelled guest(s)." in `explanations`. The hall had 500 seats, so capacity was not the reason.
    The SHA-256 of the sorted
    `guestId|tableId|chairId` list is `39301d5b89f98ca38f1987d2fd11a90d2bb5dc83375fb2376a136f3af17da4de`, the same as a
    local run of the same request: Lambda and the laptop produce the same plan.
  - Request id `bdebfb25-163b-48e7-8384-9c19c2e75c65`: duration 317.28 ms, init 1475.58 ms (cold start), billed 1793 ms,
    max memory 91 MB of 1024 MB. Our log line carried the same request id (`outcome=completed guests=450`).
  - Read from the console's execution result and log output; the CloudWatch log group was not opened separately this time.
  - One sample: not a performance claim, and no load or repeat test.

- **Workflow compatibility check, offline** (2026-12-19, latest `main` with the S3 loader Mann added)
  - `tools/verify_workflow.py` serializes each case like the Node API, serves it from a fake S3 and sends the
    `OptimizationExecutionInput` to `app.handler`. It checks the result schema and the seating rules without reusing the
    solver, then `tools/node_contract.mjs` runs the Node API's own `isOptimizationRequest`, `isOptimizationResult`,
    `hasValidAssignments` and `hasPreservedLockedAssignments`, and builds one request with the web app's own CSV import.
  - All PASS: synthetic 400 (392 seated, 8 cancelled), 450 (441), 500 (490), 450 re-optimized with locks and
    cancellations, 500 with too few seats (`infeasible`, 400 seated), and a 380-guest synthetic CSV (all seated, no family
    split) plus its re-optimization. Largest result 87 KiB (Step Functions state limit 256 KiB). Times are laptop times.
  - The 450-guest seat list has the same SHA-256 (`39301d5b…`) as the real Lambda run of 2026-12-18.
  - Zip built from this code: Code SHA-256 `ay29xh1ZR17zkfSTGCxcKNUU87CuW9yLMm0YTdxi3Cg=`, emulator smoke test 12/12.
    Compared with the deployed function later the same day (next entry).
  - `examples/known-good.result.json` is the expected answer to `tests/fixtures/optimization-request.valid.json`.
  - `pytest` 268 passed (14 new, including seven deliberately wrong results that the checker must reject).
  - **Not done in this step:** nothing was run on AWS (done in the next entry).
  - Found for Laksh: the web demo venue has 396 seats, and Table 39 overlaps the "Staff only" no-placement zone, so 386
    are usable. A 400-500 guest acceptance run needs a bigger venue.

- **Deployed workflow verified at 400, 450 and 500 synthetic guests** (2026-12-19, ap-south-1, console)
  - Deployed Code SHA-256 `QB2ZfIkO8jFMQe1jyhY+NMAtQicnnt60xryJWGpYjec=` is the code on `main`: the same files zipped
    inside `public.ecr.aws/lambda/python:3.14` give exactly that hash. A zip made on Windows has the same files but a
    different hash (different zlib), so compare hashes from a Linux build.
  - Path: snapshot uploaded to the application bucket under `events/<eventId>/snapshots/<runId>.json`, execution of
    `shaadise-optimization-workflow` with the `OptimizationExecutionInput`, started by hand (**not** through the Node API).

    | Execution | Result | Seated / unassigned | Violations | Workflow time | Lambda time (init) | Max memory |
    |---|---|---|---|---|---|---|
    | `verify-400-044ef619` | SUCCEEDED, `completed` | 392 / 0 (8 cancelled) | 3 compromise | 2.64 s | 835 ms (1456 ms) | 132 MB |
    | `verify-450-59240022` | SUCCEEDED, `completed` | 441 / 0 (9 cancelled) | 2 compromise | 0.54 s | 379 ms (warm) | 132 MB |
    | `verify-500-4c06b7ae` | SUCCEEDED, `completed` | 490 / 0 (10 cancelled) | 2 compromise | 0.55 s | 393 ms (warm) | 132 MB |

  - Each cloud output equals the locally checked result for the same snapshot (SHA-256 of the key-sorted JSON without
    `generatedAt`), so schema, capacity, uniqueness and hard-rule checks apply to it. Outputs are 72-89 KB, below the
    256 KiB state limit. These three inputs had no locks (see the next entry).
  - Lambda logs: one `event=optimize outcome=completed` line per run (request ids `34e8aede-6029-402d-8c91-6d9ce5cdc601`,
    `f0e2780e-f2a2-4643-9927-33b50ef952b1`, `91c56e37-7d6a-4d97-b475-b31a7c54385c`), no timeout or traceback for them.
    Step Functions logs: `ExecutionSucceeded` for all three, no `TaskFailed`.
  - The only `ERROR` lines in the previous 24 h (13:20 and 13:27 UTC) are `InvalidOptimizationRequest` for a malformed
    `snapshot.sha256`, matching `manual-synthetic-smoke-test` and `-2`: the input was rejected as intended.
  - Known-good input and result summary: `examples/known-good.aws-450.json`. No optimizer change was needed.

- **Locked assignments verified on the deployed workflow** (2026-12-19, `verify-locks-d866c347`, SUCCEEDED in 2.87 s)
  - Input: the synthetic 450-guest request with one chair per seat added, then `reoptimization()` from
    `tools/verify_workflow.py` (every seventh assignment locked, one locked table, cancellations) plus one assignment
    held only by its venue chair's `locked` flag. 437 active guests, 13 cancelled.
  - Cloud result: `completed`, 437 seated, 0 unassigned. Unchanged: assignment locks 62/62, table lock 8/8, chair lock
    1/1. Two `LOCKED_GUEST_CANCELLED` and two soft `CONSTRAINT_NOT_MET` violations.
  - It equals the locally checked result for the same snapshot, and the Node API's four validation functions pass on it.
  - Lambda log: `event=optimize outcome=completed`, request id `00162007-786b-439b-835e-f7c3cbae41d2`, 944 ms after a
    1537 ms cold start, 132 MB. Step Functions log: `ExecutionSucceeded`, no `TaskFailed`.

- **Build and web check repaired for latest `main`** (2026-12-20, `5b94ec6`)
  - The shared schema folder grew from 14 to 22 files. The build script and tests required exactly 14, so no zip could
    be built from `main` (3 failed, 3 errors). The build now requires the three schemas the handler validates against
    plus every schema that a packaged schema refers to with `$ref`; new unrelated schemas no longer break it.
  - `tools/node_contract.mjs` follows the web app's `buildOptimizationRequest`, which now takes `constraints`. A new test
    runs that path so the next change shows up in `pytest`.
  - Evidence: `pytest` 270 passed; zip built (3,912,062 bytes) and its import check passed; emulator smoke test all
    passed; `verify_workflow --csv` passed with 380 synthetic guests (venue now 596 seats).
  - **Not redeployed.** The deployed function is the 2026-12-19 build. A new build differs because it carries the added
    schemas; `app/` is unchanged, so no redeploy is needed.
- **400-500 guest scale report** (2026-12-20, `59ba29a`): `tools/scale_report.py` and `SCALE_REPORT.md`. Seven cases,
  5 runs each in separate processes: same answer every time and the independent checker passed. The web app's 450-guest
  sample CSV also passed the Node importer's row checks. `pytest` 273 passed. Local only; no AWS calls.
- **Local end-to-end check** (2026-12-20): web client code from `feat/web-event-context`, Node app code with PR #22
  and the real handler, AWS replaced by memory: 450-guest import, optimize, locked re-optimize and seating draft passed.
  Details and limits in `SCALE_REPORT.md`.
- **Node-started 450-guest AWS run** (2026-12-20, run `b3ea30ff`, started by Laksh): Step Functions succeeded and the
  optimizer logged 450 assigned, 0 unassigned, 0 violations. Details and what was not checked in `SCALE_REPORT.md`.

## Assumptions made (not decided by the contract; confirm with Mann)

- Validation failures return HTTP 400 (the API contract defines the error body but not the status code).
- Internal route name `POST /v1/optimize`.
- Table `capacity` is the seat limit; `chairs` is ignored and no `chairId` is assigned yet (capacity vs chairs is open).
- `infeasible` means a partial proposal plus an error violation; `changedGuestIds` is every placed guest when there
  are no existing assignments.
- Constraint subjects: `guest` subjectIds are guest UUIDs; `family_group` subjectIds are `familyGroupId` strings;
  `relationship_group` is undefined, so it is reported and not applied. `keep_together` seats the union of all subjects
  at one table; `keep_apart` keeps different subjects apart (members of one subject may share). Only `priority: must`
  is hard. Constraint `parameters` is not used yet. (Confirm all of this with Mann.)
- `infeasible` also covers an unmet hard constraint, not only a capacity shortage.
- Geometry: `position` is the centre of a table or venue object; rotation turns it around the centre. Spatial rules use
  the table centre. Defaults and weights are in `app/solver/spatial.py`. Only explicit constraints are applied (no hidden
  elderly/wheelchair/VIP rules). Tables in blocked areas are skipped, never moved.
- Locks: an assignment is locked if its own flag, its table's `locked`, or its chair's `locked` is set (table/chair
  lock = freeze what is already there; new guests may still use free seats of a locked table). Capacity beats locks.
  An unlocked existing assignment is kept when valid; there is no API field to ask for a full reshuffle yet.
- `changedGuestIds` includes guests whose seat was released (cancelled/unknown), not only seated ones.
- Couple detection uses a working list of relationship words (`spouse`, `partner`, `husband`, `wife`, `fiance(e)`),
  case-insensitive, declared by either guest (`app/solver/groups.py`). Needs Mann's agreed vocabulary.
- A couple or guardian group that links two different `familyGroupId`s is placed with the alphabetically first family.
- Guest references (`guardianGuestId`, `relationshipToGuests`) to unknown ids are ignored, not rejected.
- Relationship strings in my fixture (`spouse`, `parent`, `child`) are my own guesses; no vocabulary is defined.

## Next

1. Check the 2026-12-20 AWS run's snapshot and result with `tools/verify_workflow.py --check`.
2. Stale venue geometry: agree the draft lifecycle with Mann.

## Open questions (to Mann / Laksh)

The full list with my recommendations is in `DECISIONS_TO_CONFIRM.md` (M1-M27 for Mann, L1-L3 for Laksh, T1-T3 for the team).
No answers received yet. Short version of the earlier list:

- Mann: invocation payload shape (HTTP-style event vs raw `OptimizationRequest`), S3 pointer vs inline
  request, Lambda region/architecture/memory/timeout, who uploads the zip, IAM/profile for invoke test,
  copying schemas into the zip at build time, route name `POST /v1/optimize`, contract gaps
  (relationship vocabulary, `mode`, `objectiveWeights`, constraint `parameters`, `relationship_group` IDs,
  `infeasible` meaning, capacity vs chairs), candidate-constraint schema for Bedrock.
- Mann (found in the docs while checking assumptions): `PROJECT_BRIEF.md` TypeScript sketches differ from the committed
  schemas (`relatedGuestId` vs `guestId`, `rotation` vs `rotationDegrees`, `lockedAssignmentIds` that the schema does
  not have, Venue without `tables`). I follow the schemas as AGENTS.md says; the brief may need a docs fix.
- Mann/Laksh: what does a table lock or chair lock mean exactly (my reading: freeze the guests already there)?
- Mann: how should Node ask for a full re-shuffle of unlocked guests (my proposal: `objectiveWeights.movementPenalty`
  = 0, or a new optional request flag)? Today the optimizer always keeps valid unlocked seats.
- Mann: does Node turn accessibility/age/VIP flags into explicit constraints (the brief says presets create editable
  constraints) or should the optimizer apply them implicitly? Needed for Step 6/7.
- Confirmed by the brief (no longer open): `spouse` is the documented couple word, reciprocal duplicates are
  discouraged, `must` is hard and `prefer`/`low` are soft, `mode` is only a preset label, capacity is authoritative.
- Laksh: is `position` a centre or top-left, and rotation pivot; how violation codes/explanations are shown.
