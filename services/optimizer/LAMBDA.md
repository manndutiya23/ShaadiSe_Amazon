# Optimizer Lambda: handoff for Mann

Owner of this file: Gandharva. It documents the optimizer's invocation contract, deployment and operational status.
Contracts stay in `packages/contracts/schemas/`; if this file and a schema disagree, the schema wins.

## 1. Status (2026-12-19)

| | |
|---|---|
| Optimizer deployed | Yes, manually in `ap-south-1`. Real Lambda evidence includes a synthetic 450-guest request (441 assigned; result about 83 KiB; see `PROGRESS.md`). |
| S3-reference loader | Implemented, deployed and independently exercised through a Step Functions execution using a synthetic S3 snapshot. |
| Step Functions | Standard state machine `shaadise-optimization-workflow` is deployed. Manual execution `manual-synthetic-smoke-test-3` reached `SUCCEEDED`; it was started directly, not by Node. Direct executions with 400, 450 and 500 synthetic guests also succeeded (`PROGRESS.md`). |
| Node caller / proposal persistence | Implemented in the deployed `shaadise-api` Lambda and exercised end-to-end with a real Cognito user and the 10-guest canonical fixture. The Node POST returned 202; the first status poll returned a completed proposal with 10 assigned, 0 unassigned and 0 violations. A 400–500 guest Node-started workflow run remains to be verified. |

### Current ownership for Phase 1 closeout

- **Gandharva (optimizer/workflow):** S3-reference compatibility, 400–500 guest Step Functions runs, result checks, CloudWatch logs and a known-good execution are done. Lock preservation is verified on AWS. Gandharva has a working scoped IAM role.
- **Mann (application API):** verify real Cognito sign-in, protected event creation/read, Node-owned DynamoDB persistence, Node-triggered S3 snapshot/Step Functions execution and proposal readback.
- **Joint:** complete and record one real Cognito → Node → S3 → Step Functions → optimizer → Node/DynamoDB acceptance run.

## 2. S3 snapshot handoff

The canonical `OptimizationExecutionInput` schema gives the state machine a reference rather than a full guest list:

`snapshot: {bucket, key, versionId?, sha256}`

The optimizer now supports that envelope as well as the existing inline `OptimizationRequest` invocation. For an S3 reference, it:

1. Validates the envelope against `optimization-execution-input.schema.json`.
2. Requires the object key to be under `events/<eventId>/snapshots/`.
3. Reads the object using `GetObject` (and `VersionId` when supplied), with an 8 MiB maximum.
4. Verifies the SHA-256 digest using a constant-time comparison.
5. Parses the JSON, checks `eventId` and `optimizationRunId` against the envelope, then validates the request and runs the existing optimizer pipeline.

The Terraform-managed optimizer role receives only `s3:GetObject` and `s3:GetObjectVersion` for `<application-bucket>/events/*/snapshots/*`. It cannot list, write, overwrite or delete application objects. The S3 reference bucket must therefore be the ShaadiSe application bucket covered by that role policy.

The input snapshot is read-only. The optimizer returns a proposal and never writes to DynamoDB, writes a result file, or publishes assignments. The workflow returns the result inline; the deployed Node API validates and persists it as a proposal. The authenticated Node-started path has succeeded on the 10-guest smoke fixture; target-scale workflow testing remains open.

Why pass a reference: Step Functions limits a state's input/output to 256 KiB. Measured with seeded synthetic data (compact JSON):

| Guests | Request | Result | Re-optimization request (with existing seats) | Request + result |
|---|---|---|---|---|
| 100 | 34 KiB | 20 KiB | 47 KiB | 54 KiB |
| 300 | 90 KiB | 54 KiB | 129 KiB | 144 KiB |
| 450 | 132 KiB | 79 KiB | 191 KiB | 211 KiB |
| 500 | 145 KiB | 87 KiB | 210 KiB | 232 KiB |

Real data with more constraints or longer strings can be larger. Keeping the guest snapshot out of Step Functions input and execution history is still the desired boundary.

## 2.1 Execution input example

