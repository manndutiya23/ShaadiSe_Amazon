# Contributing to ShaadiSe

We have three developers working in parallel. These rules prevent duplicate ownership, incompatible interfaces and late integration.

## Current phase

Implementation phase active (C1). C0 product/architecture/contract baseline is complete and frozen. Work inside the assigned paths, use the root workspace and canonical schemas, and report verification honestly. AWS deployment is incremental; do not claim it before evidence exists.

## Before coding

1. Read `README.md`, `docs/PROJECT_BRIEF.md`, `docs/ARCHITECTURE.md` and your workstream handoff.
2. Check `docs/PROTOTYPE_STATUS.md` and GitHub Issues.
3. Use canonical JSON Schemas and fixtures in `packages/contracts/`.
4. Use the frozen npm/Node/React/Vite/Hono/Python baseline. Do not independently change shared fields, routes, package manager or root tooling.
5. Guest forms/imports/contracts use `ageGroup` only; never request numeric `age`.

## Ownership

- Mann: `apps/api/**`, `infrastructure/**`, root `package.json`, root lockfile, Node version files, root scripts and shared-contract stewardship.
- Laksh: `apps/web/**`.
- Gandharva: `services/optimizer/**`.
- Shared: `packages/contracts/**`; Mann coordinates edits and affected workstream owners review them.

Do not modify another owner's path without an explicit handoff. Cross-workstream API/schema changes are coordinated before implementation.

## Local workspace

Requirements: Node.js 26.14.0, npm 11.21.3 and Python 3.14.

- The root `package-lock.json` is committed. After cloning or pulling, run `npm ci` from the repository root.
- Use `npm install` only when intentionally changing dependencies or workspace manifests, and commit the resulting lockfile update.
- `npm run dev` starts web + Node API.
- Activate `services/optimizer/.venv`, then `npm run dev:all` to start all three services.
- `npm run typecheck` and `npm run build` run JavaScript workspace checks.

## Branches and commits

Use short-lived branches: `feat/web-<description>`, `feat/api-<description>`, `feat/optimizer-<description>`, `fix/<description>`, `docs/<description>`. Do not push directly to `main` during parallel implementation. Keep `main` integrated and demo-safe.

## Pull requests

Open PRs for significant changes, shared contracts, cross-workstream changes and infrastructure. State: what/why; workstreams affected; contract/API changes; tests/build/lint; integration verification; incomplete/risky areas; AWS resources/permissions/cost impact. Small isolated changes need not create process overhead.

## Contract-change protocol

Never silently change a guest, venue, constraint, assignment, optimizer or API shape. Propose and notify consumers; update JSON Schema and TS types/validators; update fixtures/examples; update Node/Python validation/tests; update docs/decision record. Prefer additive changes; call out breaking changes.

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
