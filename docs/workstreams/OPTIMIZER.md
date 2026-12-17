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
8. Python Lambda package and Step Functions invocation proof.

## Handoff
- PR/commit:
- Schema/fixture versions:
- Tests/repeatability:
- Performance measured (dataset/conditions):
- Known gaps:
- Required integrations:
- Demo proof:
