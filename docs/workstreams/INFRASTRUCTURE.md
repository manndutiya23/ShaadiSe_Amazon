# Infrastructure workstream

Owner: Mann. This workstream owns Terraform, AWS identity, deployment and runtime integration.

## Current position (2026-12-18)

- Terraform 1.17.3 and AWS CLI v2 are installed locally.
- Region: `ap-south-1`.
- Existing optimizer Lambda was manually deployed and invoked three times with synthetic inputs. See `services/optimizer/LAMBDA.md`.
- Terraform state now includes the optimizer execution role, its CloudWatch logging policy attachment, and its log group. A subsequent plan reported no changes for this adopted configuration.
- The optimizer Lambda remains a Terraform data source; code deployment is still owned by the optimizer workstream.
- The application S3 bucket configuration is in the infrastructure branch but has not yet been applied.
- The `shaadise-admin` profile resolves to the AWS account root principal. The team has elected to continue with it for this time-boxed hackathon; verify account ID and inspect every plan carefully.

## Priorities

1. Create the private application S3 bucket with public-access blocking, bucket-owner-enforced ownership, SSE-S3 encryption, versioning, TLS-only bucket policy and incomplete multipart-upload cleanup.
2. Create a separate private, encrypted, versioned S3 bucket for Terraform remote state and migrate the local state with S3 lockfile locking.
3. Derive DynamoDB tables and indexes from actual API query patterns.
4. Provision Cognito and deploy the Node API Lambda behind API Gateway HTTP API with Cognito JWT authentication and Node-side event authorization.
5. Wire S3 guest CSV uploads to an ingestion Lambda and expose import status through Node.
6. Add Step Functions Standard for asynchronous validation → optimizer → validation → proposal persistence.
7. Resolve optimizer execution-input handoff. The execution schema passes an S3 reference, but the deployed optimizer expects an inline `OptimizationRequest`. Do not add `s3:GetObject` until its loader is implemented and tested.
8. Add Bedrock for natural-language constraint interpretation, with schema validation and human preview/approval. Bedrock must never assign seats or publish a plan.
9. Deploy React using Amplify and verify the end-to-end flow with synthetic 400–500 guest data.

## Engineering bar

Prioritize a coherent and repeatable demo over production SaaS breadth. Make real AWS service paths visible, with CloudWatch evidence. Invest in reliability that protects the demo: import validation, optimizer failure handling, locked-seat preservation, safe publication and guest lookup privacy. Do not add services for name-dropping; every service must have a visible job.
