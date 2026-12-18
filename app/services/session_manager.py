import asyncio
from datetime import datetime, timezone
from uuid import uuid4

from app.schemas import (
    ControlMode,
    SessionActionResponse,
    SessionStatusResponse
)


# ==========================================
# ERRORES DE GESTIÓN DE SESIONES
# ==========================================

class SessionAlreadyActive(Exception):
    """Se intenta iniciar una sesión cuando ya existe otra activa."""


class NoActiveSession(Exception):
    """Se intenta detener una sesión que no existe."""


# ==========================================
# ADMINISTRADOR DE SESIONES
# ==========================================

class SessionManager:

    def __init__(self):
        self._session = None

        # Evita modificaciones simultáneas del estado
        self._lock = asyncio.Lock()

    # ======================================
    # INICIAR SESIÓN
    # ======================================

    async def start(self, mode: ControlMode) -> SessionActionResponse:

        async with self._lock:

            if self._session is not None:
                raise SessionAlreadyActive(
                    "Ya existe una sesión activa."
                )

            session_id = str(uuid4())

            started_at = datetime.now(timezone.utc)

            self._session = {
                "session_id": session_id,
                "mode": mode,
                "started_at": started_at
            }

            return SessionActionResponse(
                status="started",
                session_id=session_id,
                mode=mode,
                message="Sesión iniciada correctamente."
            )

    # ======================================
    # DETENER SESIÓN
    # ======================================

    async def stop(self) -> SessionActionResponse:

        async with self._lock:

            if self._session is None:
                raise NoActiveSession(
                    "No existe una sesión activa."
                )

            current_session = self._session

            self._session = None

            return SessionActionResponse(
                status="stopped",
                session_id=current_session["session_id"],
                mode=current_session["mode"],
                message="Sesión detenida correctamente."
            )

    # ======================================
    # CONSULTAR ESTADO
    # ======================================

    async def get_status(self) -> SessionStatusResponse:

        async with self._lock:

            if self._session is None:

                return SessionStatusResponse(
                    active=False,
                    message="No hay ninguna sesión activa."
                )

            return SessionStatusResponse(
                active=True,
                session_id=self._session["session_id"],
                mode=self._session["mode"],
                started_at=self._session["started_at"],
                message="Sesión activa."
            )


# ==========================================
# INSTANCIA COMPARTIDA DEL ADMINISTRADOR
# ==========================================

session_manager = SessionManager()
