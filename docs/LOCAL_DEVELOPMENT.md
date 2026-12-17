# Local Development — ShaadiSe

## Requirements

- Node.js 26.14.0 LTS
- npm 11.21.3
- Python 3.14
- VS Code (recommended)

## Open the default workspace

Open `ShaadiSe.code-workspace` in VS Code: **File → Open Workspace from File**.

## First-time setup

From the repository root, verify the required versions and install the committed dependencies:

```powershell
node --version
npm --version
npm ci
```

Expected versions are Node.js `26.14.0` and npm `11.21.3`. The root `package-lock.json` is committed, so `npm ci` is the standard setup command. Use `npm install` only when intentionally changing dependencies or workspace manifests, then commit the updated lockfile.

### Python optimizer environment

Windows PowerShell:

```powershell
py -3.14 -m venv services/optimizer/.venv
.\services\optimizer\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -r services/optimizer/requirements.txt
```

macOS/Linux:

```bash
python3.14 -m venv services/optimizer/.venv
source services/optimizer/.venv/bin/activate
python -m pip install --upgrade pip
python -m pip install -r services/optimizer/requirements.txt
```

In VS Code, select `services/optimizer/.venv` using **Python: Select Interpreter**.

## Run

Web + Node API:

```bash
npm run dev
```

Full local stack (activate the Python virtual environment in the same terminal first):

```bash
npm run dev:all
```

Or run a single service:

```bash
npm run dev:web
npm run dev:api
npm run dev:optimizer
```

## Local URLs

| Service | URL |
|---|---|
| Web | http://127.0.0.1:5173 |
| Node API | http://127.0.0.1:3000 |
| API health through Vite proxy | http://127.0.0.1:5173/api/health |
| Optimizer | http://127.0.0.1:8000 |
| Optimizer health | http://127.0.0.1:8000/health |

## Checks

```bash
npm run typecheck
npm run build
```

## Scaffold boundary

This scaffold does not implement product pages, authentication, authorization, persistence, CSV ingestion, seating optimization, Step Functions, Cognito, DynamoDB, S3, Bedrock or deployed AWS integrations. Health checks only prove local services start.
