# Infrastructure workstream

Owner: Mann. This workstream owns Terraform, AWS identity, deployment and runtime integration.

## Current position (2026-12-18)

- Terraform 1.17.3 and AWS CLI v2 are installed locally.
- Region: `ap-south-1`.
- Existing optimizer Lambda was manually deployed and invoked three times with synthetic inputs. See `services/optimizer/LAMBDA.md`.
- Terraform state contains the optimizer execution role, its CloudWatch logging policy attachment and its log group. A follow-up plan reported no changes for these adopted resources.
- The private application bucket `shaadise-app-962424860176-ap-south-1` has been created successfully by Terraform. Apply reported 7 added, 0 changed, 0 destroyed.
- AWS verification confirmed all four public-access-block settings are true, default encryption is AES256, versioning is Enabled, and the bucket policy status is not public. Bucket ownership controls still need an explicit CLI verification.
- Existing optimizer Lambda remains a Terraform data source; its ZIP deployment remains with the optimizer workstream.
- Terraform state is still local. A separate protected state bucket is now defined in `infrastructure/aws/state.tf`; the bucket must be created under local state before adding the S3 backend configuration and migrating state.
- The configured `shaadise-admin` profile resolves to the account root principal; the team has elected to continue with it for this time-boxed hackathon. Verify account ID and inspect every plan carefully before applying.

## Priorities

1. Verify the application bucket ownership controls and confirm the current configuration has no drift.
2. Create the dedicated Terraform state bucket with public-access blocking, BucketOwnerEnforced ownership, SSE-S3 encryption, versioning, and TLS-only policy. Keep state bucket separate from application files.
3. Configure the S3 backend with static bucket/key/region settings, `encrypt = true`, and `use_lockfile = true`; migrate the existing local state with `terraform init -migrate-state`. Verify the state list and a no-change plan after migration.
4. Derive DynamoDB tables and indexes from actual API query patterns and canonical contracts.
5. Provision Cognito and deploy the Node API Lambda behind API Gateway HTTP API with Cognito JWT authentication and Node-side event authorization.
6. Wire S3 guest CSV uploads to ingestion and expose import status through Node.
7. Add Step Functions Standard for asynchronous validation → optimizer → validation → proposal persistence.
8. Resolve optimizer execution-input handoff. The execution schema passes an S3 reference, but the deployed optimizer expects an inline `OptimizationRequest`. Do not add `s3:GetObject` until its loader is implemented and tested.
9. Add Bedrock for schema-validated candidate constraints with explicit human approval. Bedrock must never assign seats or publish a plan.
10. Deploy React using Amplify and verify the end-to-end flow with synthetic 400–500 guest data.

## Engineering bar

Prioritize a coherent and repeatable demo over production SaaS breadth. Make real AWS service paths visible, with CloudWatch evidence. Invest in reliability that protects the demo: import validation, optimizer failure handling, locked-seat preservation, safe publication and guest lookup privacy. Do not add services for name-dropping; every service must have a visible job.
