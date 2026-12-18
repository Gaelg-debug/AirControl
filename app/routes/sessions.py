import asyncio
import logging

from fastapi import APIRouter, Depends, HTTPException, status

from app.security import verify_api_token

from app.schemas import (
    ControlMode,
    SessionStartRequest,
    SessionActionResponse,
    SessionStatusResponse,
)

from app.services.session_manager import (
    session_manager,
    SessionAlreadyActive,
    NoActiveSession,
)

from app.services.controller_manager import (
    desktop_controller,
    game_controller,
)


logger = logging.getLogger(__name__)

router = APIRouter(
    prefix="/api/v1/session",
    tags=["Sesiones"],
)


def get_controller(mode: ControlMode):
    """Obtiene el controlador correspondiente al modo."""
    if mode == ControlMode.GAME:
        return game_controller

    return desktop_controller


@router.post(
    "/start",
    response_model=SessionActionResponse,
    status_code=status.HTTP_201_CREATED,
)
async def start_session(
    request: SessionStartRequest,
    authenticated: bool = Depends(verify_api_token),
):
    try:
        result = await session_manager.start(request.mode)

    except SessionAlreadyActive:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Ya existe una sesión activa.",
        )

    controller = get_controller(result.mode)

    try:
        # Preparar el controlador fuera del event loop.
        await asyncio.to_thread(controller.resume)

    except Exception:
        logger.exception("No se pudo activar el controlador.")

        try:
            await asyncio.to_thread(controller.stop)
        finally:
            await session_manager.stop()

        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="No se pudo activar el controlador.",
        )

    logger.info("Sesión iniciada en modo %s.", result.mode.value)

    return result


@router.post(
    "/stop",
    response_model=SessionActionResponse,
)
async def stop_session(
    authenticated: bool = Depends(verify_api_token),
):
    try:
        result = await session_manager.stop()

    except NoActiveSession:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="No existe una sesión activa para detener.",
        )

    controller = get_controller(result.mode)

    try:
        # Liberar las teclas o botones y deshabilitar el controlador.
        await asyncio.to_thread(controller.stop)

    except Exception:
        logger.exception("Error al detener el controlador.")

        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="La sesión terminó, pero ocurrió un error al liberar el controlador.",
        )

    logger.info("Sesión detenida en modo %s.", result.mode.value)

    return result


@router.get(
    "/status",
    response_model=SessionStatusResponse,
)
async def get_session_status(
    authenticated: bool = Depends(verify_api_token),
):
    return await session_manager.get_status()