<!-- example:execution-input -->
```json
{
  "schemaVersion": "1.0",
  "optimizationRunId": "80000000-0000-4000-8000-000000000101",
  "eventId": "20000000-0000-4000-8000-000000000101",
  "snapshot": {
    "bucket": "shaadise-app-example-ap-south-1",
    "key": "events/20000000-0000-4000-8000-000000000101/snapshots/80000000-0000-4000-8000-000000000101.json",
    "sha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
  }
}
```

The example bucket and digest are placeholders. Replace them with the real application bucket, uploaded object key and SHA-256 digest. The object content must be a canonical `OptimizationRequest` with matching event and run IDs.

## 3. The function

| Setting | Value |
|---|---|
| Name / region | `shaadise-optimizer` / `ap-south-1` |
| Runtime / architecture | `python3.14` / `x86_64` |
| Handler | `app.handler.handler` |
| Memory / timeout | 1024 MB / 30 s (first proposal, not tuned) |
| Package | zip, about 3.7 MB, built by `scripts/build_lambda_zip.py` |
| Role | `shaadise-optimizer-lambda-role`: basic logging plus read-only access to the event snapshot prefix |
| Log group | `/aws/lambda/shaadise-optimizer`, 14 days |
| Environment variables | none needed |
| Not configured | VPC, Function URL, API Gateway, triggers, versions/aliases, reserved concurrency, alarms |

It only computes a proposal. It reads no database, writes nothing and publishes nothing.

## 4. Calling it

### 4.1 S3-reference invoke (Step Functions)

The event is the `OptimizationExecutionInput` example in section 2.1. The return value is the `OptimizationResult`.
The S3 object is fetched, verified and schema-validated before the existing optimizer pipeline runs.

### 4.2 Inline invoke (backwards compatible)

The event **is** the `OptimizationRequest`; the return value **is** the `OptimizationResult`. Do not wrap it (for
example `{"request": {...}}` is rejected). This inline path remains available for current tests and direct invocation.
An event with `requestContext`, `httpMethod` or `rawPath` is treated as an HTTP event instead.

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

### 4.3 HTTP-style events (only if an API route is added later)

API Gateway (REST or HTTP API) and Function URL events go to the same FastAPI app: `POST /v1/optimize`, `GET /health`.
The Python optimizer is invoked by the deployed Step Functions workflow; it is not directly connected to API Gateway. API Gateway invokes the separate Node application Lambda, which starts and polls the workflow.

## 5. Errors

A raw invoke that fails is a Lambda **function error** (`errorType`, `errorMessage`, `stackTrace`). The stack trace holds
file paths and source lines of this service, no guest data, and will appear in a Step Functions `Cause`.

| `errorType` | Meaning | Retry? |
|---|---|---|
| `InvalidOptimizationRequest` | Invalid envelope, missing snapshot, checksum mismatch, identity mismatch or invalid request schema. | No. |
| `SnapshotLoadFailure` | A known transient S3 timeout, throttling or service-side 5xx response. | Up to 3 retries (4 total attempts), with backoff. |
| `OptimizerFailure` | A non-retryable S3 configuration/permission error or optimizer-side failure. | Up to 1 retry, then terminal failure. |

Through HTTP the same optimizer request-validation and solver failures are `400 VALIDATION_ERROR` and
`500 INTERNAL_SERVER_ERROR` in the `docs/API_CONTRACT.md` envelope. The S3-reference path is for Lambda invocation.

A representative task from the deployed Terraform-managed workflow is shown below. The full state machine adds terminal
invalid-input and generic-failure states. A manual synthetic S3-reference execution has succeeded; this snippet is representative ASL, not a captured copy of the live definition:

