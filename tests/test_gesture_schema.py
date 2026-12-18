from pydantic import ValidationError
import pytest

from app.schemas import GestureMessage, HandSide, RecognizedGesture


def test_gesture_message_accepts_left_hand_and_neutral_gesture():
    message = GestureMessage.model_validate({
        "type": "gesture",
        "mode": "desktop",
        "hand": "left",
        "gesture": "neutral",
        "x": 0.5,
        "y": 0.5,
        "confidence": 1.0,
    })

    assert message.hand is HandSide.LEFT
    assert message.gesture is RecognizedGesture.NEUTRAL


def test_gesture_message_defaults_to_right_hand_for_older_clients():
    message = GestureMessage.model_validate({
        "type": "gesture",
        "mode": "desktop",
        "gesture": "index",
        "x": 0.25,
        "y": 0.75,
    })

    assert message.hand is HandSide.RIGHT


def test_gesture_message_rejects_unknown_hand():
    with pytest.raises(ValidationError):
        GestureMessage.model_validate({
            "type": "gesture",
            "mode": "desktop",
            "hand": "middle",
            "gesture": "index",
            "x": 0.5,
            "y": 0.5,
        })
