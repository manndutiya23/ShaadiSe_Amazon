# Infrastructure workstream

Owner: Mann. This workstream owns Terraform, AWS identity, deployment and runtime integration.

## Current position (2026-12-18)

- Terraform 1.17.3 and AWS CLI v2 are installed locally; region is `ap-south-1`.
- Existing optimizer Lambda was manually deployed and invoked three times with synthetic inputs. See `services/optimizer/LAMBDA.md`.
- Terraform manages the optimizer execution role, its CloudWatch logging policy attachment and its log group; a follow-up plan reported no changes.
- Application S3 bucket `shaadise-app-962424860176-ap-south-1` is deployed. Apply reported 7 added, 0 changed, 0 destroyed. AWS checks confirmed public-access blocking, AES256 encryption, versioning and non-public bucket policy.
- Dedicated Terraform state bucket `shaadise-tfstate-962424860176-ap-south-1` is deployed. Local state was migrated to S3, and subsequent plan refresh completed with no changes.
- Application data bucket and Terraform state bucket are separate.
- Current branch adds the DynamoDB single-table definition, Cognito User Pool/client, Node API Lambda, HTTP API with Cognito JWT authorizer, CloudWatch API logs, Lambda packaging script and DynamoDB access-pattern documentation. These new application resources have not been applied yet.
- API Lambda role is logging-only because the committed Hono app currently implements only `GET /health`. Add DynamoDB/S3 actions only when corresponding handlers are committed.
- The configured `shaadise-admin` profile resolves to the account root principal; the team elected to continue with it for this hackathon. Verify account ID and inspect each plan carefully.

## Deployment sequence

1. Pull `feat/infra-terraform-adoption`, keep local `terraform.tfvars`, and run `terraform init` against the existing S3 backend.
2. Run `scripts/build-api-lambda.ps1` from the repository root to compile/package the existing Hono health API.
3. Run `terraform fmt -recursive`, `terraform validate`, and a reviewed `terraform plan`.
4. Apply only after confirming that existing optimizer and S3 resources have no unintended changes.
5. Verify the deployed `GET /health` route through the API Gateway URL and check CloudWatch logs.
6. Provision the initial owner through Cognito admin invitation because public self-sign-up is disabled.

## DynamoDB contract

The application table is one event-scoped table with `PK`/`SK`, plus `GSI1` for user-to-event membership lookup. Storage envelopes keep key attributes outside canonical schema data. See `docs/DYNAMODB_ACCESS_PATTERNS.md` for exact record prefixes and query patterns.

## Remaining implementation

1. Build Node persistence adapters, JWT subject-to-membership/role resolution, and the remaining frozen API routes.
2. Wire presigned S3 uploads and CSV ingestion; add exact scoped API Lambda permissions with those handlers.
3. Implement and test the optimizer S3 snapshot loader before adding `s3:GetObject` to its role.
4. Add Step Functions Standard with request validation, optimizer invocation, result validation and Node-owned proposal persistence.
5. Add Bedrock constraint interpretation only with schema validation and explicit human approval.
6. Deploy React through Amplify; then add the deployed frontend origin to API CORS.
7. Run an end-to-end 400–500 guest demonstration and capture API, S3, DynamoDB, Lambda and workflow evidence.

## Engineering bar

Prioritize a coherent, repeatable product demonstration. Keep CloudWatch logs free of guest PII, use conditional writes for revision and lock transitions, preserve published revisions, and do not call a service integrated until its real service path has been exercised.
