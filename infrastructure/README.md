# AWS infrastructure

Owner: Mann. Terraform is the source of truth for provisioned AWS resources.

## Current deployment baseline

- Region: `ap-south-1` (Mumbai).
- AWS account guard: `expected_aws_account_id` is set in an untracked local `terraform.tfvars`.
- IaC: Terraform.
- Application architecture: frozen serverless Architecture A in `docs/ARCHITECTURE.md`.
- Existing optimizer resources adopted: Lambda execution role, CloudWatch logging policy attachment, and 14-day log group.
- Existing optimizer Lambda is read through a data source; its ZIP build/deployment remains with the optimizer workstream.
- Application S3 bucket is defined in `storage.tf`; it is private, versioned, encrypted with SSE-S3, blocks public access, enforces bucket-owner ownership, denies insecure transport, and aborts incomplete multipart uploads after seven days.

## Local setup (PowerShell)

Run from `infrastructure/aws`:

```powershell
Copy-Item .\terraform.tfvars.example .\terraform.tfvars
# Edit terraform.tfvars and set the expected account ID.
$env:AWS_PROFILE = "shaadise-admin"
terraform fmt -recursive
terraform init
terraform validate
terraform plan "-var-file=.\terraform.tfvars" "-out=.\shaadise.tfplan"
terraform show -no-color .\shaadise.tfplan
```

The current `shaadise-admin` CLI profile resolves to the AWS account root principal. For this time-boxed hackathon, the team has elected to continue with it. Root has unrestricted privileges: verify the expected account ID and inspect every plan carefully before applying. Do not use the profile for unrelated day-to-day work.

The AWS provider has `allowed_account_ids` configured as a second account guard. It must match the expected account in `terraform.tfvars`.

## Adoption and application storage

The import blocks in `optimizer.tf` adopt the existing optimizer role, its managed logging policy attachment, and its log group. The optimizer function itself remains data-only.

The application bucket name is derived from the AWS account ID and region: `shaadise-app-<account-id>-<region>`. S3 bucket names are globally unique; if the name is already taken, change the naming suffix deliberately before applying.

Application bucket safeguards:
- All four S3 Block Public Access settings enabled.
- BucketOwnerEnforced object ownership; ACLs are not used.
- Default SSE-S3 (AES256) encryption.
- Versioning enabled to recover previous object versions.
- Bucket policy denies requests without TLS.
- Incomplete multipart uploads are aborted after seven days.
- `force_destroy = false`; Terraform will not empty the bucket to delete it.
- No automatic expiry for uploads, exports or snapshots; retention rules must be decided with the product's lifecycle.

A plan that creates this bucket and its supporting controls is expected. It must not modify or replace the existing optimizer Lambda, role, policy attachment or log group unexpectedly.

## State handling

The current Terraform state is local. Next infrastructure step is a separate private, encrypted, versioned S3 backend bucket with S3 lockfile state locking. Keep that bucket separate from application storage. Migrate the existing local state with Terraform's state migration flow; do not copy, edit or commit state files manually.

Never commit state, plan files or local variable files. The repository ignores them.

## Rollout order

1. Adopt existing optimizer IAM and CloudWatch resources.
2. Create the private application S3 bucket.
3. Create a separate remote Terraform state bucket and migrate local state.
4. Derive DynamoDB tables and indexes from the actual application API query patterns.
5. Provision Cognito, DynamoDB, Node API Lambda, API Gateway HTTP API and Amplify Hosting as their contracts and build outputs are ready.
6. Provision Step Functions Standard and its execution role; resolve the optimizer's S3 snapshot-loading handoff before granting its role `s3:GetObject`.
7. Add Bedrock for structured candidate-constraint interpretation after schema validation and human preview/approval are verified.
8. Demonstrate the complete flow with synthetic 400–500 guest data and capture run IDs, logs, explanations, violations and guest lookup.

## Security and operational guardrails

- Never commit AWS credentials, account secrets, Terraform state or plan files.
- Keep application S3 private; use short-lived presigned URLs for browser transfers.
- Do not put guest PII in logs, resource tags, Terraform outputs or Git.
- Optimizer remains proposal-only and has no DynamoDB write permission.
- Scope each Lambda execution role to its task; only the workflow should invoke the optimizer.
- Keep retention and cleanup intentional; do not auto-delete application data or published snapshots.
- Budget flexibility allows better managed services, but each service must have a visible job in the demo.
- Bedrock only proposes structured constraints; users approve them and the deterministic optimizer assigns seats.

## Not included in this stage

`terraform init`, `fmt`, `validate` and `plan` do not create AWS resources. Applying the reviewed plan will import the existing optimizer resources and create the application S3 bucket plus its controls. It will not deploy Lambda code, API Gateway, Step Functions, Cognito, DynamoDB, Bedrock or Amplify.
