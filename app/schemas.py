from datetime import datetime
from enum import Enum
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


# ==========================================
# MODOS DE FUNCIONAMIENTO
# ==========================================

class ControlMode(str, Enum):
    DESKTOP = "desktop"
    GAME = "game"


# ==========================================
# GESTOS RECONOCIDOS
# ==========================================

class RecognizedGesture(str, Enum):
    INDEX = "index"
    PINCH = "pinch"
    OPEN_HAND = "open_hand"
    FIST = "fist"
    NEUTRAL = "neutral"


class HandSide(str, Enum):
    LEFT = "left"
    RIGHT = "right"


# ==========================================
# SOLICITUD PARA INICIAR UNA SESIÓN
# ==========================================

class SessionStartRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    mode: ControlMode


# ==========================================
# RESPUESTA DE UNA OPERACIÓN DE SESIÓN
# ==========================================

class SessionActionResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: Literal["started", "stopped"]
    session_id: str
    mode: ControlMode
    message: str


# ==========================================
# RESPUESTA DEL ESTADO DE LA SESIÓN
# ==========================================

class SessionStatusResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    active: bool
    session_id: str | None = None
    mode: ControlMode | None = None
    started_at: datetime | None = None
    message: str


# ==========================================
# AUTENTICACIÓN PARA WEBSOCKET
# ==========================================

class WebSocketAuthMessage(BaseModel):
    model_config = ConfigDict(extra="forbid")

    type: Literal["auth"]
    token: str = Field(min_length=32, max_length=256)


# ==========================================
# MENSAJES DE GESTOS
# ==========================================

class GestureMessage(BaseModel):
    model_config = ConfigDict(extra="forbid")

    type: Literal["gesture"]

    mode: ControlMode
    gesture: RecognizedGesture
    hand: HandSide = HandSide.RIGHT

    # Coordenadas normalizadas entre 0 y 1
    x: float = Field(ge=0.0, le=1.0)
    y: float = Field(ge=0.0, le=1.0)

    # Confianza opcional del reconocimiento
    confidence: float | None = Field(
        default=None,
        ge=0.0,
        le=1.0
    )
