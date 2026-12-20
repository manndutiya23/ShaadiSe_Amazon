# ShaadiSe 💍

**Intelligent wedding seating, designed around people and the venue.**  
Amazon Winter Hacks 2026 · Team: Mann, Laksh, Gandharva  
**Canonical repository:** https://github.com/manndutiya23/ShaadiSe_Amazon

> **Current state:** C1 foundations and the C3 local Node-to-FastAPI seating workflow are committed on `feat/c3-seating-frontend-integration`. The frontend seating planner now submits requests, polls run status and renders the returned assignments in the planner and 3D venue. The combined branch still needs local test/build and three-service runtime verification. AWS API Gateway and Step Functions are not yet connected. See [prototype status](docs/PROTOTYPE_STATUS.md).

ShaadiSe helps couples and wedding coordinators turn a large guest list and a real venue layout into a socially aware, spatially informed seating plan.

**Core journey:** Import guests → configure venue → define preferences → generate a seating plan → review/edit → publish → guests find their seats.

## Frozen stack

- **Deployment architecture:** AWS Amplify Hosting → API Gateway HTTP API → Node.js Lambda; Step Functions Standard orchestrates optimizer workflow.
- **Runtime/tooling:** Node.js 26.14.0 LTS, npm 11.21.3, Python 3.14.
- **Frontend:** React 19.3.1, TypeScript 7.0.2, Vite 8.4.4.
- **2D:** React Konva 19.3.2 + Konva 10.14.0.
- **3D:** Three.js 0.187.0 + React Three Fiber 9.8.2 + Drei 10.7.9.
- **API:** Hono 5.0.3; `@hono/node-server` locally and `@hono/aws-lambda` on Lambda.
- **Optimizer:** FastAPI 0.168.1 + Uvicorn 0.58.0 + Mangum 0.22.0; Lambda runtime `python3.14`.
- **Contracts:** JSON Schema Draft 2020-12 in `packages/contracts/schemas/` is canonical.

All JavaScript package versions are pinned in workspace manifests. The root `package-lock.json` has been generated and committed. Use `npm ci` for reproducible installs after cloning or pulling the repository. Use `npm install` only when intentionally changing dependencies or workspace manifests, and commit the resulting lockfile with that change.

## Repository structure

```text
apps/web/                  React/Vite frontend (Laksh)
apps/api/                  Hono Node API (Mann)
services/optimizer/        FastAPI optimizer (Gandharva)
packages/contracts/        Canonical schemas and fixtures (shared)
infrastructure/             AWS infrastructure (Mann)
data/demo/                  Synthetic demo data only
docs/                       Product and engineering documentation
package.json                npm workspaces and root commands
ShaadiSe.code-workspace     VS Code workspace
```

## Quick start

### Requirements

- Node.js 26.14.0 and npm 11.21.3.
- Python 3.14.
- VS Code (recommended).

### 1. Open the workspace

Open `ShaadiSe.code-workspace` in VS Code (File → Open Workspace from File).

### 2. Install JavaScript workspaces

From the repository root, verify the required versions and install the committed dependencies:

```powershell
node --version
npm --version
npm ci
```

Expected versions are Node.js `26.14.0` and npm `11.21.3`. The committed root `package-lock.json` makes `npm ci` the standard setup command for every teammate. Use `npm install` only when intentionally changing dependencies or workspace manifests, then commit the updated lockfile.

### 3. Set up the Python optimizer

Windows PowerShell:

```powershell
py -3.14 -m venv services/optimizer/.venv
.\services\optimizer\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -r services/optimizer/requirements-dev.txt
```

macOS/Linux:

```bash
python3.14 -m venv services/optimizer/.venv
source services/optimizer/.venv/bin/activate
python -m pip install --upgrade pip
python -m pip install -r services/optimizer/requirements-dev.txt
```

In VS Code, select `services/optimizer/.venv` as the Python interpreter.

### 4. Start the services

With the Python virtual environment activated, start all three local services:

```bash
npm run dev:all
```

- Web: http://127.0.0.1:5173
- Node API: http://127.0.0.1:3000
- Node API health: http://127.0.0.1:3000/health
- Optimizer health: http://127.0.0.1:8000/health

The local Node server mounts the C3 optimization endpoints and calls FastAPI at `OPTIMIZER_BASE_URL` (default `http://127.0.0.1:8000`). This is a local development workflow, not the deployed AWS workflow.

### Root commands

| Command | Purpose |
|---|---|
| `npm run dev` | Start Vite web + local Hono API |
| `npm run dev:all` | Start web + API + Python optimizer (activate .venv first) |
| `npm run dev:web` | Start web only |
| `npm run dev:api` | Start local API, including C3 optimizer routes |
| `npm run dev:optimizer` | Start optimizer only (activate .venv first) |
| `npm run typecheck` | Type-check web and API |
| `npm run build` | Build web and API |
| `npm run test --workspace @shaadise/api` | Run API and local optimizer adapter tests |

## Current implementation boundary

- **Web:** app shell, dashboard, venue workspace, 2D editor, 3D scene, synthetic guest CSV import and figurines exist. The seating planner runs on the local optimizer or, in AWS mode, on the deployed workflow, and supports seating rules (with AI proposals), manual moves/swaps/locks, review, publication, revisions and rollback, guest invitations and exports.
- **Node API:** health/error handling and a C3 local optimizer adapter exist. The adapter is mounted by `src/local-app.ts`; its run store is in memory and is intentionally not part of the Lambda app. API tests are committed but must be executed locally.
- **Python optimizer:** deterministic optimizer and Lambda handler are implemented. Its progress log records 237 passing Python tests and an actual optimizer Lambda invocation in `ap-south-1`. This is separate from Node/Step Functions integration.
- **Deployed on AWS (verified 20 Dec 2026):** the web app on Amplify (https://main.d2vfurqsygpa77.amplifyapp.com) → Cognito → API Gateway → Node Lambda → DynamoDB, S3 CSV ingestion and exports, Step Functions → Python optimizer Lambda, guest invitation lookup. AI rule interpretation uses Groq from the Node Lambda, not Bedrock. See `docs/PROTOTYPE_STATUS.md` and `docs/DEMO_SCRIPT.md`.

Do not claim a local route is an AWS-backed path or describe a component as integrated until its end-to-end evidence exists.

## Team ownership

- Mann: `apps/api/**`, `infrastructure/**`, root configuration/lockfile and shared-contract stewardship.
- Laksh: `apps/web/**`.
- Gandharva: `services/optimizer/**`.
- Shared schemas: `packages/contracts/**`; changes are coordinated by Mann and reviewed by affected owners.

## Security and demo data

- Never commit real guest personal information. Use synthetic guests only.
- Never commit AWS credentials, Cognito secrets, tokens, presigned URLs or real environment files.
- Frontend `VITE_*` variables are public build-time configuration, never secrets.
- Guest lookup must never expose private dietary/accessibility data.

See [Project Brief](docs/PROJECT_BRIEF.md), [Architecture](docs/ARCHITECTURE.md), [API Contract](docs/API_CONTRACT.md), [Data Model](docs/DATA_MODEL.md), [Contributing](CONTRIBUTING.md) and [Prototype Status](docs/PROTOTYPE_STATUS.md).
