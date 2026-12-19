# AWS infrastructure

Owner: Mann. Terraform is the source of truth for provisioned AWS resources.

## Current baseline

- Region: `ap-south-1` (Mumbai); Terraform account guard is set by untracked `terraform.tfvars`.
- Remote state is in the separate S3 state bucket with encryption, versioning and native S3 lockfile locking.
- The existing optimizer Lambda is read-only through a Terraform data source. Its existing IAM execution role, logging policy attachment and 14-day log group are adopted by Terraform state.
- The application S3 bucket is deployed and private, encrypted, versioned, public-access blocked, BucketOwnerEnforced and TLS-only.
- The Terraform state bucket is deployed and protected. Do not remove the backend configuration or state bucket.
- A Terraform refresh on 2026-12-19 found the application DynamoDB table, Cognito User Pool/client, Node API Lambda, API Gateway HTTP API, routes, authorizer and API log groups already present and tracked in remote state.
- The public API Gateway `GET /health` endpoint returned HTTP 200 on 2026-12-19. The baseline Terraform plan was `0 to add, 1 to change, 0 to destroy`; it proposed an in-place Node API Lambda ZIP update.
- The Python optimizer Lambda is deployed separately by the optimizer owner. Terraform reads the function ARN and adopts its execution role/log group.

## Phase 1: safely plan the Terraform baseline (WSL2 / Ubuntu)

The current `shaadise-admin` profile resolves to the AWS account root principal. This is a temporary, time-boxed hackathon exception, not a recommended operating model. The plan script rejects root by default; set `ALLOW_ROOT_TERRAFORM=1` explicitly to use it for this hackathon. Verify the pinned account ID and inspect every saved plan before applying. Replace this with a least-privilege IAM role after the hackathon.

The remote backend is pinned to account `962424860176` in `backend.tf`. Keep the local, untracked `terraform.tfvars` aligned with this account and do not change the backend bucket or key.

From the repository root:

```bash
export AWS_PROFILE="shaadise-admin"
export ALLOW_ROOT_TERRAFORM=1
aws sts get-caller-identity
```

Confirm that the account is `962424860176`. The current time-boxed setup reports `arn:aws:iam::962424860176:root`; the script requires the explicit `ALLOW_ROOT_TERRAFORM=1` override to proceed.

Create the local variables file once, if it does not exist, and edit the expected account ID:

```bash
cp infrastructure/aws/terraform.tfvars.example infrastructure/aws/terraform.tfvars
```

Run the guarded plan script:

```bash
bash scripts/plan-aws-baseline.sh
```

It verifies the AWS account and caller identity (root is accepted only when the explicit hackathon override is set), initializes the remote backend, checks that the existing state/application buckets and optimizer role/log group are tracked in Terraform state, builds the Node API Lambda ZIP, runs Terraform formatting/validation, creates a saved plan, and blocks deletion/replacement of protected resources. **It never applies changes.**

The baseline resources above were already present during the 2026-12-19 Terraform refresh. The saved plan showed only an in-place update to `aws_lambda_function.api`, with no resources to add or destroy. Do not expect Terraform to recreate the S3 buckets, DynamoDB table, Cognito pool, or API Gateway.

The existing state bucket, application bucket and optimizer execution role/log group must not be deleted or replaced. If the script stops because a protected resource is not tracked, reconcile/import it before planning; do not bypass the guard.

After reviewing the saved plan and confirming that it contains only intended changes, apply that exact plan from `infrastructure/aws`:

```bash
cd infrastructure/aws
terraform apply shaadise.tfplan
```

Verify the API health route:

```bash
API_URL="$(terraform output -raw api_base_url)"
curl --fail --show-error --silent "${API_URL}/health"
```

A successful apply is not end-to-end application verification. The deployed Node API currently exposes only `GET /health`; authenticated application routes, persistence, ingestion and the optimizer workflow are separate implementation work.

## Application resources in the current Terraform baseline

### DynamoDB

One on-demand table with `PK`/`SK` and one `GSI1` for user-to-event membership lookup. It uses server-side encryption, point-in-time recovery, deletion protection and TTL for temporary records only. See `docs/DYNAMODB_ACCESS_PATTERNS.md` for the envelope and key conventions.

### Cognito

Owner/coordinator User Pool with email sign-in, verified email and an app client for browser SRP auth. Self sign-up is disabled; the first owner and coordinators must be provisioned through an administrative invitation path. API Gateway validates JWT signatures, issuer and audience. Node must still resolve the verified Cognito subject to an active event membership and role for each protected handler.

### Node API, API Gateway and CloudWatch

The API Lambda packages the existing Hono app and currently exposes only `GET /health`. That route is public for liveness; API Gateway requires a Cognito JWT for other paths. The Lambda role currently has CloudWatch logging permissions only. Add DynamoDB/S3 permissions alongside the real handlers rather than granting unused access.

The API CORS origins currently cover local Vite development only. Add the deployed Amplify origin when the frontend hosting URL exists.

## S3 buckets

- Application bucket: `shaadise-app-<account-id>-<region>` for guest uploads, workflow snapshots, exports and assets.
- Terraform state bucket: `shaadise-tfstate-<account-id>-<region>` for Terraform state only. The backend uses key `shaadise/terraform.tfstate`, `encrypt = true`, and `use_lockfile = true`.

Never commit state, state backups, plan files, local variable files, ZIP artifacts or credentials.

## Phase 2: optimizer snapshot workflow (this feature branch)

This change adds:

- S3 snapshot loading to the existing Python optimizer Lambda. The handler accepts the canonical `OptimizationExecutionInput`, reads a versioned snapshot from the event-scoped snapshots prefix, enforces an 8 MiB read limit, verifies SHA-256, checks event/run identity, and then runs the existing request validation and optimizer.
- A read-only inline IAM policy on the existing optimizer role: `s3:GetObject` and `s3:GetObjectVersion` only for `<application-bucket>/events/*/snapshots/*`.
- A Standard Step Functions state machine that invokes the existing optimizer Lambda, retries only transient AWS/S3/runtime failures, returns the proposal result, and routes invalid requests or terminal failures to explicit failure states.
- CloudWatch workflow logging with execution data disabled.

Deployment order:

1. Build and deploy the updated optimizer ZIP using the workflow in `services/optimizer/LAMBDA.md`. Terraform deliberately still treats the optimizer function as an existing Lambda data source; `terraform apply` does not deploy its Python code.
2. From the repository root, run `bash scripts/plan-aws-baseline.sh` and inspect the saved plan. It should include only the new optimizer read policy, Step Functions role/policy, log group and state machine, plus any explicitly approved changes.
3. Apply the reviewed plan from `infrastructure/aws`.
4. Upload a synthetic or approved snapshot to `events/<eventId>/snapshots/<runId>.json`, calculate its SHA-256, and start the state machine with the canonical execution-input envelope.
5. Verify the returned output against `optimization-result.schema.json`.

The state machine is not yet called by Node. Node still needs to authenticate and authorize event membership, save an immutable request snapshot to S3, call `StartExecution`, track status, validate the result and persist a proposal. Publishing remains a separate human-approved action.

## Remaining AWS implementation

1. Implement Node persistence adapters, Cognito-sub-to-event membership authorization and the remaining API contract routes.
2. Wire Node to store snapshots and start/inspect the Step Functions execution, then persist the validated optimizer result as a proposal in DynamoDB/S3.
3. Implement S3 CSV upload/ingestion and add exact scoped S3/DynamoDB permissions alongside the real handlers.
4. Add Bedrock constraint preview only after response validation and the human-approval UI exist.
5. Deploy the web frontend through Amplify and add its origin to API CORS.
6. Run the complete 400–500 guest workflow through deployed AWS services and capture evidence.

Every AWS resource should have a visible job in the product. Terraform should provision resources when the code that uses them is ready; avoid placeholder infrastructure.
