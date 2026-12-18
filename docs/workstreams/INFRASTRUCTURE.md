# Infrastructure workstream

Owner: Mann. This workstream owns Terraform, AWS identity, deployment and runtime integration.

## Current position (2026-12-18)

- Terraform 1.17.3 is installed locally; AWS CLI v2 is installed.
- Region: `ap-south-1`.
- Existing optimizer Lambda has been manually deployed and invoked three times with synthetic inputs. See `services/optimizer/LAMBDA.md`.
- Optimizer execution role has only `AWSLambdaBasicExecutionRole`; log group retention is 14 days.
- The configured `shaadise-admin` CLI profile currently resolves to the AWS account root principal. For this hackathon, the team has elected to continue with that profile. Verify the expected account ID and inspect every Terraform plan carefully before applying.
- Terraform adoption configuration is staged under `infrastructure/aws`; existing optimizer resources are imported rather than recreated.
- No Terraform apply has been performed.

## Priorities

1. Adopt the optimizer execution role, logging policy attachment and log group with a no-drift plan. Keep the existing function ZIP/code unchanged.
2. Establish a private versioned S3 backend for Terraform state before parallel work or CI use.
3. Derive DynamoDB tables and indexes from the actual API query patterns.
4. Deploy the Node API Lambda behind API Gateway HTTP API with Cognito JWT authentication and Node-side event authorization.
5. Provision private S3 for CSVs, snapshots, assets and exports; wire CSV ingestion on object creation.
6. Add Step Functions Standard for the asynchronous validation → optimizer → validation → proposal-persistence path.
7. Resolve the optimizer execution-input handoff. The execution schema passes an S3 reference, but the currently deployed optimizer expects an inline `OptimizationRequest`. Do not add `s3:GetObject` until the loader is implemented and tested.
8. Add Bedrock only for natural-language constraint interpretation, with schema validation and human preview/approval. Bedrock must never assign seats or publish a plan.
9. Deploy the React application through Amplify and verify the end-to-end journey using synthetic 400–500 guest data.

## Engineering bar

Prioritize a coherent and repeatable end-to-end demo over production SaaS breadth. Make the architecture visible through real AWS service paths and CloudWatch evidence. Spend implementation time on reliability that protects the demo: import validation, optimizer failure handling, locked-seat preservation, safe publication and guest lookup privacy. Do not add services for name-dropping; every service must have a visible job.
