# ShaadiSe — Architecture

**Status:** Agreed logical architecture; proposed deployment details must pass Checkpoint 0 validation.

## System boundary

The browser runs React + TypeScript. React Konva renders 2D; React Three Fiber renders 3D. Both consume the canonical venue geometry model. Owner/coordinator sign-in uses Cognito. Browser calls Node; it never accesses DynamoDB directly.

Node is the application backend and authorization enforcement point. It verifies Cognito tokens and event roles, reads/writes DynamoDB, brokers S3 uploads/downloads, invokes Bedrock for constraint interpretation and starts/inspects Step Functions.

Python FastAPI is a separate deterministic optimization service. It receives a versioned request, computes a proposed arrangement and returns a structured result. It never writes application state directly.

## Logical flow

```text
Browser: React + TypeScript
  ├── React Konva 2D editor
  ├── React Three Fiber 3D walkthrough
  └── Owner/coordinator + guest lookup
          │
          ├── Cognito sign-in
          ▼
Amplify Hosting (proposed)
          ▼
Node.js + TypeScript API (App Runner proposed)
  ├── JWT verification + event authorization
  ├── Domain APIs and DynamoDB access
  ├── S3 presigned operations
  ├── Bedrock constraint interpretation
  └── Start/inspect Step Functions
          ├── DynamoDB
          ├── S3
          ├── Bedrock
          ▼
Step Functions — optimization orchestration
  ├── Validate request (Lambda)
  ├── Invoke optimizer (Lambda adapter → FastAPI)
  ├── Validate result (Lambda)
  ├── Persist draft proposal (Lambda / approved persistence boundary)
  └── Complete/fail with structured status
          ▼
Python FastAPI optimizer (App Runner proposed)

S3 ObjectCreated → ingestion Lambda → DynamoDB
CloudWatch → workflow/service logs
```

## Ownership boundaries

| Component | Owner | Contract |
|---|---|---|
| Browser UX/rendering | Laksh | Consumes Node API and shared fixtures |
| Node API | Mann | Owns authorization and application persistence |
| Python optimizer | Gandharva | Pure request → proposal response; no DB writes |
| Canonical schemas/fixtures | Shared; Mann coordinates | Versioned in `packages/contracts` |
| AWS orchestration | Mann | Step Functions owns workflow sequencing |

## AWS responsibilities

Cognito: owner/coordinator identity. DynamoDB: event-scoped state. S3: CSVs, exports and assets. Lambda: ingestion and workflow tasks. Step Functions: validation → optimizer invocation → result validation → draft persistence. Bedrock: natural-language instruction → pending constraint preview. CloudWatch: logs/visibility. Amplify/App Runner proposed for deployment, to be verified at C0.

## Optimization execution

1. Node authenticates/authorizes caller, validates event/snapshot context, creates run record and starts Step Functions.
2. Workflow validates guests, venue, constraints, assignments and locks.
3. Lambda adapter invokes Python FastAPI with versioned bounded payload.
4. Optimizer returns proposal, violations, explanations and changed guest IDs.
5. Workflow validates uniqueness, capacity, active guests, lock preservation and hard rules.
6. Proposal is persisted as a draft through approved application persistence boundary.
7. Node exposes status/result. Human review and publication are separate operations.

Use async status polling, bounded retries/timeouts and idempotency. Confirm Step Functions/Lambda/App Runner reachability and service authentication in an early deployment spike.

## CSV ingestion

Node creates import record and presigned S3 URL → browser uploads → S3 ObjectCreated triggers Lambda → Lambda validates/normalizes and writes validated guests/import status to DynamoDB → Node exposes row results. Local dev can call same parser directly; deployed AWS demo should use actual S3/Lambda path if claimed.

## Bedrock boundary

Node sends constrained context/schema request; validates output and entity IDs; creates pending interpretation. User must approve. Only approved constraints become active. Bedrock cannot write assignments or publish.

## Deployment validation

Amplify/App Runner are proposed, not guaranteed. Validate region/quotas, permissions, model access, networking, request sizes, timeouts and cost. If App Runner is unsuitable, record an AWS-hosted container fallback before building around it. API Gateway is not required unless a concrete need emerges.

## Data ownership

Node owns application data. Python optimizer has no direct DynamoDB credentials. Lambda IAM is least privilege. Frontend receives only authorized response data; never AWS secrets.
