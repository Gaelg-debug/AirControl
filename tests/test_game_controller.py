from app.controllers.game_controller import GameController
import time

class FakeKeyboard:
    """Simula las pulsaciones sin controlar el teclado real."""

    def __init__(self):
        self.events = []

    def keyDown(self, key):
        self.events.append(("down", key))

    def keyUp(self, key):
        self.events.append(("up", key))

    def press(self, key):
        self.events.append(("press", key))


class FakeClock:
    def __init__(self):
        self.now = 100.0

    def __call__(self):
        return self.now

    def advance(self, seconds):
        self.now += seconds


def create_controller(keyboard=None, clock=None, **kwargs):
    return GameController(
        keyboard=keyboard or FakeKeyboard(),
        clock=clock,
        start_watchdog=False,
        **kwargs,
    )


def test_joystick_detects_eight_directions():
    keyboard = FakeKeyboard()
    controller = create_controller(keyboard)

    cases = [
        (0.5, 0.5, "neutral"),
        (0.1, 0.5, "left"),
        (0.9, 0.5, "right"),
        (0.5, 0.1, "up"),
        (0.5, 0.9, "down"),
        (0.1, 0.1, "up_left"),
        (0.9, 0.1, "up_right"),
        (0.1, 0.9, "down_left"),
        (0.9, 0.9, "down_right"),
    ]

    for x, y, expected in cases:
        controller.handle_gesture("right", "index", x, y)
        assert controller.direction == expected


def test_dead_zone_uses_hysteresis():
    controller = create_controller()

    # Entra a la derecha: desplazamiento de 0.20.
    controller.handle_gesture("right", "index", 0.70, 0.50)
    assert controller.direction == "right"

    # Se mantiene: desplazamiento de 0.12.
    controller.handle_gesture("right", "index", 0.62, 0.50)
    assert controller.direction == "right"

    # Sale de la dirección: desplazamiento de 0.10.
    controller.handle_gesture("right", "index", 0.60, 0.50)
    assert controller.direction == "neutral"


def test_left_hand_actions_do_not_cancel_right_movement():
    keyboard = FakeKeyboard()
    controller = create_controller(keyboard)

    controller.handle_gesture("right", "index", 0.9, 0.1)
    controller.handle_gesture("left", "fist")

    assert controller.direction == "up_right"
    assert {"up", "right", "c"} <= controller._active_keys

    controller.handle_gesture("left", "pinch")

    assert "c" not in controller._active_keys
    assert "z" in controller._active_keys
    assert {"up", "right"} <= controller._active_keys


def test_dash_triggers_once_until_gesture_is_released():
    keyboard = FakeKeyboard()

    controller = create_controller(
        keyboard,
        dash_hold_seconds=0.03,
    )

    controller.handle_gesture("right", "index", 0.9, 0.1)

    controller.handle_gesture("left", "open_hand")
    controller.handle_gesture("left", "open_hand")
    controller.handle_gesture("left", "open_hand")

    assert keyboard.events.count(("down", "x")) == 1

    time.sleep(0.05)

    controller.handle_gesture("left", "index")
    controller.handle_gesture("left", "open_hand")

    assert keyboard.events.count(("down", "x")) == 2

    time.sleep(0.05)

    assert keyboard.events.count(("up", "x")) == 2

    assert {"up", "right"} <= controller._active_keys


def test_right_hand_timeout_does_not_release_left_action():
    keyboard = FakeKeyboard()
    clock = FakeClock()
    controller = create_controller(keyboard, clock)

    controller.handle_gesture("right", "index", 0.9, 0.5)

    clock.advance(0.20)
    controller.handle_gesture("left", "fist")

    clock.advance(0.20)
    controller.check_timeouts()

    # La mano derecha expiró: movimiento liberado.
    assert controller.direction == "neutral"
    assert "right" not in controller._active_keys

    # La izquierda sigue activa: salto conservado.
    assert "c" in controller._active_keys


def test_left_hand_timeout_releases_held_action():
    keyboard = FakeKeyboard()
    clock = FakeClock()
    controller = create_controller(keyboard, clock)

    controller.handle_gesture("left", "fist")
    assert "c" in controller._active_keys

    clock.advance(0.36)
    controller.check_timeouts()

    assert "c" not in controller._active_keys


def test_stop_releases_all_keys_and_disables_controller():
    keyboard = FakeKeyboard()
    controller = create_controller(keyboard)

    controller.handle_gesture("right", "index", 0.1, 0.9)
    controller.handle_gesture("left", "pinch")

    result = controller.stop()

    assert result is True
    assert controller.enabled is False
    assert controller._active_keys == set()

    previous_events = len(keyboard.events)

    controller.handle_gesture("right", "index", 0.9, 0.1)
    controller.handle_gesture("left", "fist")

    assert len(keyboard.events) == previous_events


def test_resume_allows_control_again():
    keyboard = FakeKeyboard()
    controller = create_controller(keyboard)

    controller.stop()
    controller.resume()

    assert controller.enabled is True

    controller.handle_gesture("right", "index", 0.9, 0.5)

    assert "right" in controller._active_keys


def test_release_all_clears_movement_and_actions():
    keyboard = FakeKeyboard()
    controller = create_controller(keyboard)

    controller.handle_gesture("right", "index", 0.9, 0.1)
    controller.handle_gesture("left", "fist")

    assert controller.release_all() is True

    assert controller.direction == "neutral"
    assert controller._active_keys == set()


def test_invalid_coordinates_are_rejected():
    controller = create_controller()

    try:
        controller.handle_gesture("right", "index", 1.5, 0.5)
    except ValueError:
        pass
    else:
        raise AssertionError("Se esperaban coordenadas inválidas.")


def test_release_all_cancels_pending_dash():
    keyboard = FakeKeyboard()

    controller = create_controller(
        keyboard,
        dash_hold_seconds=1.0,
    )

    controller.handle_gesture("left", "open_hand")

    assert ("down", "x") in keyboard.events

    assert controller.release_all() is True

    assert ("up", "x") in keyboard.events
    assert controller._dash_is_down is False
