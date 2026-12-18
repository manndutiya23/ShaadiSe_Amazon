# AWS infrastructure

Owner: Mann. Terraform is the source of truth for provisioned AWS resources.

## Current baseline

- Region: `ap-south-1` (Mumbai); Terraform account guard is set by untracked `terraform.tfvars`.
- IaC: Terraform; remote state is in the separate S3 state bucket with encryption, versioning and native S3 lockfile locking.
- Architecture: frozen serverless Architecture A in `docs/ARCHITECTURE.md`.
- Existing optimizer Lambda is read-only through a Terraform data source. Its existing IAM execution role, logging policy attachment and 14-day log group were imported into Terraform state.
- Application S3 bucket is deployed and private, encrypted, versioned, public-access blocked, BucketOwnerEnforced and TLS-only.
- Terraform state bucket is deployed and protected; local-to-S3 state migration completed. Do not remove backend configuration or state bucket.
- Current Terraform branch also defines DynamoDB, Cognito, Node API Lambda, API Gateway HTTP API and CloudWatch API logs. These application resources are not yet deployed.

## Local workflow (PowerShell)

Run from `infrastructure/aws`:

```powershell
$env:AWS_PROFILE = "shaadise-admin"
terraform fmt -recursive
terraform init
terraform validate
```

Before planning the Node API Lambda, build its artifact from the repository root:

```powershell
.\scripts\build-api-lambda.ps1
```

Then:

```powershell
terraform plan "-var-file=.\terraform.tfvars" "-out=.\shaadise.tfplan"
terraform show -no-color .\shaadise.tfplan
```

The `shaadise-admin` profile currently resolves to the account root principal. The team elected to continue using it for this time-boxed hackathon. Verify the account ID and read each plan carefully before applying.

## Application resources in the current change

### DynamoDB

One on-demand table with `PK`/`SK` and one `GSI1` for user-to-event membership lookup. It uses SSE, point-in-time recovery, deletion protection and TTL for temporary records only. See `docs/DYNAMODB_ACCESS_PATTERNS.md` for the envelope and key conventions.

### Cognito

Owner/coordinator User Pool with email sign-in, verified email and an app client for browser SRP auth. Self sign-up is disabled; the first owner and coordinators must be provisioned through an administrative invitation path. API Gateway validates JWT signatures/issuer/audience. Node must still resolve the verified Cognito subject to an active event membership and role for each protected handler.

### Node API, API Gateway and CloudWatch

The API Lambda packages the existing Hono app and currently exposes only `GET /health`. That route is public for liveness; API Gateway requires Cognito JWT for other paths. The Lambda role currently has CloudWatch logging permissions only. Add DynamoDB/S3 permissions alongside the real persistence/upload handlers rather than granting unused access now.

The API CORS origins currently cover local Vite development only. Add the deployed Amplify origin when the frontend hosting URL exists.

## S3 buckets

- Application bucket: `shaadise-app-<account-id>-<region>` for guest uploads, workflow snapshots, exports and assets.
- Terraform state bucket: `shaadise-tfstate-<account-id>-<region>` for Terraform state only. The backend uses key `shaadise/terraform.tfstate`, `encrypt = true`, and `use_lockfile = true`.

Never commit state, state backups, plan files, local variable files, ZIP artifacts or credentials. The repository ignores these files.

## Still to implement before the complete demo

1. Implement Node persistence adapters, Cognito-sub-to-event membership authorization and the remaining API contract routes.
2. Implement the S3 CSV upload/ingestion path and add the exact scoped S3/DynamoDB actions needed by its handlers.
3. Resolve the optimizer S3 snapshot loader (the current optimizer accepts inline `OptimizationRequest`, while the workflow schema carries an S3 object reference).
4. Add Step Functions Standard with validated/retry-safe tasks and Node-owned proposal persistence.
5. Add Bedrock constraint preview only after structured response validation and the human approval UI exist.
6. Deploy the web frontend through Amplify and add its origin to API CORS.
7. Run the complete 400–500 guest workflow and capture real service-path evidence.

Every AWS resource should have a visible job in the product. Avoid provisioning placeholder workflow functions that cannot perform their documented task yet.
