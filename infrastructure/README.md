# AWS infrastructure

**Infrastructure owner:** Mann. **Region:** `ap-south-1` (Mumbai).  
**Operational approach during the hackathon:** Terraform remains the infrastructure-as-code record, but recent AWS console updates were performed manually to avoid slowing down the Phase 1 closeout. Refresh/reconcile Terraform state and configuration before the next apply.

### Browser CORS origin allowlist

The HTTP API CORS policy uses the Terraform input `web_allowed_origins`. The default allows only the two local Vite origins. Before hosting the React app on a real domain, set this input to the exact deployed origin (for example `https://seating.example.com`) plus any required development origin. Do not use wildcard origins. This is required for both owner API calls and guest lookup from phones scanning QR invitations.

The hosted web origin is added automatically: `hosting.tf` appends `https://main.<amplify default domain>` to the development origins (`local.web_origins`), and both the API Gateway CORS policy and the application bucket CORS rule use that list.

### Web app hosting (Amplify)

`hosting.tf` creates the Amplify app `shaadise-web` (manual deployment, no Git connection or repository token) and its `main` production branch. Live URL: `terraform output web_app_url` (https://main.d2vfurqsygpa77.amplifyapp.com, created 20 Dec 2026). Deploy the web app with `AWS_PROFILE=<profile> bash infrastructure/aws/deploy-web.sh`; it builds `apps/web` in AWS-only mode from Terraform outputs and uploads the ZIP. Single-page-app paths without a file extension are rewritten to `/index.html`.

The 20 Dec 2026 apply was targeted (`-target=aws_apigatewayv2_api.http -target=aws_s3_bucket_cors_configuration.application -target=aws_amplify_branch.web_main`; 2 added, 2 changed, 0 destroyed) because a full plan needs the API ZIP in `dist/` and the live Lambda environment differs from Terraform. **Before the next full apply:** build the current API ZIP, and set `groq_api_key` in an untracked `terraform.tfvars`, or the plan will replace the live Groq key with an empty value.

### Generated seating exports

Exports use the existing private application bucket; no new bucket is introduced. Browser-generated PDF/CSV files are uploaded through short-lived, checksum-bound presigned PUT URLs to `events/{eventId}/exports/{exportId}/`. The API Lambda role has narrowly scoped PutObject/PutObjectTagging and GetObject permissions only for that namespace. The API verifies uploads with HeadObject and records event-scoped manifests in DynamoDB. The bucket remains encrypted, versioned and blocked from public access. Objects tagged `shaadise-kind=generated-export` expire after 90 days; noncurrent versions expire after 90 days. Browser uploads use the existing exact-origin `web_allowed_origins` CORS allowlist.

## Current deployed baseline

- Private, encrypted, versioned application S3 bucket with public access blocked.
- Separate encrypted/versioned Terraform state bucket. Do not delete or replace it.
- DynamoDB application table with `PK`/`SK`, GSI1, encryption, PITR and deletion protection.
- Cognito User Pool and app client; API Gateway HTTP API uses a Cognito JWT authorizer for protected routes.
- Node.js 26 Lambda `shaadise-api`, API Gateway HTTP API and CloudWatch log groups.
- Python 3.14 Lambda `shaadise-optimizer`.
- Standard Step Functions state machine `shaadise-optimization-workflow` and its execution role/log group.
- Gandharva has a separate working scoped IAM role for optimizer/workflow operations.

## Phase 1 Node API deployment

The updated Node Lambda ZIP was built on 19 December 2026 and uploaded to `shaadise-api`.

- ZIP: `infrastructure/aws/dist/shaadise-api.zip`
- Size: 4,801,182 bytes
- SHA-256: `efe8628658e4a6b99b4a2f2a3b2a41de4d8a9639890259ca02bb06e0a814fe45`
- Build checks: `npm ci`, `npm run typecheck`, `npm run build`; 22 API tests passed.
- API base URL: `https://famg9qopkl.execute-api.ap-south-1.amazonaws.com`
- Live check: `GET /health` returned HTTP 200 on 19 Dec 2026 at 14:06 IST.

The Lambda environment must include:

| Variable | Value |
|---|---|
| `SHAADISE_TABLE_NAME` | `shaadise-app-data-<account>-ap-south-1` |
| `SHAADISE_BUCKET_NAME` | `shaadise-app-<account>-ap-south-1` |
| `SHAADISE_OPTIMIZATION_STATE_MACHINE_ARN` | `arn:aws:states:ap-south-1:<account>:stateMachine:shaadise-optimization-workflow` |

Preserve existing Lambda environment variables, including runtime-provided variables.

## Node API IAM boundary

The `shaadise-api-lambda-role` requires the following narrowly scoped actions for the deployed event/optimization routes:

- DynamoDB: `GetItem`, `PutItem`, `Query`, `DeleteItem`, `ConditionCheckItem` and `TransactWriteItems` on the application table only.
- Cognito: `AdminCreateUser` and `AdminGetUser` on the existing ShaadiSe User Pool only, for owner-issued coordinator invitations. The API role cannot delete or disable Cognito accounts.
- S3: `PutObject`, `GetObject`, `GetObjectVersion` under `events/*/snapshots/*` only.
- Step Functions: `StartExecution` on `shaadise-optimization-workflow`; `DescribeExecution` on executions of that state machine.

The same policy is represented in `infrastructure/aws/api.tf`. The team applied the Lambda ZIP, environment configuration and API IAM policy through the AWS Console during this hackathon. Confirm the live role/environment values as part of the first authenticated API test. Reconcile this console state with Terraform before planning/applying again; a Terraform plan created before the console changes may show drift.

## Optimizer and workflow boundary

- The optimizer accepts either the inline `OptimizationRequest` or canonical `OptimizationExecutionInput` S3 reference.
- S3 snapshots are event-scoped, version-aware, SHA-256 checked and size-limited.
- The Step Functions Standard workflow invokes the optimizer and returns a proposal.
- The optimizer does not write DynamoDB or publish seating assignments. Node validates and persists proposals.
- A manual synthetic S3 snapshot execution reached `SUCCEEDED`; Node-started workflow execution remains to be verified.

See `services/optimizer/LAMBDA.md` and `docs/AWS_PHASE1_HANDOFF.md` for optimizer contract, evidence and task split.

## Manual console deployment notes

Use AWS Console for the current hackathon operations if that is faster. After any console change, record it in the handoff and update Terraform so the repository remains the source of truth. Before applying:

1. Confirm the AWS account and `ap-south-1` region.
2. Refresh/reconcile remote Terraform state.
3. Inspect the full saved plan, including IAM policy changes.
4. Never accept a deletion/replacement of the state bucket, application bucket, DynamoDB table or existing Lambda roles without an explicit migration plan.
5. Do not commit `terraform.tfvars`, state, plan files, deployment ZIPs, credentials or real guest data.

The `shaadise-admin` profile previously used by Mann resolved to the AWS account root principal. That was a temporary hackathon workaround, not an access model to extend. Do not create root access keys or share root credentials. Prefer named, scoped IAM roles. Gandharva's working scoped IAM role is the intended identity for his workstream.

## Remaining AWS acceptance work

**Mann**
- Obtain a Cognito JWT from a test user.
- Verify protected event create/read and DynamoDB persistence.
- Submit an optimization through Node; verify S3 snapshot upload, run record and Step Functions start.
- Poll status and verify the validated proposal is persisted/readable in DynamoDB.

**Gandharva**
- Run representative 400–500 guest requests through the deployed Step Functions workflow.
- Verify S3 snapshot compatibility, canonical result schema, assignment uniqueness/capacity/locks and hard constraints.
- Inspect CloudWatch logs and document known-good execution evidence.

**Together**
- Complete one Cognito → Node → S3 → Step Functions → optimizer → Node/DynamoDB run with a representative guest set. A public health check or console-started state-machine execution alone is not end-to-end acceptance.

## Guest CSV ingestion (feature branch)

The persistent-event-data feature branch adds a separate `shaadise-csv-ingestion` Node.js 26 Lambda using the same API build ZIP but a separate execution role. Its S3 notification watches only `events/*/imports/*/upload.csv` object-created PUTs. The application bucket CORS permits local development PUTs from `localhost:5173` and `127.0.0.1:5173`. The HTTP API CORS allowlist is configured separately with the exact-origin `web_allowed_origins` input; it defaults to those local origins and must include the deployed web app origin for phone-based QR lookups. The signed upload tag selects a 30-day lifecycle rule for current and noncurrent source CSV versions.

The Node API role gets `s3:PutObject` and `s3:PutObjectTagging` only on import upload objects and `s3:GetObject` only on import result objects. The ingestion role gets DynamoDB GetItem/PutItem/Query/UpdateItem on the existing application table, S3 GetObject/GetObjectVersion only for upload objects, and S3 PutObject only for result objects. The API also uses `@aws-sdk/s3-request-presigner` to create 10-minute signed PUT URLs.

Terraform creates the Lambda role/function, log group, S3 notification, bucket CORS and role-scoped policies. These changes are code only until the branch is fully reviewed and the user runs the consolidated checks. Do not apply Terraform or upload the Lambda ZIP before final approval. The feature does not create a new S3 bucket or DynamoDB table.

## Other product infrastructure (not yet complete)

CSV ingestion, guest lookup/QR invitations, export generation/storage and Groq-backed AI constraint interpretation are implemented in code on the current feature branch but are not deployed or acceptance-tested yet. The AI endpoint returns reviewed suggestions only; DynamoDB-backed AI candidate/approval persistence remains future integration work. Bedrock remains a possible provider after AWS resolves the account-level inference restriction. Amplify production hosting and remaining product APIs are still future work. Do not treat branch implementation as proof of deployment or end-to-end acceptance.
