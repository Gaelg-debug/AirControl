import secrets

from fastapi import Depends, HTTPException, status
from fastapi.security import (
    HTTPAuthorizationCredentials,
    HTTPBearer
)

from app.config import AIRCONTROL_TOKEN


# Esquema de autenticación HTTP Bearer
bearer_scheme = HTTPBearer(auto_error=False)


def is_valid_api_token(token: str | None) -> bool:
    """
    Comprueba si el token recibido coincide con el token privado.
    Esta función se comparte entre HTTP y WebSocket.
    """

    if not token:
        return False

    return secrets.compare_digest(
        token,
        AIRCONTROL_TOKEN
    )


async def verify_api_token(
    credentials: HTTPAuthorizationCredentials | None = Depends(
        bearer_scheme
    )
):
    """
    Protege los endpoints REST mediante autenticación Bearer.
    """

    if credentials is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Autenticación requerida.",
            headers={"WWW-Authenticate": "Bearer"}
        )

    if credentials.scheme.lower() != "bearer":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Esquema de autenticación no válido.",
            headers={"WWW-Authenticate": "Bearer"}
        )

    if not is_valid_api_token(credentials.credentials):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token de autenticación incorrecto.",
            headers={"WWW-Authenticate": "Bearer"}
        )

    return True
