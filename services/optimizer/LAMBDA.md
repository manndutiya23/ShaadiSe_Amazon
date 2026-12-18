# Optimizer Lambda: handoff for Mann

Owner of this file: Gandharva. It says how to call, deploy and watch the optimizer function, and what is **not** done.
Contracts stay in `packages/contracts/schemas/`; if this file and a schema disagree, the schema wins.

## 1. Status (2026-12-18)

| | |
|---|---|
| Deployed | Yes, by hand in the console (ap-south-1). Four console invocations checked with logs, one of them with 450 synthetic guests (`PROGRESS.md`, Step 13). |
| Not done | Step Functions, API Gateway, any caller, scripted deploy, a run of the invoke script, alarms, load test. |
| **Blocking for the workflow** | The function does **not** read `OptimizationExecutionInput` (S3 reference) yet. See section 2. |

## 2. Decide first: how the workflow hands over the snapshot

`optimization-execution-input.schema.json` gives a Step Functions execution only a **reference**
(`snapshot: {bucket, key, versionId?, sha256}`), and `docs/ARCHITECTURE.md` says to pass references, not guest datasets,
through the workflow. Today the function accepts the `OptimizationRequest` itself. Sending it the execution input fails
with `InvalidOptimizationRequest`.

| Option | How it works | Optimizer change | IAM |
|---|---|---|---|
| **A** | A Node task reads the snapshot, calls the optimizer with the AWS SDK (`Invoke`, synchronous, up to 6 MB each way), stores the proposal. | None, works today. | Node task: `s3:GetObject`, `lambda:InvokeFunction`. |
| **B** (my recommendation) | The function accepts `OptimizationExecutionInput`, reads the snapshot from S3, checks `sha256`, validates it as an `OptimizationRequest`, returns the result inline. | A small loader, not built. | Add `s3:GetObject` on the snapshot prefix to the optimizer role. Still no write, no DynamoDB. |

B matches the existing contract and keeps guest data out of the execution history. A keeps the optimizer with no AWS
permissions at all. **Tell me which one.**

Why it cannot stay inline in the state machine: Step Functions limits a state's input/output to 256 KiB. Measured with
seeded synthetic data (compact JSON):

| Guests | Request | Result | Re-optimization request (with existing seats) | Request + result |
|---|---|---|---|---|
| 100 | 34 KiB | 20 KiB | 47 KiB | 54 KiB |
| 300 | 90 KiB | 54 KiB | 129 KiB | 144 KiB |
| 450 | 132 KiB | 79 KiB | 191 KiB | 211 KiB |
| 500 | 145 KiB | 87 KiB | 210 KiB | 232 KiB |

Real data with more constraints or longer strings will be larger. The result alone stays well under the limit.

## 3. The function

| Setting | Value |
|---|---|
| Name / region | `shaadise-optimizer` / `ap-south-1` |
| Runtime / architecture | `python3.14` / `x86_64` |
| Handler | `app.handler.handler` |
| Memory / timeout | 1024 MB / 30 s (first proposal, not tuned) |
| Package | zip, about 3.7 MB, built by `scripts/build_lambda_zip.py` |
| Role | `shaadise-optimizer-lambda-role`: `AWSLambdaBasicExecutionRole` only |
| Log group | `/aws/lambda/shaadise-optimizer`, 14 days |
| Environment variables | none needed |
| Not configured | VPC, Function URL, API Gateway, triggers, versions/aliases, reserved concurrency, alarms |

It only computes a proposal. It reads no database, writes nothing and publishes nothing.

## 4. Calling it

### 4.1 Raw invoke (SDK or Step Functions)

The event **is** the `OptimizationRequest`; the return value **is** the `OptimizationResult`. Do not wrap it (for
example `{"request": {...}}` is rejected). An event with `requestContext`, `httpMethod` or `rawPath` is treated as an HTTP
event instead.

A complete, small, synthetic request (tested by `tests/test_lambda_doc.py`):

