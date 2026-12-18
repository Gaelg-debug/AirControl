from fastapi import APIRouter, Depends, HTTPException, status

from app.security import verify_api_token

from app.schemas import (
    SessionStartRequest,
    SessionActionResponse,
    SessionStatusResponse
)

from app.services.session_manager import (
    session_manager,
    SessionAlreadyActive,
    NoActiveSession
)


# ==========================================
# CONFIGURACIÓN DEL ROUTER
# ==========================================

router = APIRouter(
    prefix="/api/v1/session",
    tags=["Sesiones"]
)


# ==========================================
# INICIAR SESIÓN
# ==========================================

@router.post(
    "/start",
    response_model=SessionActionResponse,
    status_code=status.HTTP_201_CREATED
)
async def start_session(
    request: SessionStartRequest,
    authenticated: bool = Depends(verify_api_token)
):
    try:
        result = await session_manager.start(request.mode)
        return result

    except SessionAlreadyActive:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Ya existe una sesión activa."
        )


# ==========================================
# DETENER SESIÓN
# ==========================================

@router.post(
    "/stop",
    response_model=SessionActionResponse
)
async def stop_session(
    authenticated: bool = Depends(verify_api_token)
):
    try:
        result = await session_manager.stop()
        return result

    except NoActiveSession:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="No existe una sesión activa para detener."
        )


# ==========================================
# CONSULTAR ESTADO
# ==========================================

@router.get(
    "/status",
    response_model=SessionStatusResponse
)
async def get_session_status(
    authenticated: bool = Depends(verify_api_token)
):
    return await session_manager.get_status()
