# ShaadiSe — Architecture

**Status:** Architecture A (serverless) is selected and frozen as the design direction. Implementation, AWS account verification and runtime validation remain pending.

## System boundary

The browser runs React + TypeScript. React Konva renders 2D; React Three Fiber renders 3D. Both consume the same canonical venue geometry model. Owner/coordinator sign-in uses Cognito. The browser calls the Node application API through API Gateway HTTP API; it never accesses DynamoDB directly.

Node.js + TypeScript remains the application backend and authorization boundary. It verifies Cognito tokens and event roles, owns application business rules, reads/writes DynamoDB, brokers S3 uploads/downloads, invokes Bedrock for constraint interpretation and starts/inspects Step Functions executions.

The deterministic Python + FastAPI optimizer runs as a Python Lambda function through a Lambda-compatible ASGI adapter (for example, Mangum). It receives a versioned optimization request, computes a proposal and returns structured results. It never writes application state directly and has no DynamoDB write credentials.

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
Node.js + TypeScript application API (AWS Lambda)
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
Python + FastAPI optimizer (AWS Lambda + ASGI adapter)
  └── deterministic constraint + spatial optimization

S3 ObjectCreated → CSV ingestion Lambda → DynamoDB
CloudWatch → logs, metrics and execution visibility
```

## Request and execution boundaries

1. Node authenticates and authorizes the caller, validates event/snapshot context, creates an optimization run and starts Step Functions.
2. The workflow validates the request and invokes the Python optimizer Lambda.
3. The optimizer returns a proposal, violations, explanations and changed guest IDs. It does not persist or publish anything.
4. Workflow tasks validate the output and persist the proposal through the Node-owned application boundary.
5. Node exposes status and results. The frontend polls while the workflow runs; publication remains a separate human-approved action.

Optimization is asynchronous: the API returns `202 Accepted` with an optimization run ID/status reference rather than holding an HTTP request open. Store large request/result snapshots in S3 and pass object references through the workflow rather than moving full guest datasets through every state transition.

## AWS responsibilities

| Service | Responsibility |
|---|---|
| Amplify Hosting | Host the React frontend |
| API Gateway HTTP API | Expose the Node API over HTTPS |
| Cognito User Pools | Owner/coordinator identity |
| Node.js Lambda | Application APIs, authorization, business rules and AWS orchestration entry point |
| DynamoDB | Event-scoped application state |
| S3 | CSV uploads, exports, assets and larger workflow snapshots |
| Python Lambda | Run the deterministic FastAPI optimizer through an ASGI adapter |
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

## Pending implementation checks

Architecture A is selected; these checks do not reopen the hosting decision. During implementation, verify the target AWS account/region, IAM permissions, Lambda runtime/dependencies/package size, API Gateway integration behavior, Step Functions permissions, Bedrock model access, quotas and cost. Revisit a container-based optimizer only if measured runtime or dependency constraints make the Lambda implementation unsuitable; it is not part of the initial architecture.
