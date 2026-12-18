import threading
import time

import pyautogui


class DesktopController:
    def __init__(self):
        # Seguridad y rendimiento de PyAutoGUI.
        pyautogui.FAILSAFE = True
        pyautogui.PAUSE = 0.005

        self.enabled = True
        self._left_previous_gesture = None
        self._previous_scroll_y = None

        # Resolución de la pantalla principal de Windows.
        self.screen_width, self.screen_height = pyautogui.size()

        # Sensibilidad del desplazamiento.
        self.scroll_sensitivity = 700

        # Bloqueos: mantener siempre el orden state_lock -> action_lock.
        self._state_lock = threading.Lock()
        self._action_lock = threading.Lock()

        # Estado del botón izquierdo y vigilancia de pérdida de seguimiento.
        self._mouse_is_down = False
        self._last_left_hand_at = time.monotonic()
        self._mouse_hold_timeout = 0.35

        # Posición actual y objetivo del cursor.
        initial_position = pyautogui.position()
        self._current_x = float(initial_position.x)
        self._current_y = float(initial_position.y)
        self._segment_start_x = self._current_x
        self._segment_start_y = self._current_y
        self._target_x = self._current_x
        self._target_y = self._current_y
        self._segment_started_at = time.monotonic()

        # Interpolación aproximada a 60 Hz, con objetivos recibidos a ~30 Hz.
        self._frame_interval = 1 / 60
        self._segment_duration = 1 / 30
        self._stop_event = threading.Event()

        self._movement_thread = threading.Thread(
            target=self._movement_loop,
            name="AirControlCursor",
            daemon=True,
        )
        self._movement_thread.start()

        print("DesktopController inicializado.")
        print(f"Resolución: {self.screen_width}x{self.screen_height}")
        print("Interpolación del cursor: objetivo de 60 Hz.")

    # --------------------------------------------------
    # RECIBIR UNA NUEVA POSICIÓN DEL CURSOR
    # --------------------------------------------------
    def move_cursor(self, x, y):
        # Las coordenadas entrantes están normalizadas entre 0 y 1.
        x = max(0.0, min(1.0, float(x)))
        y = max(0.0, min(1.0, float(y)))

        screen_x = int(x * (self.screen_width - 1))
        screen_y = int(y * (self.screen_height - 1))

        # Evitar las esquinas protegidas por FAILSAFE.
        margin_x = max(10, int(self.screen_width * 0.01))
        margin_y = max(10, int(self.screen_height * 0.01))
        screen_x = max(
            margin_x,
            min(screen_x, self.screen_width - margin_x - 1),
        )
        screen_y = max(
            margin_y,
            min(screen_y, self.screen_height - margin_y - 1),
        )

        with self._state_lock:
            if not self.enabled:
                return

            # Latest-wins: sustituir el objetivo anterior por el más reciente.
            self._segment_start_x = self._current_x
            self._segment_start_y = self._current_y
            self._target_x = float(screen_x)
            self._target_y = float(screen_y)
            self._segment_started_at = time.monotonic()

    # --------------------------------------------------
    # HILO DE INTERPOLACIÓN DEL CURSOR
    # --------------------------------------------------
    def _movement_loop(self):
        while not self._stop_event.is_set():
            frame_start = time.monotonic()

            with self._state_lock:
                now = time.monotonic()

                # Si dejamos de recibir gestos durante el tiempo límite,
                # liberar el botón para evitar que quede presionado.
                if (
                    self._mouse_is_down
                    and now - self._last_left_hand_at > self._mouse_hold_timeout
                ):
                    try:
                        with self._action_lock:
                            pyautogui.mouseUp(button="left")

                        self._mouse_is_down = False
                        self._left_previous_gesture = None
                        self._previous_scroll_y = None
                        print("Clic liberado automáticamente por pérdida de seguimiento.")
                    except pyautogui.FailSafeException:
                        self._mouse_is_down = False
                        self.enabled = False
                        self._left_previous_gesture = None
                        self._previous_scroll_y = None
                        print("Parada de seguridad activada al liberar el clic.")

                # Interpolar hacia el objetivo más reciente.
                if self.enabled:
                    elapsed = now - self._segment_started_at
                    progress = min(elapsed / self._segment_duration, 1.0)

                    next_x = self._segment_start_x + (
                        self._target_x - self._segment_start_x
                    ) * progress
                    next_y = self._segment_start_y + (
                        self._target_y - self._segment_start_y
                    ) * progress

                    try:
                        if (
                            abs(next_x - self._current_x) >= 0.5
                            or abs(next_y - self._current_y) >= 0.5
                        ):
                            with self._action_lock:
                                pyautogui.moveTo(
                                    round(next_x),
                                    round(next_y),
                                    duration=0,
                                )

                        self._current_x = next_x
                        self._current_y = next_y

                    except pyautogui.FailSafeException:
                        self.enabled = False
                        self._left_previous_gesture = None
                        self._previous_scroll_y = None
                        print("Parada de seguridad activada.")

            processing_time = time.monotonic() - frame_start
            sleep_time = max(0.0, self._frame_interval - processing_time)
            self._stop_event.wait(sleep_time)

    # --------------------------------------------------
    # PRESIONAR O LIBERAR EL BOTÓN IZQUIERDO
    # --------------------------------------------------
    def _set_left_button(self, pressed):
        with self._state_lock:
            if self._mouse_is_down == pressed:
                return

            try:
                with self._action_lock:
                    if pressed:
                        pyautogui.mouseDown(button="left")
                        print("Botón izquierdo presionado.")
                    else:
                        pyautogui.mouseUp(button="left")
                        print("Botón izquierdo liberado.")

                self._mouse_is_down = pressed

            except pyautogui.FailSafeException:
                self._mouse_is_down = False
                self.enabled = False
                self._left_previous_gesture = None
                print("Parada de seguridad activada.")

    # --------------------------------------------------
    # DESPLAZAMIENTO CON LA MANO ABIERTA
    # --------------------------------------------------
    def scroll(self, y):
        y = max(0.0, min(1.0, float(y)))

        if self._previous_scroll_y is not None:
            difference = self._previous_scroll_y - y

            if abs(difference) > 0.015:
                amount = int(difference * self.scroll_sensitivity)
                amount = max(-100, min(amount, 100))

                if amount != 0:
                    try:
                        with self._action_lock:
                            pyautogui.scroll(amount)
                    except pyautogui.FailSafeException:
                        self.stop()
                        print("Parada de seguridad activada.")

        self._previous_scroll_y = y

    # --------------------------------------------------
    # CLIC DERECHO POR TRANSICIÓN DE GESTO
    # --------------------------------------------------
    def _right_click(self):
        try:
            with self._action_lock:
                pyautogui.click(button="right")
            print("Clic derecho ejecutado.")
        except pyautogui.FailSafeException:
            self.stop()
            print("Parada de seguridad activada durante el clic derecho.")

    # --------------------------------------------------
    # INTERPRETAR LOS GESTOS RECIBIDOS POR MANO
    # --------------------------------------------------
    def handle_gesture(self, hand, gesture, x, y):
        """Procesa un gesto de una mano sin mezclar sus estados.

        Mano derecha: índice extendido mueve el cursor.
        Mano izquierda: pinza mantiene clic izquierdo, puño hace clic
        derecho y mano abierta desplaza la página.
        """
        hand = str(hand).lower()
        gesture = str(gesture).lower()

        with self._state_lock:
            if not self.enabled:
                return

        if hand == "right":
            if gesture == "index":
                self.move_cursor(x, y)
            return

        if hand != "left":
            return

        with self._state_lock:
            self._last_left_hand_at = time.monotonic()
            previous_gesture = self._left_previous_gesture
            self._left_previous_gesture = gesture

        if gesture == "pinch":
            # La mano izquierda mantiene presionado el botón. La derecha
            # puede seguir moviendo el cursor mientras se arrastra.
            self._set_left_button(True)
            self._previous_scroll_y = None

        elif gesture == "fist":
            self._set_left_button(False)
            self._previous_scroll_y = None
            if previous_gesture != "fist":
                self._right_click()

        elif gesture == "open_hand":
            self._set_left_button(False)
            self.scroll(y)

        else:
            # index y neutral son estados sin acción para la mano izquierda.
            self._set_left_button(False)
            self._previous_scroll_y = None

    # --------------------------------------------------
    # DETENER EL CONTROL
    # --------------------------------------------------
    def stop(self):
        with self._state_lock:
            self.enabled = False
            self._left_previous_gesture = None
            self._previous_scroll_y = None

        # Intentar liberar el botón incluso si se desactiva el control.
        self._set_left_button(False)
        print("Control de escritorio detenido.")

    # --------------------------------------------------
    # REANUDAR EL CONTROL
    # --------------------------------------------------
    def resume(self):
        position = pyautogui.position()

        with self._state_lock:
            self.enabled = True
            self._current_x = float(position.x)
            self._current_y = float(position.y)
            self._segment_start_x = self._current_x
            self._segment_start_y = self._current_y
            self._target_x = self._current_x
            self._target_y = self._current_y
            self._segment_started_at = time.monotonic()
            self._last_left_hand_at = time.monotonic()
            self._left_previous_gesture = None
            self._previous_scroll_y = None

        print("Control de escritorio reanudado.")
