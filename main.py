
from fastapi import FastAPI
from fastapi.responses import RedirectResponse
from fastapi.staticfiles import StaticFiles

from routers.stations import router as stations_router
from routers.station_air_quality import router as station_air_quality_router
from routers.routes import router as routes_router
from routers.saved_routes import router as saved_routes_router
from routers.auth import router as auth_router

app = FastAPI(
    title="DemAI API",
    description="Eco-Friendly Route Recommendation REST API",
    version="1.0.0"
)

app.include_router(stations_router)
app.include_router(station_air_quality_router)
app.include_router(routes_router)
app.include_router(saved_routes_router)
app.include_router(auth_router)

@app.get("/", include_in_schema=False)
def root():
    return RedirectResponse(url="/app/index.html", status_code=307)


@app.get("/health", tags=["Health"])
def health():
    return {"message": "DemAI API is running"}

app.mount("/css", StaticFiles(directory="frontend/src/css"), name="css")
app.mount("/js", StaticFiles(directory="frontend/src/js"), name="js")
app.mount("/app", StaticFiles(directory="frontend/src/html", html=True), name="frontend")
