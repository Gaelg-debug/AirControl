
import threading
import time


class GameController:
    """
    Controlador de teclado dedicado a Celeste.

    Mano derecha:
        Índice -> joystick virtual de ocho direcciones.

    Mano izquierda:
        Puño          -> salto (C).
        Palma abierta -> dash (X).
        Pinza         -> agarrarse (Z).

    Incluye:
        - Zona muerta con histéresis.
        - Actualización independiente de cada mano.
        - Liberación automática por pérdida de seguimiento.
        - Pulsación temporizada para el dash.
        - Liberación segura al detener el controlador.
    """

    DIRECTIONS = {
        "neutral": (),
        "up": ("up",),
        "down": ("down",),
        "left": ("left",),
        "right": ("right",),
        "up_left": ("up", "left"),
        "up_right": ("up", "right"),
        "down_left": ("down", "left"),
        "down_right": ("down", "right"),
    }

    JUMP_KEY = "c"
    DASH_KEY = "x"
    CLIMB_KEY = "z"

    def __init__(
        self,
        keyboard=None,
        dead_zone_enter=0.16,
        dead_zone_exit=0.11,
        hand_timeout=0.35,
        watchdog_interval=0.05,
        dash_hold_seconds=0.08,
        clock=None,
        start_watchdog=True,
    ):
        # ======================================
        # CONFIGURACIÓN DEL TECLADO
        # ======================================

        if keyboard is None:
            import pyautogui

            pyautogui.FAILSAFE = True
            pyautogui.PAUSE = 0.005
            keyboard = pyautogui

        # ======================================
        # VALIDACIÓN DE PARÁMETROS
        # ======================================

        if not 0 < dead_zone_exit < dead_zone_enter < 1:
            raise ValueError(
                "Los umbrales de zona muerta no son válidos."
            )

        if hand_timeout <= 0 or watchdog_interval <= 0:
            raise ValueError(
                "Los intervalos deben ser mayores que cero."
            )

        if dash_hold_seconds <= 0:
            raise ValueError(
                "La duración del dash debe ser mayor que cero."
            )

        self.keyboard = keyboard

        self.dead_zone_enter = dead_zone_enter
        self.dead_zone_exit = dead_zone_exit

        self.hand_timeout = hand_timeout
        self.watchdog_interval = watchdog_interval
        self.dash_hold_seconds = dash_hold_seconds

        self._clock = clock or time.monotonic

        # ======================================
        # SINCRONIZACIÓN
        # ======================================

        self._lock = threading.RLock()
        self._stop_event = threading.Event()

        self.enabled = True

        # Teclas mantenidas actualmente.
        self._active_keys = set()

        # ======================================
        # ESTADO DEL JOYSTICK
        # ======================================

        self.direction = "neutral"

        self._axis_x = 0
        self._axis_y = 0

        # ======================================
        # ESTADO DE LAS ACCIONES
        # ======================================

        self._jump_active = False
        self._climb_active = False

        # Evita repetir dash mientras el gesto permanece activo.
        self._dash_was_active = False

        # Estado independiente de la pulsación temporal del dash.
        self._dash_is_down = False
        self._dash_timer = None

        # ======================================
        # SEGUIMIENTO DE CADA MANO
        # ======================================

        self._last_update_at = {
            "left": None,
            "right": None,
        }

        # ======================================
        # WATCHDOG
        # ======================================

        self._watchdog_thread = None

        if start_watchdog:
            self._watchdog_thread = threading.Thread(
                target=self._watchdog_loop,
                name="AirControlGameWatchdog",
                daemon=True,
            )

            self._watchdog_thread.start()

        print("GameController inicializado para Celeste.")
        print(
            f"Zona muerta: entrada={dead_zone_enter}, "
            f"salida={dead_zone_exit}"
        )
        print(
            f"Duración del dash: "
            f"{dash_hold_seconds * 1000:.0f} ms"
        )

    # ==========================================
    # JOYSTICK VIRTUAL
    # ==========================================

    def _update_axis(self, delta, current_state):
        """
        Aplica histéresis para reducir cambios involuntarios.

        current_state:
            -1 = dirección negativa
             0 = neutral
             1 = dirección positiva
        """

        magnitude = abs(delta)

        if current_state == 0:
            if magnitude >= self.dead_zone_enter:
                return 1 if delta > 0 else -1

            return 0

        # Mantener la dirección actual mientras supere
        # el umbral de salida.
        if delta * current_state > 0:
            if magnitude >= self.dead_zone_exit:
                return current_state

        # Cambiar directamente a la dirección contraria.
        if magnitude >= self.dead_zone_enter:
            return 1 if delta > 0 else -1

        return 0

    def _direction_from_coordinates(self, x, y):
        """
        Convierte coordenadas normalizadas en ocho direcciones.

        El centro inicial del servidor es (0.5, 0.5).
        El cliente puede calibrar su posición neutral antes
        de enviar las coordenadas.
        """

        if x is None or y is None:
            raise ValueError(
                "El joystick requiere coordenadas x e y."
            )

        if not (
            0.0 <= x <= 1.0
            and 0.0 <= y <= 1.0
        ):
            raise ValueError(
                "Las coordenadas deben estar entre 0 y 1."
            )

        delta_x = x - 0.5
        delta_y = y - 0.5

        self._axis_x = self._update_axis(
            delta_x,
            self._axis_x,
        )

        self._axis_y = self._update_axis(
            delta_y,
            self._axis_y,
        )

        directions = {
            (0, 0): "neutral",
            (-1, 0): "left",
            (1, 0): "right",
            (0, -1): "up",
            (0, 1): "down",
            (-1, -1): "up_left",
            (1, -1): "up_right",
            (-1, 1): "down_left",
            (1, 1): "down_right",
        }

        return directions[
            (self._axis_x, self._axis_y)
        ]

    def _set_direction(self, direction):
        if direction not in self.DIRECTIONS:
            raise ValueError(
                f"Dirección no válida: {direction}"
            )

        self.direction = direction

        axis_states = {
            "neutral": (0, 0),
            "up": (0, -1),
            "down": (0, 1),
            "left": (-1, 0),
            "right": (1, 0),
            "up_left": (-1, -1),
            "up_right": (1, -1),
            "down_left": (-1, 1),
            "down_right": (1, 1),
        }

        self._axis_x, self._axis_y = axis_states[
            direction
        ]

    # ==========================================
    # SINCRONIZACIÓN DEL TECLADO
    # ==========================================

    def _press_key(self, key):
        if key in self._active_keys:
            return

        try:
            self.keyboard.keyDown(key)
            self._active_keys.add(key)

        except Exception as error:
            print(
                f"No se pudo presionar la tecla {key}: {error}"
            )

    def _release_key(self, key):
        if key not in self._active_keys:
            return

        try:
            self.keyboard.keyUp(key)
            self._active_keys.discard(key)

        except Exception as error:
            print(
                f"No se pudo liberar la tecla {key}: {error}"
            )

    def _sync_keys(self):
        """
        Sincroniza el estado deseado con las teclas activas.
        """

        desired_keys = set(
            self.DIRECTIONS[self.direction]
        )

        if self._jump_active:
            desired_keys.add(self.JUMP_KEY)

        if self._climb_active:
            desired_keys.add(self.CLIMB_KEY)

        # Liberar primero las teclas que ya no corresponden.
        for key in self._active_keys - desired_keys:
            self._release_key(key)

        # Presionar las teclas nuevas.
        for key in desired_keys - self._active_keys:
            self._press_key(key)

    # ==========================================
    # DASH TEMPORIZADO
    # ==========================================

    def _trigger_dash(self):
        """
        Presiona X durante dash_hold_seconds.

        El temporizador libera la tecla automáticamente.
        """

        if self._dash_is_down:
            return

        try:
            self.keyboard.keyDown(self.DASH_KEY)
            self._dash_is_down = True

            self._dash_timer = threading.Timer(
                self.dash_hold_seconds,
                self._finish_dash,
            )

            self._dash_timer.daemon = True
            self._dash_timer.start()

        except Exception as error:
            print(
                f"No se pudo iniciar el dash: {error}"
            )

            # Intentar liberar X si la pulsación llegó a realizarse.
            if self._dash_is_down:
                self._release_dash_locked()

    def _release_dash_locked(self):
        """
        Cancela el temporizador y libera X.

        Debe ejecutarse mientras se mantiene self._lock.
        """

        timer = self._dash_timer
        self._dash_timer = None

        if timer is not None:
            timer.cancel()

        if not self._dash_is_down:
            return True

        try:
            self.keyboard.keyUp(self.DASH_KEY)
            self._dash_is_down = False
            return True

        except Exception as error:
            print(
                f"No se pudo liberar la tecla de dash: {error}"
            )
            return False

    def _finish_dash(self):
        """
        Callback del temporizador que libera X.
        """

        with self._lock:
            self._dash_timer = None

            if not self._dash_is_down:
                return

            try:
                self.keyboard.keyUp(self.DASH_KEY)
                self._dash_is_down = False

            except Exception as error:
                print(
                    f"No se pudo finalizar el dash: {error}"
                )

    # ==========================================
    # APLICAR ESTADO COMPLETO
    # ==========================================

    def _apply_state(
        self,
        direction,
        jump,
        dash,
        climb,
    ):
        self._set_direction(direction)

        self._jump_active = bool(jump)
        self._climb_active = bool(climb)

        # Primero actualizar movimiento, salto y agarre.
        self._sync_keys()

        # Ejecutar dash solamente al comenzar el gesto.
        if dash and not self._dash_was_active:
            self._trigger_dash()

        self._dash_was_active = bool(dash)

    # ==========================================
    # RECIBIR GESTOS DE AMBAS MANOS
    # ==========================================

    def handle_gesture(
        self,
        hand,
        gesture,
        x=None,
        y=None,
        confidence=None,
    ):
        """
        Recibe gestos provenientes del WebSocket.

        Mano derecha:
            index -> joystick virtual.

        Mano izquierda:
            fist      -> salto.
            open_hand -> dash.
            pinch     -> agarre.
            neutral   -> liberar acción.
        """

        hand = str(hand).lower()
        gesture = str(gesture).lower()

        if hand not in ("left", "right"):
            raise ValueError(
                f"Mano no válida: {hand}"
            )

        with self._lock:
            if not self.enabled:
                return

            self._last_update_at[hand] = self._clock()

            if hand == "right":

                # La mano derecha controla únicamente
                # el movimiento direccional.
                if gesture == "index":
                    direction = self._direction_from_coordinates(
                        x,
                        y,
                    )

                else:
                    direction = "neutral"
                    self._axis_x = 0
                    self._axis_y = 0

                # Conservar las acciones de la mano izquierda.
                self._apply_state(
                    direction=direction,
                    jump=self._jump_active,
                    dash=self._dash_was_active,
                    climb=self._climb_active,
                )

            else:

                # La mano izquierda controla las acciones.
                jump = gesture == "fist"
                climb = gesture == "pinch"
                dash = gesture == "open_hand"

                # Conservar la dirección de la mano derecha.
                self._apply_state(
                    direction=self.direction,
                    jump=jump,
                    dash=dash,
                    climb=climb,
                )

    # ==========================================
    # API DE CONTROL DIRECTO Y PRUEBAS
    # ==========================================

    def update(
        self,
        direction="neutral",
        jump=False,
        dash=False,
        climb=False,
    ):
        """
        Permite actualizar el controlador directamente
        sin utilizar el reconocimiento de manos.
        """

        with self._lock:
            if not self.enabled:
                return

            self._apply_state(
                direction=direction,
                jump=jump,
                dash=dash,
                climb=climb,
            )

    # ==========================================
    # WATCHDOG DE PÉRDIDA DE SEGUIMIENTO
    # ==========================================

    def check_timeouts(self, now=None):
        """
        Comprueba si alguna mano dejó de enviar mensajes.

        Permite liberar independientemente:
            - El joystick derecho.
            - Las acciones de la mano izquierda.
        """

        with self._lock:
            if not self.enabled:
                return

            now = (
                self._clock()
                if now is None
                else now
            )

            changed = False

            # ----------------------------------
            # PÉRDIDA DE LA MANO DERECHA
            # ----------------------------------

            right_last_update = self._last_update_at["right"]

            if (
                right_last_update is not None
                and now - right_last_update >= self.hand_timeout
            ):
                self._last_update_at["right"] = None

                self._set_direction("neutral")
                changed = True

                print(
                    "Joystick liberado: se perdió la mano derecha."
                )

            # ----------------------------------
            # PÉRDIDA DE LA MANO IZQUIERDA
            # ----------------------------------

            left_last_update = self._last_update_at["left"]

            if (
                left_last_update is not None
                and now - left_last_update >= self.hand_timeout
            ):
                self._last_update_at["left"] = None

                self._jump_active = False
                self._climb_active = False
                self._dash_was_active = False

                changed = True

                print(
                    "Acciones liberadas: se perdió la mano izquierda."
                )

            if changed:
                self._sync_keys()

    def _watchdog_loop(self):
        while not self._stop_event.wait(
            self.watchdog_interval
        ):
            self.check_timeouts()

    # ==========================================
    # LIBERAR TODAS LAS TECLAS
    # ==========================================

    def release_all(self):
        """
        Libera las teclas de movimiento, salto, agarre y dash.

        Devuelve True si todas las liberaciones se completaron.
        """

        with self._lock:
            self._set_direction("neutral")

            self._jump_active = False
            self._climb_active = False
            self._dash_was_active = False

            self._last_update_at = {
                "left": None,
                "right": None,
            }

            # Cancelar temporizador y liberar X.
            dash_released = self._release_dash_locked()

            # Liberar todas las demás teclas activas.
            for key in list(self._active_keys):
                self._release_key(key)

            return (
                not self._active_keys
                and not self._dash_is_down
                and dash_released
            )

    # ==========================================
    # DETENER Y REANUDAR
    # ==========================================

    def stop(self):
        """
        Deshabilita el controlador y libera todas las teclas.
        """

        with self._lock:
            self.enabled = False
            released = self.release_all()

        print("GameController detenido.")

        return released

    def resume(self):
        """
        Reactiva el controlador después de una detención.
        """

        with self._lock:
            self.release_all()
            self.enabled = True

        print("GameController reanudado.")

    def close(self):
        """
        Detiene el controlador y termina el watchdog.
        """

        self.stop()
        self._stop_event.set()

        if (
            self._watchdog_thread is not None
            and self._watchdog_thread is not threading.current_thread()
        ):
            self._watchdog_thread.join(
                timeout=self.watchdog_interval * 2 + 0.1
            )
