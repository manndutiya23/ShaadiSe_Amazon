from mangum import Mangum

from app.main import app

# API Gateway / Lambda adapter for the same FastAPI app used locally.
handler = Mangum(app, lifespan="off")
