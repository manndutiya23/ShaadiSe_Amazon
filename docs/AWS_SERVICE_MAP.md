# ShaadiSe — AWS Service Map

This map records the selected AWS design, not proof of implementation. A service is integrated only when its product responsibility is implemented and verified.

| Service | Product role in Architecture A | Evidence required before calling it integrated |
|---|---|---|
| Amplify Hosting | Host the React frontend | Deployed application URL |
| API Gateway HTTP API | HTTPS entry point for the Node API | API route reaches the Node Lambda |
| Cognito User Pools | Owner/coordinator identity | Sign-in and role boundary work |
| DynamoDB | Event-scoped application state | Imported guests, venue and plan survive refresh |
| S3 | CSV uploads, exports, assets and large workflow snapshots | Real upload and generated/downloadable file |
| Lambda — Node API | Application APIs, authorization and business logic | Authenticated API requests and role checks |
| Lambda — Python optimizer | Run FastAPI optimizer through an ASGI adapter | Step Functions invokes the optimizer and receives a valid proposal |
| Lambda — workflow/ingestion tasks | CSV ingestion, request/result validation and persistence tasks | Trigger/task logs and verified results |
| Step Functions Standard | Optimization orchestration | Execution stages: validate → optimize → validate → persist proposal |
| Bedrock | Natural-language constraint interpretation | Live structured preview, approval and use |
| CloudWatch | Operational visibility | Useful success/failure logs for key paths |

Browser never holds AWS credentials or writes directly to DynamoDB. Node enforces authorization and owns application data. S3 remains private; use short-lived presigned URLs. Python receives bounded snapshots and returns a proposal without DB credentials. Bedrock output is untrusted until validated and approved.

All rows are **planned**, not integrated. Verify target account/region permissions, quotas, model access, networking, payload/time limits, IAM, costs and real product behavior before promoting a service's status.