<!-- example:request -->
```json
{
  "schemaVersion": "1.0",
  "optimizationRunId": "80000000-0000-4000-8000-000000000101",
  "eventId": "20000000-0000-4000-8000-000000000101",
  "venueId": "30000000-0000-4000-8000-000000000101",
  "venueGeometryVersion": 1,
  "guestSnapshotVersion": "guests-v1",
  "constraintSnapshotVersion": "constraints-v1",
  "mode": "mixed",
  "guests": [
    {"id": "10000000-0000-4000-8000-000000000101", "familyGroupId": "family-a", "ageGroup": "adult",
     "dietaryPreference": "vegetarian", "relationshipToCouple": "friend", "relationshipToGuests": [], "status": "active"},
    {"id": "10000000-0000-4000-8000-000000000102", "familyGroupId": "family-a", "ageGroup": "adult",
     "dietaryPreference": "vegetarian", "relationshipToCouple": "friend", "relationshipToGuests": [], "status": "active"}
  ],
  "venue": {
    "id": "30000000-0000-4000-8000-000000000101",
    "eventId": "20000000-0000-4000-8000-000000000101",
    "name": "Synthetic hall",
    "venueType": "indoor",
    "dimensions": {"width": 10, "height": 10, "unit": "meters"},
    "geometryVersion": 1,
    "objects": [],
    "tables": [
      {"id": "50000000-0000-4000-8000-000000000101", "label": "Table 1", "shape": "round", "capacity": 4,
       "position": {"x": 5, "y": 5}, "dimensions": {"width": 2, "height": 2}, "rotationDegrees": 0, "locked": false,
       "chairs": []}
    ],
    "createdAt": "2026-12-18T10:00:00Z",
    "updatedAt": "2026-12-18T10:00:00Z"
  },
  "constraints": [],
  "existingAssignments": []
}
```

The answer has `status`, `assignments`, `violations`, `explanations`, `changedGuestIds`, `metrics` and `generatedAt`.

| `status` | Meaning for the workflow |
|---|---|
| `completed` | Everyone seated, no `error` violation. |
| `infeasible` | A **successful** invocation. Someone is unseated or a `must` rule could not be met. The plan is best-effort: show `violations`, never auto-apply or publish. |
| `failed` | Reserved; the function raises instead (below). |

Codes and meanings: `VIOLATION_CODES.md`.

### 4.2 HTTP-style events (only if an API route is added later)

API Gateway (REST or HTTP API) and Function URL events go to the same FastAPI app: `POST /v1/optimize`, `GET /health`.
Only `GET /health` has been tried on real Lambda, with a hand-written event. No API Gateway has been connected.

## 5. Errors

A raw invoke that fails is a Lambda **function error** (`errorType`, `errorMessage`, `stackTrace`). The stack trace holds
file paths and source lines of this service, no guest data, and will appear in a Step Functions `Cause`.

| `errorType` | Meaning | Retry? |
|---|---|---|
| `InvalidOptimizationRequest` | The request breaks the schema or has duplicate ids. The message lists JSON pointers and rule names only. | No. |
| `OptimizerFailure` | A bug on our side. Generic message; details in the log under the same request id. | Once. |

Through HTTP the same cases are `400 VALIDATION_ERROR` and `500 INTERNAL_SERVER_ERROR` in the `docs/API_CONTRACT.md`
envelope.

A starting point for the optimizer state (option A or B changes `Payload.$`). **Not yet run in Step Functions:**

<!-- example:state -->
```json
{
  "Type": "Task",
  "Resource": "arn:aws:states:::lambda:invoke",
  "Parameters": {"FunctionName": "shaadise-optimizer", "Payload.$": "$"},
  "ResultSelector": {"result.$": "$.Payload"},
  "TimeoutSeconds": 40,
  "Retry": [
    {"ErrorEquals": ["Lambda.ServiceException", "Lambda.AWSLambdaException", "Lambda.SdkClientException", "Lambda.TooManyRequestsException"],
     "IntervalSeconds": 1, "MaxAttempts": 3, "BackoffRate": 2},
    {"ErrorEquals": ["OptimizerFailure"], "IntervalSeconds": 1, "MaxAttempts": 1}
  ],
  "Catch": [
    {"ErrorEquals": ["InvalidOptimizationRequest"], "ResultPath": "$.error", "Next": "MarkRunInvalid"},
    {"ErrorEquals": ["States.ALL"], "ResultPath": "$.error", "Next": "MarkRunFailed"}
  ],
  "Next": "ValidateProposal"
}
```

