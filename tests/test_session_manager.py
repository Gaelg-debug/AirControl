import asyncio

from app.services.session_manager import SessionManager
from app.schemas import ControlMode


async def test_session_manager():

    manager = SessionManager()

    # 1. Consultar el estado inicial
    initial_status = await manager.get_status()

    print("\n--- ESTADO INICIAL ---")
    print(initial_status.model_dump())

    assert initial_status.active is False

    # 2. Iniciar una sesión
    started = await manager.start(ControlMode.DESKTOP)

    print("\n--- INICIAR SESION ---")
    print(started.model_dump())

    assert started.status == "started"
    assert started.mode == ControlMode.DESKTOP

    # 3. Consultar el estado activo
    active_status = await manager.get_status()

    print("\n--- SESION ACTIVA ---")
    print(active_status.model_dump())

    assert active_status.active is True
    assert active_status.session_id == started.session_id

    # 4. Detener la sesión
    stopped = await manager.stop()

    print("\n--- DETENER SESION ---")
    print(stopped.model_dump())

    assert stopped.status == "stopped"

    # 5. Comprobar el estado final
    final_status = await manager.get_status()

    print("\n--- ESTADO FINAL ---")
    print(final_status.model_dump())

    assert final_status.active is False

    print("\nTODAS LAS PRUEBAS SE COMPLETARON CORRECTAMENTE.")


if __name__ == "__main__":
    asyncio.run(test_session_manager())
