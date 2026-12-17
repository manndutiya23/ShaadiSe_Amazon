from fastapi import FastAPI

from app.api.errors import install_error_handlers
from app.api.optimize import router as optimize_router

app = FastAPI(
    title="ShaadiSe Optimizer",
    version="0.1.0",
    description="Deterministic wedding seating optimizer service.",
)

install_error_handlers(app)
app.include_router(optimize_router)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "shaadise-optimizer"}
