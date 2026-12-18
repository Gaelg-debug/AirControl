import asyncio
import json
import ssl
from pathlib import Path

import websockets

from app.config import AIRCONTROL_TOKEN


# ==========================================
# CONFIGURACIÓN DEL CLIENTE DE PRUEBA
# ==========================================

BASE_DIR = Path(__file__).resolve().parent.parent

ROOT_CA = BASE_DIR / "certs" / "rootCA.pem"

WS_URL = "wss://localhost:8000/ws/control"


async def test_websocket():

    # Confiar en la autoridad certificadora de AirControl
    ssl_context = ssl.create_default_context(
        cafile=str(ROOT_CA)
    )

    print("\n--- CONECTANDO AL SERVIDOR ---")

    async with websockets.connect(
        WS_URL,
        ssl=ssl_context,
        open_timeout=10
    ) as websocket:

        print("Conexion WebSocket establecida.")

        # ----------------------------------
        # 1. ENVIAR AUTENTICACIÓN
        # ----------------------------------

        auth_message = {
            "type": "auth",
            "token": AIRCONTROL_TOKEN
        }

        await websocket.send(json.dumps(auth_message))

        auth_response = json.loads(
            await websocket.recv()
        )

        print("\n--- AUTENTICACION ---")
        print(auth_response)

        assert auth_response["status"] == "authenticated"

        # ----------------------------------
        # 2. ENVIAR UN GESTO
        # ----------------------------------

        gesture_message = {
            "type": "gesture",
            "mode": "desktop",
            "hand": "right",
            "gesture": "index",
            "x": 0.65,
            "y": 0.35,
            "confidence": 0.95
        }

        await websocket.send(
            json.dumps(gesture_message)
        )

        gesture_response = json.loads(
            await websocket.recv()
        )

        print("\n--- RESPUESTA DEL SERVIDOR ---")
        print(gesture_response)
        # No existe una sesión activa, por lo que
        # el servidor debe rechazar este gesto.
        assert gesture_response["type"] == "error"
        assert gesture_response["code"] == "session_not_active"

        print("\nRECHAZO CORRECTO:")
        print("El servidor impidió ejecutar un gesto sin sesión activa.")

        print("\nPRUEBA COMPLETADA:")
        print("Conexión y autenticación correctas.")



if __name__ == "__main__":
    asyncio.run(test_websocket())
