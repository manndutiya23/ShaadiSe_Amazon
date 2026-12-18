# AWS infrastructure

Owner: Mann. Terraform is the source of truth for provisioned AWS resources.

## Current deployment baseline

- Region: `ap-south-1` (Mumbai).
- AWS account guard: `expected_aws_account_id` is set in an untracked local `terraform.tfvars`.
- IaC: Terraform.
- Application architecture: frozen serverless Architecture A in `docs/ARCHITECTURE.md`.
- Existing resource adoption: optimizer Lambda execution role, its CloudWatch logging policy attachment, and its 14-day CloudWatch log group.
- The optimizer Lambda itself is read through a data source in this first stage. Its ZIP build/deployment remains with the optimizer workstream until a shared release handoff is agreed.

## Local setup (PowerShell)

Run from `infrastructure/aws`:

```powershell
Copy-Item .\terraform.tfvars.example .\terraform.tfvars
# Edit terraform.tfvars and replace the placeholder with the intended 12-digit account ID.
terraform init
terraform fmt -recursive
terraform validate
terraform plan -var-file=terraform.tfvars -out=shaadise.tfplan
terraform show shaadise.tfplan
```

The current AWS CLI profile used by the team is `shaadise-admin`. It is currently authenticated as the AWS account root principal. This is accepted for this time-boxed hackathon workflow, but it has unrestricted privileges: verify the account ID and read the plan carefully before any apply. Do not use this profile for unrelated day-to-day work.

The AWS provider has `allowed_account_ids` configured as a second account guard. It must match the expected account in `terraform.tfvars`.

## Adoption safety

The import blocks in `optimizer.tf` adopt existing resources; they do not create replacements. A plan should show imports for the existing role, policy attachment and log group, and **no unintended updates, replacements or deletions**.

Do not apply if Terraform proposes to:
- replace or delete the existing optimizer role;
- remove or change `AWSLambdaBasicExecutionRole`;
- change the optimizer role trust relationship;
- shorten or remove the 14-day log retention;
- modify or replace the deployed optimizer Lambda function.

If the plan contains an in-place change, inspect why before applying. Keep the Lambda ZIP and its deployment outside this initial Terraform adoption.

## State handling

The initial state is local so this first adoption can be reviewed without creating an AWS resource. Before parallel operators or CI use Terraform, migrate state to a private S3 backend with encryption, versioning and state locking. Never commit state, plan files or local variable files.

## Rollout order

1. **Existing resource adoption:** import the optimizer execution role, logging policy attachment and log group with a zero-drift plan.
2. **Remote Terraform state:** establish a dedicated encrypted/versioned backend bucket.
3. **Application foundation:** provision Cognito, DynamoDB, private S3 application storage, the Node API Lambda, HTTP API and Amplify Hosting as the app contracts and build outputs are ready.
4. **Optimization workflow:** provision Step Functions Standard and its execution role; decide and implement the optimizer's S3 snapshot-loading handoff before granting its role `s3:GetObject`.
5. **AI constraint assistance:** add Bedrock after model access, schema validation, preview/approval UI and invocation controls are verified.
6. **Demo proof:** exercise the full flow with synthetic 400–500 guest data and capture optimization run IDs, logs, explanations, violations and guest lookup.

## Security and cost guardrails

- Never commit AWS credentials, account secrets, Terraform state or plan files.
- Keep S3 buckets private; use short-lived presigned URLs for browser transfers.
- Do not put guest PII in logs, resource tags, Terraform outputs or Git.
- The optimizer remains proposal-only and has no DynamoDB write permission.
- Scope each Lambda execution role to its actual responsibility; only the workflow should invoke the optimizer.
- Keep retention and cleanup intentional; do not auto-delete application data or published snapshots.
- Budget flexibility allows us to choose better managed services, but every service must have a visible job in the demo.
- Bedrock is for structured candidate-constraint interpretation only. The user approves constraints; the deterministic optimizer assigns seats.

## Not included in this stage

No AWS resources are created or modified by `terraform init`, `fmt`, `validate` or `plan`. A reviewed `terraform apply` with import blocks will bring existing objects into Terraform state and may reconcile any configuration drift. This stage does not deploy Lambda code, API Gateway, Step Functions, Cognito, DynamoDB, application S3 buckets, Bedrock or Amplify.
