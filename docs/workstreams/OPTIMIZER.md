# Workstream — Gandharva: Seating Optimizer and Constraint Intelligence

**Ownership:** `services/optimizer/` and this handoff. Shared schema changes go through `packages/contracts/`.

## Responsibilities

- Python + FastAPI deterministic optimizer; deployed as a Python Lambda function through a Lambda-compatible ASGI adapter (for example, Mangum).
- Guest grouping, family/couple/guardian preservation and oversized family splitting.
- Hard/soft constraints, priorities and conflict detection.
- Table capacity, unique assignment, lock preservation and targeted re-optimization.
- Spatial scoring based on canonical venue geometry.
- Structured result: assignments, violations, explanations and changed guest IDs.
- Work with Mann on Step Functions and Bedrock candidate-constraint contracts.

## Independent development (future implementation phase)

Keep FastAPI runnable locally for quick deterministic tests; the deployed handler will adapt the same ASGI app for Lambda. Validate requests/results against shared JSON Schema. Use synthetic fixtures and reproducible deterministic behavior. No DynamoDB access or side effects.

## First proofs (future)

1. FastAPI health and versioned optimize endpoint locally.
2. Deterministic result for shared fixture.
3. Capacity and unique assignment tests.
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
