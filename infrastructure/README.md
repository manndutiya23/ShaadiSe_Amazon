# AWS infrastructure

Owner: Mann. Terraform is the source of truth for provisioned AWS resources.

## Current baseline

- Region: `ap-south-1` (Mumbai); Terraform account guard is set by untracked `terraform.tfvars`.
- Remote state is in the separate S3 state bucket with encryption, versioning and native S3 lockfile locking.
- The existing optimizer Lambda is read-only through a Terraform data source. Its existing IAM execution role, logging policy attachment and 14-day log group are adopted by Terraform state.
- The application S3 bucket is deployed and private, encrypted, versioned, public-access blocked, BucketOwnerEnforced and TLS-only.
- The Terraform state bucket is deployed and protected. Do not remove the backend configuration or state bucket.
- The current Terraform baseline defines DynamoDB, Cognito, Node API Lambda, API Gateway HTTP API and CloudWatch API logs; these application resources are awaiting deployment.

## Phase 1: safely plan the Terraform baseline (WSL2 / Ubuntu)

**Do not use the AWS root principal for Terraform.** The `shaadise-admin` profile was previously observed resolving to the account root principal. Do not run Terraform with that identity. Configure a dedicated IAM role/profile with permissions for this stack.

The remote backend is pinned to account `962424860176` in `backend.tf`. Keep the local, untracked `terraform.tfvars` aligned with this account and do not change the backend bucket or key.

From the repository root:

```bash
export AWS_PROFILE="shaadise-terraform"
aws sts get-caller-identity
```

Confirm that the account is `962424860176` and the ARN is an assumed IAM role or IAM user, **not** `arn:aws:iam::<account-id>:root`.

Create the local variables file once, if it does not exist, and edit the expected account ID:

```bash
cp infrastructure/aws/terraform.tfvars.example infrastructure/aws/terraform.tfvars
```

Run the guarded plan script:

```bash
bash scripts/plan-aws-baseline.sh
```

It verifies the AWS account and non-root principal, initializes the remote backend, checks that the existing state/application buckets and optimizer role/log group are tracked in Terraform state, builds the Node API Lambda ZIP, runs Terraform formatting/validation, creates a saved plan, and blocks deletion/replacement of protected resources. **It never applies changes.**

Expected new application resources in this baseline:

- One on-demand DynamoDB table with point-in-time recovery and deletion protection.
- One Cognito User Pool and public browser app client.
- The Node API Lambda and its execution/logging resources.
- API Gateway HTTP API, Cognito JWT authorizer, routes, default stage and access logging.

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

## Remaining AWS implementation

1. Implement Node persistence adapters, Cognito-sub-to-event membership authorization and the remaining API contract routes.
2. Implement S3 CSV upload/ingestion and then add exact scoped S3/DynamoDB permissions to those handlers.
3. Implement the optimizer's S3 snapshot loader (it currently accepts inline `OptimizationRequest`, while the workflow contract carries an S3 object reference).
4. Add Step Functions Standard with real, validated/retry-safe tasks and Node-owned proposal persistence. Do not provision placeholder workflow functions.
5. Add Bedrock constraint preview only after response validation and the human-approval UI exist.
6. Deploy the web frontend through Amplify and add its origin to API CORS.
7. Run the complete 400–500 guest workflow through deployed AWS services and capture evidence.

Every AWS resource should have a visible job in the product. Terraform should provision resources when the code that uses them is ready; avoid placeholder infrastructure.