<!-- example:state -->
```json
{
  "Type": "Task",
  "Resource": "arn:aws:states:::lambda:invoke",
  "Parameters": {
    "FunctionName": "shaadise-optimizer",
    "Payload.$": "$"
  },
  "ResultSelector": {
    "result.$": "$.Payload"
  },
  "ResultPath": "$.optimizer",
  "TimeoutSeconds": 60,
  "Retry": [
    {
      "ErrorEquals": [
        "Lambda.ServiceException",
        "Lambda.AWSLambdaException",
        "Lambda.SdkClientException",
        "Lambda.TooManyRequestsException",
        "Lambda.Unknown",
        "Sandbox.Timedout",
        "States.Timeout",
        "SnapshotLoadFailure"
      ],
      "IntervalSeconds": 2,
      "MaxAttempts": 3,
      "BackoffRate": 2
    },
    {
      "ErrorEquals": ["OptimizerFailure"],
      "IntervalSeconds": 2,
      "MaxAttempts": 1,
      "BackoffRate": 2
    }
  ],
  "Catch": [
    {
      "ErrorEquals": ["InvalidOptimizationRequest"],
      "ResultPath": "$.error",
      "Next": "InvalidInput"
    },
    {
      "ErrorEquals": ["States.ALL"],
      "ResultPath": "$.error",
      "Next": "Failed"
    }
  ],
  "Next": "ReturnResult"
}
```

## 6. What the caller (Node) is responsible for

- Build the request from **approved** data only: the `OptimizerGuest` projection (no names, `ageGroup` never a numeric age),
  the venue, only user-approved constraints, and `existingAssignments` (with `locked`) when re-optimizing.
- Authorization and event ownership. The function trusts whoever may invoke it, so grant `lambda:InvokeFunction` on this
  one function to the Step Functions role only. Node must validate ownership before starting an execution.
- Validate the result against `optimization-result.schema.json`, then persist it as a proposal. Publishing stays a
  separate, human-approved action.
- The same request gives the same plan (only `generatedAt` differs), so a retry is safe.
- `objectiveWeights` keys understood: `spatial`, `proximity`, `grouping`, `dietary`, `age` (default 1, 0 turns one off).

## 7. Build, deploy, check, roll back

**Deployment status (19 Dec 2026):** The optimizer ZIP and Step Functions state machine have been deployed. The manual S3-reference smoke execution `manual-synthetic-smoke-test-3` succeeded. Node orchestration is implemented and deployed in `shaadise-api`; its authenticated caller path remains to be verified. The optimizer owner remains responsible for building and updating the Python ZIP. Terraform reads the optimizer function as an existing Lambda data source, so Terraform apply does not upload Python code.

The current hackathon deployment used AWS Console for the Node Lambda package/configuration and API role policy. Keep `infrastructure/aws/` aligned with those changes, refresh state and inspect a fresh plan before the next apply. Do not apply a stale saved plan.

## 7.1 Build and deploy the optimizer ZIP from WSL2

Build and smoke-test (Docker required; neither command changes AWS):

```bash
cd services/optimizer
python scripts/build_lambda_zip.py build
python scripts/smoke_lambda_rie.py
```

Deploy the updated ZIP to the existing optimizer function and wait for the update to finish:

```bash
aws lambda update-function-code \
  --region ap-south-1 \
  --function-name shaadise-optimizer \
  --zip-file fileb://dist/optimizer-lambda-x86_64.zip

aws lambda wait function-updated-v2 \
  --region ap-south-1 \
  --function-name shaadise-optimizer
```

The state machine and its IAM/logging resources are already deployed in the target account. Do not re-apply an old plan. If infrastructure changes are needed, refresh Terraform state and review a new plan first; console changes must be reconciled with the code.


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

### Offline workflow check

Before and after a change, without AWS (Node is needed for the Node API's checks and for `--csv`):

```text
python -m tools.verify_workflow --csv <synthetic guests.csv>
python -m tools.verify_workflow --prepare <application bucket> --guests 450
python -m tools.verify_workflow --check <snapshot.json> <execution output.json>
```

The second command writes a snapshot and its execution input for one real run; the third checks that run's output.
`examples/known-good.result.json` is the expected result for `tests/fixtures/optimization-request.valid.json`
(only `generatedAt` differs). `examples/known-good.aws-450.json` is a real 450-guest workflow run.

`python scripts/build_lambda_zip.py` gives the same files on every system but a different zip hash on Windows than on
Linux (different zlib). Compare the deployed Code SHA-256 with a Linux build.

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
