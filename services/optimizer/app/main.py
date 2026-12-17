from fastapi import FastAPI

from app.api.optimize import router as optimize_router

app = FastAPI(
    title="ShaadiSe Optimizer",
    version="0.1.0",
    description="Deterministic wedding seating optimizer service.",
)

app.include_router(optimize_router)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "shaadise-optimizer"}
