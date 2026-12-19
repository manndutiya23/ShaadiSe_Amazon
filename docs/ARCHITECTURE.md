# ShaadiSe — Architecture

**Status:** Architecture A and the local technology baseline are frozen. On 2026-12-19, the deployed API Gateway `GET /health` endpoint returned HTTP 200, and a Terraform refresh found the existing S3, DynamoDB, Cognito, Node API, API Gateway and logging resources in AWS state. This verifies the API health path only, not the complete application workflow. The S3 snapshot loader and Standard Step Functions workflow are being added separately; Node execution orchestration and proposal persistence remain outstanding.

## System boundary

The browser runs React 19 + TypeScript 7 using Vite 8.4.4. React Konva renders 2D; React Three Fiber renders 3D. Both consume the same canonical venue geometry model. Owner/coordinator sign-in uses Cognito.

The browser calls the Node application API through API Gateway HTTP API in AWS. Locally, Vite proxies `/api/*` to the Hono Node server. The browser never accesses DynamoDB directly.

Node.js 26 + TypeScript remains the application backend and authorization boundary. Hono 5 defines the HTTP API; `@hono/node-server` serves it locally and `@hono/aws-lambda` adapts the same Hono app for AWS Lambda.

The deterministic Python 3.14 + FastAPI optimizer runs as a Python Lambda function through Mangum. It receives a versioned optimization request, computes a proposal and returns structured results. It never writes application state directly and has no DynamoDB write credentials.

## Architecture A — serverless deployment

```text
Browser: React + TypeScript
  ├── React Konva 2D editor
  ├── React Three Fiber 3D walkthrough
  └── Owner/coordinator workspace + guest lookup
          │
          ├── Cognito sign-in (owner/coordinator)
          ▼
AWS Amplify Hosting
          │
          ▼
Amazon API Gateway HTTP API
          │
          ▼
Hono 5 — Node.js 26 application API (AWS Lambda)
  ├── Cognito JWT verification + event authorization
  ├── Guest / venue / constraint / revision APIs
  ├── DynamoDB application access
  ├── S3 presigned upload/download operations
  ├── Bedrock constraint interpretation
  └── Start/inspect Step Functions executions
          │
          ├──────────────► Amazon DynamoDB
          │                 event-scoped application state
          ├──────────────► Amazon S3
          │                 CSVs, exports, assets and large snapshots
          └──────────────► Amazon Bedrock
                            natural-language → candidate constraints

AWS Step Functions Standard — optimization workflow
  ├── Validate request (Lambda task)
  ├── Invoke Python optimizer Lambda
  ├── Validate optimizer output (Lambda task)
  ├── Persist proposal through Node-owned application logic
  └── Complete/fail with structured status
          │
          ▼
Python 3.14 + FastAPI optimizer (AWS Lambda + Mangum)
  └── deterministic constraint + spatial optimization

S3 ObjectCreated → CSV ingestion Lambda → DynamoDB
CloudWatch → logs, metrics and execution visibility
```

## Request and execution boundaries

1. Node authenticates and authorizes the caller, validates event/snapshot context, creates an optimization run and starts Step Functions.
2. The workflow validates the request and invokes the Python optimizer Lambda.
3. The optimizer returns a proposal, violations, explanations and changed guest IDs. It does not persist or publish anything.
4. Workflow tasks validate the output and persist the proposal through Node-owned application logic.
5. Node exposes status and results. The frontend polls while the workflow runs; publication remains a separate human-approved action.

Optimization is asynchronous: the API returns `202 Accepted` with an optimization run ID/status reference rather than holding an HTTP request open. Store large request/result snapshots in S3 and pass object references through the workflow rather than moving full guest datasets through every state transition.

## AWS responsibilities

| Service | Responsibility |
|---|---|
| Amplify Hosting | Host the React frontend |
| API Gateway HTTP API | Expose the Hono Node API over HTTPS |
| Cognito User Pools | Owner/coordinator identity |
| Node.js 26 Lambda (Hono) | Application APIs, authorization, business rules and orchestration entry point |
| DynamoDB | Event-scoped application state |
| S3 | CSV uploads, exports, assets and larger workflow snapshots |
| Python 3.14 Lambda (FastAPI/Mangum) | Run the deterministic optimizer |
| Other Lambda tasks | CSV ingestion, request/result validation and workflow task handling |
| Step Functions Standard | Orchestrate validation → optimizer → validation → proposal persistence |
| Bedrock | Natural-language instruction → pending structured constraint preview |
| CloudWatch | Logs, metrics and operational visibility |

## CSV ingestion

Node creates an import record and presigned S3 upload URL → browser uploads → S3 ObjectCreated triggers ingestion Lambda → Lambda validates/normalizes rows and writes validated guests/import status to DynamoDB → Node exposes row results. Local development can call the same parser directly; a local mock is not evidence of the deployed S3/Lambda path.

## Bedrock boundary

Node sends constrained context and schema instructions to Bedrock, validates the response and verifies referenced entity IDs. The result is a pending interpretation. The user must approve it before it becomes an active constraint. Bedrock cannot write assignments or publish plans.

## Security and operational boundaries

- Node owns application authorization and data access.
- Python optimizer receives bounded snapshots and returns proposals only; it has no direct DynamoDB write access.
- Lambda IAM roles are least-privilege and scoped to each function's responsibility.
- S3 remains private; use short-lived presigned URLs for browser transfers.
- Frontend receives only authorized data and never contains AWS credentials.
- Workflow starts and persistence operations must be idempotent and have bounded retries/timeouts.
- Guest lookup returns only the permitted published assignment fields.

## Frozen local implementation baseline

- Node.js 26.14.0 + npm 11.21.3, npm workspaces.
- React 19.3.1 + TypeScript 7.0.2 + Vite 8.4.4.
- React Konva 19.3.2 + Konva 10.14.0.
- Three.js 0.187.0 + React Three Fiber 9.8.2 + Drei 10.7.9.
- Hono 5.0.3 + `@hono/node-server` 2.1.13 + `@hono/aws-lambda` 1.0.3.
- Python 3.14 + FastAPI 0.168.1 + Uvicorn 0.58.0 + Mangum 0.22.0.
- JSON Schema Draft 2020-12 in `packages/contracts/schemas/` is canonical.

## Current AWS implementation boundary

- The existing AWS API health endpoint is verified. The deployed Node Lambda code currently exposes only `GET /health`; protected application routes, DynamoDB persistence and event membership authorization are not yet implemented in the deployed path.
- The existing Python optimizer Lambda is deployed independently. The S3 `OptimizationExecutionInput` loader and Terraform-managed Step Functions Standard workflow are introduced in the optimizer workflow implementation. Deploy the updated Python ZIP before starting workflow executions.
- The optimizer reads event-scoped S3 snapshots and returns a proposal only. It has no DynamoDB write access. Node must start the workflow only after authorization, validate its result and persist the proposal. Publishing remains a separate user-approved action.
- The workflow currently has no Node API caller. Direct/manual Step Functions executions can test the optimizer handoff after the Lambda code and Terraform resources are deployed.

## Implementation-time checks

Verify AWS account/region, IAM permissions, Lambda runtime/dependencies/package size, API Gateway integration behavior, Step Functions permissions, Bedrock model access, quotas, costs and workflow retries/timeouts during implementation. The exact Node-owned proposal-persistence task and DynamoDB keys/indexes must be derived and tested before provisioning. Do not report an AWS integration as verified until its actual service path has been exercised.
