import importlib
import sys
import threading
import time
from types import SimpleNamespace
from unittest.mock import Mock

import pytest


@pytest.fixture
def controller(monkeypatch):
    """Build a controller without starting a real cursor thread or GUI calls."""
    fake_pyautogui = SimpleNamespace(FailSafeException=type("FailSafeException", (Exception,), {}))
    monkeypatch.setitem(sys.modules, "pyautogui", fake_pyautogui)
    sys.modules.pop("app.controllers.desktop_controller", None)

    module = importlib.import_module("app.controllers.desktop_controller")
    instance = module.DesktopController.__new__(module.DesktopController)
    instance.enabled = True
    instance._state_lock = threading.Lock()
    instance._action_lock = threading.Lock()
    instance._left_previous_gesture = None
    instance._last_left_hand_at = time.monotonic()
    instance._mouse_hold_timeout = 0.35
    instance._mouse_is_down = False
    instance._previous_scroll_y = None
    instance._set_left_button = Mock()
    instance._right_click = Mock()
    instance.move_cursor = Mock()
    instance.scroll = Mock()

    yield instance

    sys.modules.pop("app.controllers.desktop_controller", None)


def test_right_index_moves_cursor(controller):
    controller.handle_gesture("right", "index", 0.25, 0.70)

    controller.move_cursor.assert_called_once_with(0.25, 0.70)
    controller._set_left_button.assert_not_called()
    controller._right_click.assert_not_called()


def test_left_pinch_holds_left_button_without_moving_cursor(controller):
    controller.handle_gesture("left", "pinch", 0.50, 0.50)

    controller._set_left_button.assert_called_once_with(True)
    controller.move_cursor.assert_not_called()


def test_left_fist_triggers_only_one_right_click_per_gesture(controller):
    controller.handle_gesture("left", "fist", 0.50, 0.50)
    controller.handle_gesture("left", "fist", 0.50, 0.50)

    controller._right_click.assert_called_once()
    controller._set_left_button.assert_any_call(False)


def test_left_open_hand_scrolls_and_neutral_releases(controller):
    controller.handle_gesture("left", "open_hand", 0.50, 0.35)
    controller.scroll.assert_called_once_with(0.35)

    controller.handle_gesture("left", "neutral", 0.50, 0.50)
    assert controller._set_left_button.call_args_list[-1].args == (False,)
