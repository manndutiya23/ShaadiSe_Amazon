# ShaadiSe — AWS Service Map

An AWS service is integrated only when its product responsibility is implemented and verified. Resource existence or an architecture diagram is not evidence.

| Service | Product role | Demo proof |
|---|---|---|
| Cognito User Pools | Owner/coordinator identity | Sign-in and role boundary |
| DynamoDB | Event-scoped application state | Imported guests/venue/plan survive refresh |
| S3 | CSV imports, exports, assets | Real upload and generated file |
| Lambda | CSV ingestion and workflow tasks | Trigger/task logs and result |
| Step Functions | Optimization orchestration | Execution stages: validate → optimizer → validate → draft |
| Bedrock | Natural-language constraint interpretation | Live structured preview, approval and use |
| CloudWatch | Operational visibility | Success/failure logs |
| Amplify Hosting | Proposed frontend deployment | Deployed URL |
| App Runner | Proposed Node/Python hosting | Deployed API and optimizer path |

Browser never holds AWS credentials or writes directly to DynamoDB. Node enforces auth/data ownership; S3 remains private; short-lived presigned URLs only. Python receives snapshots and returns proposal; no DB credentials. Bedrock output is untrusted until validated and approved.

Verify region availability, quotas, permissions, model access, networking, payload/time limits, IAM, costs and real product proof before marking a service integrated.