`MarkRunInvalid`, `MarkRunFailed` and `ValidateProposal` are placeholders for your states.

## 6. What the caller (Node) is responsible for

- Build the request from **approved** data only: the `OptimizerGuest` projection (no names, `ageGroup` never a numeric age),
  the venue, only user-approved constraints, and `existingAssignments` (with `locked`) when re-optimizing.
- Authorization and event ownership. The function trusts whoever may invoke it, so grant `lambda:InvokeFunction` on this
  one function to the workflow role only.
- Validate the result against `optimization-result.schema.json`, then persist it as a proposal. Publishing stays a
  separate, human-approved action.
- The same request gives the same plan (only `generatedAt` differs), so a retry is safe.
- `objectiveWeights` keys understood: `spatial`, `proximity`, `grouping`, `dietary`, `age` (default 1, 0 turns one off).

## 7. Build, deploy, check, roll back

Build (Docker needed, no AWS access), from `services/optimizer`:

```powershell
.\.venv\Scripts\python.exe scripts\build_lambda_zip.py build
```

```powershell
.\.venv\Scripts\python.exe scripts\smoke_lambda_rie.py
```

Deploy: console, function, **Code → Update → .zip file**. With the AWS CLI instead (**not tried**, this laptop has none):

```powershell
aws lambda update-function-code --region ap-south-1 --function-name shaadise-optimizer --zip-file fileb://dist/optimizer-lambda-x86_64.zip
```

Check that the deployed code is the zip you built: this must equal the **Code SHA-256** the console shows.

```powershell
[Convert]::ToBase64String([Security.Cryptography.SHA256]::Create().ComputeHash([IO.File]::ReadAllBytes((Resolve-Path 'dist\optimizer-lambda-x86_64.zip'))))
```

Roll back: no versions or aliases exist. Check out the earlier commit, build again, upload. If you want instant roll back,
publish versions and point an alias at them (your call).

### Scripted invocation test

`scripts/invoke_lambda.py` sends a synthetic request, checks the answer and prints the invocation's log lines. It is a
**dry run unless you add `--run`**. It needs only boto3, so in AWS CloudShell (no access keys to create) upload two files,
`scripts/invoke_lambda.py` and `tests/fixtures/optimization-request.valid.json`, then:

```text
python invoke_lambda.py --event optimization-request.valid.json
python invoke_lambda.py --event optimization-request.valid.json --run --also-invalid --cloudwatch
```

`--also-invalid` adds a rejected request; `--cloudwatch` reads the same lines back from the log group
(`logs:FilterLogEvents`); `--check-code <zip>` first compares the deployed code with a zip
(`lambda:GetFunctionConfiguration`). Exit code 0 means every check passed. **Not yet run against AWS**: tested with a fake
Lambda around the real handler, and its parameters against boto3 1.43 with stubbed responses.

## 8. Logs

One line per call, counts and ids only:

```text
event=optimize outcome=completed|rejected|invalid_result|failed entry=invoke|http requestId=... durationMs=... runId=... resultStatus=... guests=N tables=N assigned=N unassigned=N violations=N
```

`requestId` is the Lambda request id. Rejected calls have no `runId`; take it from your own execution. CloudWatch Logs
Insights:

```text
fields @timestamp, @message
| filter @message like /event=optimize/
| parse @message "outcome=* entry=* requestId=* durationMs=*" as outcome, entry, requestId, durationMs
| sort @timestamp desc
| limit 50
```

## 9. Measured so far

| Where | What | Value |
|---|---|---|
| Real Lambda, 10 guests, one sample | init (cold start) / duration / max memory | 1487 ms / 26 ms / 90 MB |
| Real Lambda, 450 guests (441 active seated, 9 cancelled skipped), one sample (cold start) | init / duration / max memory | 1476 ms / 317 ms / 91 MB |
| Local emulator, 450 guests | duration / peak memory | about 170 ms / 56 MiB (**not** Lambda numbers) |

A single sample is not a performance claim; warm calls, repeats and load have not been measured on AWS.

## 10. Remove

Delete the function `shaadise-optimizer`, the role `shaadise-optimizer-lambda-role` and the log group. Nothing else in the
account was created for the optimizer.
