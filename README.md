# ShaadiSe 💍

**Intelligent wedding seating, designed around people and the venue.**  
Amazon Winter Hacks 2026 · Team: Mann, Laksh, Gandharva

> **Current phase:** Documentation and contract refinement only. Product direction and Architecture A are documented; application implementation and AWS deployment are planned for a later phase. See [prototype status](docs/PROTOTYPE_STATUS.md).

ShaadiSe helps couples and wedding coordinators turn a large guest list and a real venue layout into a socially aware, spatially informed seating plan. It combines family relationships, age groups, dietary needs, accessibility, table capacities and venue geometry, then lets organizers review, edit, publish and share the result with guests.

**Core journey:** Import guests → configure venue → define preferences → generate a seating plan → review/edit → publish → guests find their seats.

## Product boundaries

ShaadiSe focuses on one wedding function at a time. It is not a general wedding-planning suite or production-scale venue-design system. The hackathon goal is a coherent, polished, demonstrable product experience. See [the project brief](docs/PROJECT_BRIEF.md).

## Technology and architecture direction

- Web: React + TypeScript, hosted on AWS Amplify Hosting.
- 2D editor: React Konva.
- 3D walkthrough: Three.js + React Three Fiber.
- Application API: Node.js + TypeScript on AWS Lambda, exposed through API Gateway HTTP API.
- Optimizer: Python + FastAPI on AWS Lambda, using a Lambda-compatible ASGI adapter.
- Workflow: AWS Step Functions Standard orchestrates optimization asynchronously.
- Core AWS services: Cognito, DynamoDB, S3, Lambda, Step Functions, Bedrock, API Gateway and CloudWatch.

**Architecture A (serverless) is the selected and frozen design direction.** The initial design uses Lambda-based application and optimizer services rather than always-running containers. Actual AWS account permissions, quotas, model access and deployed behavior will be checked when implementation begins.

## Repository structure

```text
apps/web/                  React application (Laksh)
apps/api/                  Node.js application API (Mann)
services/optimizer/        Python seating optimizer (Gandharva)
packages/contracts/        Canonical schemas, types and fixtures (shared)
infrastructure/             AWS infrastructure and deployment
data/demo/                  Synthetic demo data only
docs/                       Project and engineering documentation
```

Workspace tooling and app setup commands will be added during the implementation phase. Do not create duplicate app structures or choose tooling independently before reading [CONTRIBUTING.md](CONTRIBUTING.md).

## Start here

1. [Project brief](docs/PROJECT_BRIEF.md)
2. [Architecture](docs/ARCHITECTURE.md)
3. [API contract](docs/API_CONTRACT.md)
4. [Data model](docs/DATA_MODEL.md)
5. [Integration plan](docs/INTEGRATION_PLAN.md)
6. [Contributing](CONTRIBUTING.md)
7. [Prototype status](docs/PROTOTYPE_STATUS.md)

## Team ownership

- Mann: platform architecture, Node API, AWS, security and integration.
- Laksh: frontend, UX, 2D venue editor and 3D experience.
- Gandharva: Python optimizer, constraint handling and AI constraint-intelligence collaboration.

## Security and demo-data policy

- Never commit real guest personal information. Use synthetic guests only.
- Never commit AWS credentials, Cognito secrets, Bedrock keys, tokens, presigned URLs or real environment files.
- Frontend `VITE_*` variables are public build-time configuration, never secrets.
- Keep guest lookup minimal and never expose private dietary/accessibility data.

## Current status

The documentation scaffold, draft schema set and initial fixtures are committed. Application features, contract validation tooling and AWS integrations are not implemented or verified yet. See [Prototype status](docs/PROTOTYPE_STATUS.md) for evidence-based status.

## License

No license has been selected. All rights reserved by default; do not assume reuse rights.
