# Workstream — Gandharva: Seating Optimizer and Constraint Intelligence

**Ownership:** `services/optimizer/**`. Shared schema changes go through Mann and `packages/contracts/`.

## Frozen stack

Python 3.14, FastAPI 0.168.1, Uvicorn 0.58.0 and Mangum 0.22.0. AWS Lambda runtime: `python3.14`.

## Responsibilities
- Python + FastAPI deterministic optimizer; deployed as a Python Lambda function through Mangum.
- Guest grouping, family/couple/guardian preservation and oversized family splitting.
- Hard/soft constraints, priorities and conflict detection.
- Table capacity, unique assignment, lock preservation and targeted re-optimization.
- Spatial scoring based on canonical venue geometry.
- Structured result: assignments, violations, explanations and changed guest IDs.
- Work with Mann on Step Functions input/output contract and service invocation.
- Work with Mann on Bedrock candidate-constraint contracts; the LLM proposes constraints, deterministic optimizer assigns.

## AWS Lambda workstream (Gandharva)

Gandharva owns the **optimizer-side Lambda implementation** within `services/optimizer/**`:
- Keep the FastAPI application runnable locally and adapt that same ASGI app with Mangum for Lambda.
- Provide a reproducible Python 3.14 Lambda package/artifact and document its handler/entry point and required runtime dependencies.
- Check that local and Lambda execution use the same canonical request/response schemas and deterministic optimizer behavior.
- Add a reproducible handler/package smoke test using committed synthetic fixtures.
- Once Mann has provisioned the function and execution role, collaborate on a real AWS invocation; capture the invocation result and relevant CloudWatch log evidence.

**Boundary:** Mann owns `infrastructure/**`, AWS resource provisioning/deployment configuration, IAM roles and policies, Step Functions and Node API orchestration. Gandharva must coordinate required runtime settings and permissions with Mann; do not independently change infrastructure, IAM, workflow definitions or shared contracts. The optimizer returns a proposal only and must not write to DynamoDB or publish a plan.

## Active implementation

Keep FastAPI runnable locally for deterministic tests; the deployed handler adapts the same ASGI app through Mangum. Validate requests/results against canonical JSON Schema. Use synthetic fixtures and reproducible deterministic behavior. No DynamoDB access or side effects.

## First proofs
1. FastAPI health and versioned optimize endpoint locally.
2. Deterministic result for shared fixture.
3. Capacity and unique-assignment tests.
4. Family splitting and couple/guardian preservation tests.
5. Lock preservation and targeted re-optimization tests.
6. Spatial placement affects output for representative venue fixture.
7. Infeasible/soft-compromise outputs match shared result schema.
8. Python 3.14 Lambda package/handler smoke test using a committed fixture.
9. Real AWS Lambda invocation and CloudWatch log evidence, after Mann provisions the function and least-privilege execution role.
10. Step Functions invocation proof, coordinated with Mann; this is an integration proof, not permission to own the workflow or its infrastructure.

## Handoff
- PR/commit:
- Schema/fixture versions:
- Tests/repeatability:
- Lambda artifact/handler and runtime settings:
- AWS invocation/log evidence (no secrets):
- Performance measured (dataset/conditions):
- Known gaps:
- Required integrations:
- Demo proof:
