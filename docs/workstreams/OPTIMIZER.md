# Workstream — Gandharva: Seating Optimizer and Constraint Intelligence

**Ownership:** `services/optimizer/**`, optimizer tests, synthetic fixtures and performance/quality evidence. Shared schema changes go through Mann and `packages/contracts/`.

## Implemented foundation

- Deterministic Python/FastAPI optimizer deployed through the Python 3.14 Lambda handler.
- Family, couple/guardian and guest grouping logic.
- Hard/soft constraint evaluation, priority handling, spatial scoring and infeasibility reporting.
- Capacity, unique assignment and lock-preservation logic with canonical request/result validation.
- S3-reference execution support and Step Functions orchestration are deployed.
- A Cognito-authenticated Node-started 10-guest optimization completed with 10 assigned, 0 unassigned and 0 violations.
- A separate direct 450-guest optimizer Lambda run returned 441 assignments. It is a standalone scale datapoint, not full-stack acceptance.

## Final-sprint ownership

1. Verify the deployed S3-reference loader and execution envelope against `optimization-execution-input.schema.json` / the current canonical execution contract and `optimization-result.schema.json`.
2. Prepare a reproducible synthetic dataset around 400–500 guests, including family groups, couple/guardian links, dietary preferences, VIPs, spatial landmarks and representative hard/soft constraints. Commit only synthetic data.
3. Test result invariants: guest/chair uniqueness, table capacity, valid guest/table/chair references, cancelled guests, locked assignments and hard-constraint outcomes.
4. Test infeasible requests and soft compromises. Explanations must distinguish unmet hard requirements from compromised preferences.
5. Record repeatability and runtime with the dataset size and test conditions. Do not claim a benchmark from a single unrecorded run.
6. Pair with Mann to run the large scenario through the Node-started AWS route: Cognito → API Gateway → Node → S3 snapshot → Step Functions → Python optimizer → Node validation/proposal persistence.
7. Confirm the completed proposal is retrievable through Node for the correct event/run and can be applied by the frontend to a persistent seating draft.
8. Capture execution and CloudWatch evidence; provide a concise explanation of why assignments were chosen and which preferences were compromised.

## Ownership boundary

Mann owns `infrastructure/**`, IAM, AWS provisioning, API Gateway, Node application authorization/persistence and Step Functions definitions. Gandharva must coordinate required runtime settings but must not independently change IAM, Terraform, workflow definitions or Node-owned data persistence. The optimizer returns proposals only.

## Acceptance / handoff

- The integrated 400–500 guest run is started through Node, not solely by invoking the Lambda directly.
- Result is schema-valid and tied to the expected event/run IDs.
- Guest/chair uniqueness, capacity, references and hard constraints are checked and recorded.
- Locked assignments remain fixed or the run reports a clear infeasible/error result.
- Assigned/unassigned counts, violation counts, runtime, dataset characteristics and limitations are documented.
- Handoff includes test commands, fixture reference, execution/run ID, CloudWatch evidence and known gaps.

See [Final Sprint — Integration, Acceptance and Release](../FINAL_SPRINT_PLAN.md) for the shared sequence and release gates.
