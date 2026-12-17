# Seating optimizer

**Owner:** Gandharva  
**Path ownership:** `services/optimizer/**`

## Frozen stack

- Python 3.14
- FastAPI 0.168.1
- Uvicorn 0.58.0 for local development
- Mangum 0.22.0 for AWS Lambda ASGI handler
- AWS Lambda runtime `python3.14`

## Local setup (from repository root)

Windows PowerShell:

```powershell
py -3.14 -m venv services/optimizer/.venv
.\services\optimizer\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -r services/optimizer/requirements.txt
npm run dev:optimizer
```

macOS/Linux:

```bash
python3.14 -m venv services/optimizer/.venv
source services/optimizer/.venv/bin/activate
python -m pip install --upgrade pip
python -m pip install -r services/optimizer/requirements.txt
npm run dev:optimizer
```

The scaffold exposes `GET /health` locally and a Mangum handler for Lambda. It contains no seating algorithm yet.

Validate requests/results against canonical JSON Schemas in `packages/contracts/schemas/`. Use `OptimizerGuest` as the input guest projection. The optimizer is proposal-only: no DynamoDB access, canonical application writes or publication.
