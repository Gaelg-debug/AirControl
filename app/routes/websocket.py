import asyncio

from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from pydantic import ValidationError
from app.services.controller_manager import (
    desktop_controller,
    game_controller,
)

from app.schemas import (
    WebSocketAuthMessage,
    GestureMessage
)

from app.security import is_valid_api_token

from app.services.session_manager import session_manager


router = APIRouter()




# ==========================================
# CONEXIÓN WEBSOCKET DE AIRCONTROL
# ==========================================

@router.websocket("/ws/control")
async def websocket_control(websocket: WebSocket):

    await websocket.accept()

    # --------------------------------------
    # 1. AUTENTICACIÓN INICIAL
    # --------------------------------------

    try:
        # El cliente tiene 10 segundos para autenticarse
        auth_data = await asyncio.wait_for(
            websocket.receive_json(),
            timeout=10.0
        )

        auth_message = WebSocketAuthMessage.model_validate(
            auth_data
        )

        if not is_valid_api_token(auth_message.token):
            await websocket.close(
                code=1008,
                reason="Autenticacion incorrecta."
            )
            return

    except asyncio.TimeoutError:
        await websocket.close(
            code=1008,
            reason="Tiempo de autenticacion agotado."
        )
        return

    except (ValidationError, ValueError):
        await websocket.close(
            code=1008,
            reason="Mensaje de autenticacion no valido."
        )
        return

    except WebSocketDisconnect:
        return

    # --------------------------------------
    # 2. CONFIRMAR AUTENTICACIÓN
    # --------------------------------------

    await websocket.send_json({
        "type": "auth",
        "status": "authenticated",
        "message": "Conexion autorizada."
    })

    # --------------------------------------
    # 3. RECIBIR GESTOS
    # --------------------------------------

    try:
        while True:

            raw_message = await websocket.receive_json()

            if isinstance(raw_message, dict) and raw_message.get("type") == "ping":

                timestamp = raw_message.get("timestamp")

                if isinstance(timestamp, (int, float)):
                    await websocket.send_json({
                        "type": "pong",
                        "timestamp": timestamp

                    })

                    continue
            try:
                gesture_message = GestureMessage.model_validate(
                    raw_message
                )

            except ValidationError:
                await websocket.send_json({
                    "type": "error",
                    "code": "invalid_message",
                    "message": "El mensaje de gesto no cumple el esquema."
                })
                continue

            # ----------------------------------
            # 4. COMPROBAR SESIÓN ACTIVA
            # ----------------------------------

            session = await session_manager.get_status()

            if not session.active:

                await websocket.send_json({
                    "type": "error",
                    "code": "session_not_active",
                    "message": "No existe una sesion activa."
                })
                continue

            # ----------------------------------
            # 5. COMPROBAR MODO DE CONTROL
            # ----------------------------------

            if session.mode != gesture_message.mode:

                await websocket.send_json({
                    "type": "error",
                    "code": "mode_mismatch",
                    "message": "El modo del gesto no coincide con la sesion."
                })
                continue
            # ----------------------------------
            # 5. EJECUTAR CONTROLADOR SEGÚN MODO
            # ----------------------------------

            if gesture_message.mode.value == "desktop":

                await asyncio.to_thread(
                desktop_controller.handle_gesture,
                gesture_message.hand.value,
                gesture_message.gesture.value,
                gesture_message.x,
                gesture_message.y,
                )

            elif gesture_message.mode.value == "game":

                await asyncio.to_thread(
                game_controller.handle_gesture,
                gesture_message.hand.value,
                gesture_message.gesture.value,
                gesture_message.x,
                gesture_message.y,
                gesture_message.confidence,
            )
            # ----------------------------------
            # 6. CONFIRMAR RECEPCIÓN DEL GESTO
            # ----------------------------------
            await websocket.send_json({
                "type": "gesture_received",
                "mode": gesture_message.mode.value,
                "hand": gesture_message.hand.value,
                "gesture": gesture_message.gesture.value,
                "x": gesture_message.x,
                "y": gesture_message.y,
                "message": "Gesto recibido correctamente."
            })

    except WebSocketDisconnect:
        print("Cliente AirControl desconectado.")

    except ValueError:
        print("Se recibio un mensaje JSON no valido.")
