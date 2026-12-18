# AWS infrastructure

Owner: Mann. Terraform is the source of truth for provisioned AWS resources.

## Current deployment baseline

- Region: `ap-south-1` (Mumbai).
- Account guard: `expected_aws_account_id` lives in untracked `terraform.tfvars`.
- IaC: Terraform.
- Application architecture: frozen serverless Architecture A in `docs/ARCHITECTURE.md`.
- Existing optimizer execution role, logging policy attachment and 14-day log group are imported into Terraform state.
- Existing optimizer Lambda is read-only as a Terraform data source; code deployment remains owned by the optimizer workstream.
- Application S3 bucket: private, versioned, SSE-S3 encrypted, all public-access blocks enabled, BucketOwnerEnforced, TLS-only and incomplete multipart cleanup.
- A separate Terraform state bucket is defined in `state.tf`. First create it with local state, then add the S3 backend block and migrate state using `terraform init -migrate-state`.

## Local workflow (PowerShell)

Run from `infrastructure/aws`:

```powershell
$env:AWS_PROFILE = "shaadise-admin"
terraform fmt -recursive
terraform init
terraform validate
terraform plan "-var-file=.\terraform.tfvars" "-out=.\shaadise.tfplan"
terraform show -no-color .\shaadise.tfplan
```

The `shaadise-admin` profile currently resolves to the account root principal. The team elected to continue using it for this time-boxed hackathon. Verify account ID and inspect every plan carefully before applying.

## S3 buckets

### Application bucket

`shaadise-app-<account-id>-<region>` stores guest uploads, optimization snapshots, exports and other event files. It is not the Terraform backend.

### Terraform state bucket

`shaadise-tfstate-<account-id>-<region>` stores only Terraform's state. It has public-access blocking, BucketOwnerEnforced ownership, SSE-S3 encryption, versioning, TLS-only bucket policy, `force_destroy = false` and `prevent_destroy = true`. There are no lifecycle rules that expire state versions.

Bootstrap sequence:
1. Create the state bucket while using the existing local Terraform state.
2. Verify its protections and versioning.
3. Add the static S3 backend block with key `shaadise/terraform.tfstate`, region `ap-south-1`, `encrypt = true`, and `use_lockfile = true`.
4. Run `terraform init -migrate-state` and confirm migration from local to remote state.
5. Verify the remote state by running a plan and checking it has no changes.

Do not commit state files, backup state files, plan files or local variable files. The S3 state bucket is separate from application uploads.

## Rollout order

1. Adopt existing optimizer IAM and CloudWatch resources.
2. Create and verify the private application S3 bucket.
3. Create the protected Terraform state bucket and migrate local state.
4. Model DynamoDB tables and indexes from real API query patterns.
5. Provision Cognito, Node API Lambda, API Gateway HTTP API and Amplify Hosting when contracts and build outputs are ready.
6. Add Step Functions Standard and the optimizer's S3 snapshot-loading handoff.
7. Add Bedrock for schema-validated candidate constraints with explicit user approval.
8. Demonstrate the full workflow with synthetic 400–500 guest data.

## Security and lifecycle

- Never commit AWS credentials, account secrets, Terraform state, backups or plan files.
- Keep both buckets private; use short-lived presigned URLs for browser transfers to application storage.
- Do not put guest PII in logs, tags, outputs or Git.
- Optimizer stays proposal-only and receives no DynamoDB write permission.
- Application data has no automatic expiry until product retention is decided.
- Budget flexibility allows the best managed services, but every service must have a visible job in the demo.
