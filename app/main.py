from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.routes.sessions import router as sessions_router
from app.routes.websocket import router as websocket_router

# ==========================================
# DIRECTORIOS DEL PROYECTO
# ==========================================

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"


# ==========================================
# APLICACIÓN PRINCIPAL
# ==========================================

app = FastAPI(
    title="AirControl API",
    description=(
        "Servicio web para controlar una computadora "
        "mediante gestos manuales."
    ),
    version="1.0.0"
)


# ==========================================
# REGISTRO DE RUTAS
# ==========================================


app.include_router(sessions_router)
app.include_router(websocket_router)


# ==========================================
# ARCHIVOS ESTÁTICOS
# ==========================================

app.mount(
    "/static",
    StaticFiles(directory=STATIC_DIR),
    name="static"
)


# ==========================================
# INTERFAZ WEB
# ==========================================

@app.get("/")
async def inicio():
    return FileResponse(STATIC_DIR / "index.html")


# ==========================================
# ESTADO DEL SERVICIO
# ==========================================

@app.get("/health")
async def health():
    return {
        "status": "healthy",
        "service": "AirControl"
    }
