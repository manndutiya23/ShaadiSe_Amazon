from fastapi import FastAPI

app = FastAPI(
    title="ShaadiSe Optimizer",
    version="0.1.0",
    description="Deterministic wedding seating optimizer service.",
)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "shaadise-optimizer"}
