
from app.controllers.desktop_controller import DesktopController
from app.controllers.game_controller import GameController


# Instancias compartidas por los endpoints y el WebSocket.
desktop_controller = DesktopController()
game_controller = GameController()
