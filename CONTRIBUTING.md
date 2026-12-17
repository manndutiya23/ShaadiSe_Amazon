# Contributing to ShaadiSe

We have three developers working in parallel. These rules prevent incompatible interfaces and late integration; they are not ceremony.

## Current phase

The current phase is documentation and contract refinement only. Do not start application implementation, deploy AWS resources or claim integrations until the documentation baseline is reviewed and the team explicitly moves into implementation.

## Before coding

1. Read `README.md`, `docs/PROJECT_BRIEF.md`, `docs/ARCHITECTURE.md` and your workstream handoff.
2. Check `docs/PROTOTYPE_STATUS.md` and GitHub Issues.
3. Use canonical draft schemas and fixtures in `packages/contracts/`.
4. Do not choose package manager/scaffolding or shared field names independently; record unresolved implementation choices in `docs/DECISIONS.md`.
5. Guest forms/imports/contracts use `ageGroup` only; never request a numeric age.

## Ownership

- Mann: `apps/api/`, `infrastructure/`, contract coordination.
- Laksh: `apps/web/`.
- Gandharva: `services/optimizer/`.
- Shared: `packages/contracts/`, root config and cross-workstream docs. Coordinate before editing.

Ownership is accountability, not permission to ignore review. Notify the owner before changing another workstream's public interface.

## Branches and commits

Use short-lived branches: `feat/web-<description>`, `feat/api-<description>`, `feat/optimizer-<description>`, `fix/<description>`, `docs/<description>`. Once parallel implementation starts, do not push directly to `main`. Keep `main` integrated and demo-safe.

## Pull requests

Open PRs for significant changes, shared contracts, cross-workstream changes and infrastructure. State: what/why; workstreams affected; contract/API changes; tests/build/lint; integration verification; incomplete/risky areas; AWS resources/permissions/cost impact. Small isolated changes need not create process overhead.

## Contract-change protocol

Never silently change a guest, venue, constraint, assignment, optimizer or API shape. Propose and notify consumers; update JSON Schema and TS types; update fixtures/examples; update Node/Python validation/tests; update docs/decision record. Prefer additive changes during implementation; call out breaking changes.

## Integration and mocks

- Frontend works from canonical fixtures while API is unfinished.
- Optimizer works from canonical request fixtures while Node/Step Functions is unfinished.
- Node tests APIs against the same schemas/fixtures.
- A mock is never evidence of deployed AWS integration.
- Do not merge incompatible interfaces with a note to fix later.

## Security/Git hygiene

Never commit `.env`, AWS credentials, Cognito secrets, tokens, presigned URLs, private keys or real guest data. Commit `.env.example` with placeholders. Never put secrets in `VITE_*` variables. Use synthetic data only and least-privilege IAM.

## Definition of done

Committed, documented as needed, component-tested, contract-compatible and integrated at the relevant checkpoint. “Works on my branch” is not complete.

## Handoff

At checkpoints, provide PR/commit, tests, schemas consumed/changed, integration status, known gaps, next dependency and demo proof.
