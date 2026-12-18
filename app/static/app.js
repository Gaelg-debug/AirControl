// ==========================================
// ELEMENTOS DE LA INTERFAZ
// ==========================================

const camera = document.getElementById("camera");
const canvas = document.getElementById("output");
const ctx = canvas ? canvas.getContext("2d") : null;

const tokenInput = document.getElementById("apiToken");
const connectButton = document.getElementById("connectWebSocket");
const disconnectButton = document.getElementById("disconnectWebSocket");
const connectionStatus = document.getElementById("connectionStatus");
const startSessionButton = document.getElementById("startSession");
const stopSessionButton = document.getElementById("stopSession");
const sessionStatus = document.getElementById("sessionStatus");
const controlModeSelect = document.getElementById("controlMode");
const cursorSensitivityInput = document.getElementById("cursorSensitivity");
const cursorResponseInput = document.getElementById("cursorResponse");
const scrollSensitivityInput = document.getElementById("scrollSensitivity");
const cursorSensitivityValue = document.getElementById("cursorSensitivityValue");
const cursorResponseValue = document.getElementById("cursorResponseValue");
const scrollSensitivityValue = document.getElementById("scrollSensitivityValue");
const resetControlSettingsButton = document.getElementById("resetControlSettings");
const settingsStatus = document.getElementById("settingsStatus");

const startButton = document.getElementById("startCamera");
const stopButton = document.getElementById("stopCamera");
const statusText = document.getElementById("statusText");
const statusIndicator = document.getElementById("statusIndicator");
const cameraPlaceholder = document.getElementById("cameraPlaceholder");

// Verificar que el HTML contiene los elementos esenciales.
if (
    !camera || !canvas || !ctx || !tokenInput || !connectButton ||
    !disconnectButton || !connectionStatus || !startSessionButton ||
    !stopSessionButton || !sessionStatus || !controlModeSelect ||
    !cursorSensitivityInput || !cursorResponseInput || !scrollSensitivityInput ||
    !cursorSensitivityValue || !cursorResponseValue || !scrollSensitivityValue ||
    !resetControlSettingsButton || !settingsStatus || !startButton || !stopButton || !statusText || !statusIndicator ||
    !cameraPlaceholder
) {
    throw new Error(
        "AirControl: falta uno o más elementos HTML requeridos. Revisa los IDs de index.html."
    );
}

// ==========================================
// ESTADO DE LA APLICACIÓN
// ==========================================

let websocket = null;
let isAuthenticated = false;
let controlSessionActive = false;
let pingInterval = null;

let cameraStream = null;
// MediaPipe se ejecuta en un Web Worker independiente.
let handWorker = null;
let workerReady = false;
let workerBusy = false;
let workerInitPromise = null;
let workerInitResolve = null;
let workerInitReject = null;
let workerInitTimeout = null;
let frameSequence = 0;
let lastFrameTimestamp = 0;

let animationId = null;
let lastVideoTime = -1;

const GESTURE_SEND_INTERVAL = 33; // milisegundos, por mano

// ==========================================
// CALIBRACIÓN DEL JOYSTICK PARA CELESTE
// ==========================================

const gameJoystickCalibration = {
    centerX: null,
    centerY: null,
    samples: [],
    requiredSamples: 15,
    calibrated: false,

    // Menor valor = mayor sensibilidad.
    rangeX: 0.18,
    rangeY: 0.18
};

function resetGameJoystickCalibration() {
    gameJoystickCalibration.centerX = null;
    gameJoystickCalibration.centerY = null;
    gameJoystickCalibration.samples = [];
    gameJoystickCalibration.calibrated = false;
}

// Obtener un punto estable a partir de la palma.
// Se evita usar la punta del índice.
function getPalmCenter(landmarks) {
    const points = [0, 5, 9, 13, 17];

    const center = points.reduce(
        (result, index) => {
            result.x += landmarks[index].x;
            result.y += landmarks[index].y;
            return result;
        },
        { x: 0, y: 0 }
    );

    return {
        x: center.x / points.length,
        y: center.y / points.length
    };
}

// Registrar muestras de la postura neutral.
function calibrateGameJoystick(point) {
    if (gameJoystickCalibration.calibrated) {
        return true;
    }

    gameJoystickCalibration.samples.push(point);

    if (
        gameJoystickCalibration.samples.length <
        gameJoystickCalibration.requiredSamples
    ) {
        return false;
    }

    const samples = gameJoystickCalibration.samples;

    gameJoystickCalibration.centerX =
        samples.reduce((sum, p) => sum + p.x, 0) / samples.length;

    gameJoystickCalibration.centerY =
        samples.reduce((sum, p) => sum + p.y, 0) / samples.length;

    gameJoystickCalibration.calibrated = true;

    console.info(
        "Joystick Celeste calibrado:",
        gameJoystickCalibration.centerX,
        gameJoystickCalibration.centerY
    );

    return true;
}

const DEFAULT_CONTROL_SETTINGS = Object.freeze({
    cursorSensitivity: 1.0,
    cursorResponse: 0.45,
    scrollSensitivity: 1.0
});
const CONTROL_SETTINGS_STORAGE_KEY = "aircontrol-control-settings-v1";

// Cada mano mantiene su propio estado para que sus gestos no se mezclen.
function createHandState() {
    return {
        stableGesture: "Gesto no identificado",
        pendingGesture: null,
        pendingGestureFrames: 0,
        lastGestureSentAt: 0,
        smoothedX: null,
        smoothedY: null,
        visible: false,
        missingFrames: 0
    };
}

const handStates = {
    left: createHandState(),
    right: createHandState()
};

function clamp(value, minimum, maximum) {
    return Math.max(minimum, Math.min(maximum, value));
}

function loadControlSettings() {
    try {
        const saved = JSON.parse(localStorage.getItem(CONTROL_SETTINGS_STORAGE_KEY) || "{}");
        return {
            cursorSensitivity: clamp(
                Number(saved.cursorSensitivity) || DEFAULT_CONTROL_SETTINGS.cursorSensitivity,
                0.6, 1.8
            ),
            cursorResponse: clamp(
                Number(saved.cursorResponse) || DEFAULT_CONTROL_SETTINGS.cursorResponse,
                0.15, 0.75
            ),
            scrollSensitivity: clamp(
                Number(saved.scrollSensitivity) || DEFAULT_CONTROL_SETTINGS.scrollSensitivity,
                0.5, 2.0
            )
        };
    } catch (error) {
        console.warn("No se pudieron cargar los ajustes guardados; se usarán los valores predeterminados.", error);
        return { ...DEFAULT_CONTROL_SETTINGS };
    }
}

let controlSettings = loadControlSettings();

function saveControlSettings() {
    try {
        localStorage.setItem(CONTROL_SETTINGS_STORAGE_KEY, JSON.stringify(controlSettings));
        settingsStatus.textContent = "Ajustes guardados en este navegador.";
    } catch (error) {
        settingsStatus.textContent = "Ajustes aplicados, pero el navegador no permitió guardarlos.";
        console.warn("No se pudieron guardar los ajustes de AirControl:", error);
    }
}

function refreshControlSettingsInterface() {
    cursorSensitivityInput.value = controlSettings.cursorSensitivity.toFixed(1);
    cursorResponseInput.value = controlSettings.cursorResponse.toFixed(2);
    scrollSensitivityInput.value = controlSettings.scrollSensitivity.toFixed(1);

    cursorSensitivityValue.textContent = `${controlSettings.cursorSensitivity.toFixed(1)}×`;
    cursorResponseValue.textContent = controlSettings.cursorResponse.toFixed(2);
    scrollSensitivityValue.textContent = `${controlSettings.scrollSensitivity.toFixed(1)}×`;
}

function bindControlSettings() {
    refreshControlSettingsInterface();

    cursorSensitivityInput.addEventListener("input", () => {
        controlSettings.cursorSensitivity = clamp(Number(cursorSensitivityInput.value), 0.6, 1.8);
        refreshControlSettingsInterface();
        saveControlSettings();
    });

    cursorResponseInput.addEventListener("input", () => {
        controlSettings.cursorResponse = clamp(Number(cursorResponseInput.value), 0.15, 0.75);
        refreshControlSettingsInterface();
        saveControlSettings();
    });

    scrollSensitivityInput.addEventListener("input", () => {
        controlSettings.scrollSensitivity = clamp(Number(scrollSensitivityInput.value), 0.5, 2.0);
        refreshControlSettingsInterface();
        saveControlSettings();
    });

    resetControlSettingsButton.addEventListener("click", () => {
        controlSettings = { ...DEFAULT_CONTROL_SETTINGS };
        refreshControlSettingsInterface();
        saveControlSettings();
        settingsStatus.textContent = "Ajustes restablecidos a los valores predeterminados.";
    });
}

bindControlSettings();

// Zona de la cámara que se utiliza para cubrir toda la pantalla.
const ACTIVE_ZONE = {
    xMin: 0.30,
    xMax: 0.70,
    yMin: 0.30,
    yMax: 0.70
};

// Métricas de rendimiento.
let metricsWindowStart = performance.now();
let metricsFrameCount = 0;
let metricsInferenceTotal = 0;


// ==========================================
// INDICADORES DE RENDIMIENTO Y LATENCIA
// ==========================================

const performanceStatus = document.createElement("p");
performanceStatus.style.cssText = `
    color: #38bdf8;
    font-size: 13px;
    text-align: center;
    margin-top: 8px;
`;
performanceStatus.textContent = "Rendimiento: esperando cámara...";
connectionStatus.insertAdjacentElement("afterend", performanceStatus);

const latencyStatus = document.createElement("p");
latencyStatus.style.cssText = `
    color: #22c55e;
    font-size: 13px;
    text-align: center;
    margin-top: 5px;
`;
latencyStatus.textContent = "Latencia WebSocket: esperando conexión...";
performanceStatus.insertAdjacentElement("afterend", latencyStatus);

// Información de la cámara
const cameraInfoStatus = document.createElement("p");

cameraInfoStatus.style.cssText = `
    color: #a78bfa;
    font-size: 13px;
    text-align: center;
    margin-top: 5px;
`;

cameraInfoStatus.textContent =
    "Cámara: esperando inicialización...";

latencyStatus.insertAdjacentElement(
    "afterend",
    cameraInfoStatus
);

// ==========================================
// CONEXIONES ENTRE LOS 21 PUNTOS DE LA MANO
// ==========================================

const connections = [
    [0, 1], [1, 2], [2, 3], [3, 4],
    [0, 5], [5, 6], [6, 7], [7, 8],
    [5, 9], [9, 10], [10, 11], [11, 12],
    [9, 13], [13, 14], [14, 15], [15, 16],
    [13, 17], [17, 18], [18, 19], [19, 20],
    [0, 17]
];

// ==========================================
// FUNCIONES GENERALES
// ==========================================

function updateStatus(message, color) {
    statusText.textContent = message;
    statusIndicator.style.background = color;
}

function mapToActiveZone(value, min, max) {
    return Math.max(0, Math.min(1, (value - min) / (max - min)));
}


// ==========================================
// MEDIAPIPE EN WEB WORKER
// ==========================================

function clearWorkerInitTimeout() {
    if (workerInitTimeout !== null) {
        clearTimeout(workerInitTimeout);
        workerInitTimeout = null;
    }
}

function rejectWorkerInitialization(error) {
    clearWorkerInitTimeout();

    const reject = workerInitReject;
    workerInitResolve = null;
    workerInitReject = null;
    workerInitPromise = null;
    workerReady = false;
    workerBusy = false;

    if (handWorker) {
        handWorker.terminate();
        handWorker = null;
    }

    if (reject) {
        reject(error);
    }
}

function handleHandWorkerMessage(event) {
    const message = event.data || {};

    if (message.type === "ready") {
        workerReady = true;
        clearWorkerInitTimeout();

        const resolve = workerInitResolve;
        workerInitResolve = null;
        workerInitReject = null;
        workerInitPromise = null;

        console.info("MediaPipe Worker listo:", message);
        resolve?.();
        return;
    }

    if (message.type === "result") {
        workerBusy = false;

        // Ignorar resultados tardíos si la cámara ya se detuvo.
        if (!cameraStream) {
            return;
        }

        processWorkerResult(message);
        return;
    }

    if (message.type === "frame-error") {
        workerBusy = false;
        console.error("Error de inferencia en Worker:", message.message);
        updateStatus("Error procesando una imagen: " + message.message, "#ef4444");
        return;
    }

    if (message.type === "error") {
        const error = new Error(message.message || "Error desconocido en MediaPipe Worker.");
        console.error("Error de MediaPipe Worker:", message);

        if (!workerReady) {
            rejectWorkerInitialization(error);
        } else {
            workerBusy = false;
            updateStatus("Error de MediaPipe: " + error.message, "#ef4444");
        }
    }
}

function initializeHandWorker() {
    if (workerReady && handWorker) {
        return Promise.resolve();
    }

    if (workerInitPromise) {
        return workerInitPromise;
    }

    if (typeof Worker === "undefined") {
        return Promise.reject(new Error("Este navegador no admite Web Workers."));
    }

    handWorker = new Worker("/static/hand_worker.js?v=3");
    handWorker.onmessage = handleHandWorkerMessage;

    handWorker.onerror = (event) => {
        const detail = event.message || "No se pudo cargar o ejecutar hand_worker.js.";
        console.error("Fallo del Web Worker:", event);

        if (!workerReady) {
            rejectWorkerInitialization(new Error(detail));
        } else {
            workerReady = false;
            workerBusy = false;
            updateStatus("El proceso de reconocimiento se detuvo.", "#ef4444");
        }
    };

    workerInitPromise = new Promise((resolve, reject) => {
        workerInitResolve = resolve;
        workerInitReject = reject;

        // Evitar que una descarga del modelo bloqueada deje la interfaz esperando indefinidamente.
        workerInitTimeout = setTimeout(() => {
            rejectWorkerInitialization(
                new Error("MediaPipe tardó demasiado en inicializarse. Revisa Internet y vuelve a intentar.")
            );
        }, 60000);
    });

    try {
        handWorker.postMessage({
            type: "init",
            numHands: 2,
            delegate: "CPU"
        });
    } catch (error) {
        rejectWorkerInitialization(error);
    }

    return workerInitPromise;
}

// ==========================================
// GESTIÓN DE LA SESIÓN DE CONTROL REST
// ==========================================

function updateSessionInterface(active, message) {
    controlSessionActive = Boolean(active);
    sessionStatus.textContent = message;
    startSessionButton.disabled = !isAuthenticated || controlSessionActive;
    stopSessionButton.disabled = !isAuthenticated || !controlSessionActive;
    controlModeSelect.disabled = controlSessionActive;
}

async function refreshSessionStatus() {
    const token = tokenInput.value.trim();
    if (!token || !isAuthenticated) {
        updateSessionInterface(false, "Conecta con Windows para consultar la sesión.");
        return;
    }

    try {
        const response = await fetch("/api/v1/session/status", {
            method: "GET",
            headers: { Authorization: `Bearer ${token}` }
        });

        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }

        const data = await response.json();
        updateSessionInterface(
            data.active,
            data.active
                ? "Sesión de control activa. Ya puedes utilizar los gestos."
                : "No hay una sesión activa. Inicia el control cuando estés listo."
        );
    } catch (error) {
        console.error("No se pudo consultar la sesión:", error);
        updateSessionInterface(false, "No se pudo consultar el estado de la sesión.");
    }
}

async function startControlSession() {
    if (!isAuthenticated) {
        sessionStatus.textContent = "Primero conecta con Windows.";
        return;
    }

    startSessionButton.disabled = true;
    sessionStatus.textContent = "Iniciando sesión de control...";

    try {
        const response = await fetch("/api/v1/session/start", {
            method: "POST",
            headers: {
                Authorization: `Bearer ${tokenInput.value.trim()}`,
                "Content-Type": "application/json"
            },
            body: JSON.stringify({ mode: controlModeSelect.value })
        });

        const data = await response.json();
        if (!response.ok) {
            throw new Error(data.detail || `HTTP ${response.status}`);
        }

        if (controlModeSelect.value === "game") {
    resetGameJoystickCalibration();

    updateSessionInterface(
        true,
        "Sesión GAME activa. Mantén la palma derecha estable para calibrar."
    );
} else {
    updateSessionInterface(
        true,
        "Sesión de escritorio activa. Ya puedes controlar el cursor."
    );
}
    } catch (error) {
        console.error("No se pudo iniciar la sesión:", error);
        sessionStatus.textContent = `No se pudo iniciar la sesión: ${error.message}`;
        await refreshSessionStatus();
    }
}

async function stopControlSession(silent = false) {
    if (!isAuthenticated || !controlSessionActive) {
        updateSessionInterface(false, "No hay una sesión activa.");
        return;
    }

    // Solicitar la liberación del botón izquierdo antes de detener la sesión.
    if (handStates.left.visible && websocket && websocket.readyState === WebSocket.OPEN) {
        handStates.left.lastGestureSentAt = 0;
        sendGesture("left", "Gesto no identificado", null, 1);
    }

    stopSessionButton.disabled = true;
    if (!silent) {
        sessionStatus.textContent = "Deteniendo sesión de control...";
    }

    try {
        const response = await fetch("/api/v1/session/stop", {
            method: "POST",
            headers: { Authorization: `Bearer ${tokenInput.value.trim()}` }
        });

        const data = await response.json();
        if (!response.ok) {
            throw new Error(data.detail || `HTTP ${response.status}`);
        }

        updateSessionInterface(false, "Sesión detenida. Los gestos ya no controlan Windows.");
    } catch (error) {
        console.error("No se pudo detener la sesión:", error);
        await refreshSessionStatus();
        if (!silent) {
            sessionStatus.textContent = `No se pudo detener la sesión: ${error.message}`;
        }
    }
}

// ==========================================
// MONITOREO DE LATENCIA WEBSOCKET
// ==========================================

function startLatencyMonitoring() {
    // Evitar que se creen varios intervalos simultáneos.
    if (pingInterval !== null) {
        clearInterval(pingInterval);
        pingInterval = null;
    }

    const sendPing = () => {
        if (
            !websocket ||
            websocket.readyState !== WebSocket.OPEN ||
            !isAuthenticated
        ) {
            return;
        }

        const timestamp = performance.now();

        try {
            websocket.send(JSON.stringify({
                type: "ping",
                timestamp: timestamp
            }));
        } catch (error) {
            console.error("No se pudo enviar el ping WebSocket:", error);
        }
    };

    // Enviar el primer ping inmediatamente y después cada segundo.
    sendPing();
    pingInterval = setInterval(sendPing, 1000);
    latencyStatus.textContent = "Latencia WebSocket: midiendo...";
}

function stopLatencyMonitoring() {
    if (pingInterval !== null) {
        clearInterval(pingInterval);
        pingInterval = null;
    }

    latencyStatus.textContent = "Latencia WebSocket: desconectado";
}

// ==========================================
// CONEXIÓN WEBSOCKET CON WINDOWS
// ==========================================

function connectWebSocket() {
    const token = tokenInput.value.trim();

    if (!token) {
        alert("Introduce el token de autenticación.");
        return;
    }

    // No abrir otra conexión si ya existe una abierta o en proceso.
    if (
        websocket &&
        (websocket.readyState === WebSocket.OPEN ||
         websocket.readyState === WebSocket.CONNECTING)
    ) {
        return;
    }

    isAuthenticated = false;
    connectionStatus.textContent = "Conectando con Windows...";
    latencyStatus.textContent = "Latencia WebSocket: esperando autenticación...";
    connectButton.disabled = true;

    const protocol = location.protocol === "https:" ? "wss:" : "ws:";
    const wsUrl = `${protocol}//${location.host}/ws/control`;
    const currentSocket = new WebSocket(wsUrl);
    websocket = currentSocket;

    currentSocket.onopen = () => {
        // El token debe ser el primer mensaje enviado al servidor.
        currentSocket.send(JSON.stringify({
            type: "auth",
            token: token
        }));

        connectionStatus.textContent = "Autenticando...";
    };

    currentSocket.onmessage = (event) => {
        try {
            const response = JSON.parse(event.data);

            if (
                response.type === "auth" &&
                response.status === "authenticated"
            ) {
                isAuthenticated = true;
                connectionStatus.textContent =
                    "Conectado y autenticado con Windows.";
                connectButton.disabled = true;
                disconnectButton.disabled = false;
                tokenInput.disabled = true;
                startLatencyMonitoring();
                startSessionButton.disabled = false;
                refreshSessionStatus();

            } else if (response.type === "pong") {
                const rtt = performance.now() - response.timestamp;

                if (Number.isFinite(rtt) && rtt >= 0) {
                    latencyStatus.textContent =
                        `Latencia WebSocket: ${rtt.toFixed(1)} ms`;
                }

            } else if (response.type === "gesture_received") {
                connectionStatus.textContent =
                    `Windows recibió ${response.gesture} (${response.hand || "right"}).`;

            } else if (response.type === "error") {
                connectionStatus.textContent =
                    "Error: " + (response.message || "Error de comunicación.");
                if (response.code === "session_not_active") {
                    updateSessionInterface(false, "La sesión ya no está activa.");
                }
                console.error("Error reportado por AirControl:", response);

            } else {
                console.debug("Mensaje WebSocket recibido:", response);
            }

        } catch (error) {
            console.error(
                "Error procesando respuesta WebSocket:",
                error,
                event.data
            );
        }
    };

    currentSocket.onerror = (event) => {
        console.error("Error en la conexión WebSocket:", event);
        connectionStatus.textContent =
            "Error en la conexión WebSocket. Revisa el servidor.";
    };

    currentSocket.onclose = (event) => {
        stopLatencyMonitoring();
        isAuthenticated = false;

        if (websocket === currentSocket) {
            websocket = null;
        }

        connectButton.disabled = false;
        disconnectButton.disabled = true;
        tokenInput.disabled = false;
        startSessionButton.disabled = true;
        stopSessionButton.disabled = true;
        sessionStatus.textContent = "WebSocket desconectado. Vuelve a conectar para consultar la sesión.";

        if (event.reason) {
            connectionStatus.textContent =
                `Conexión cerrada (${event.code}): ${event.reason}`;
        } else {
            connectionStatus.textContent = "WebSocket desconectado.";
        }

        console.warn(
            "WebSocket cerrado. Código:",
            event.code,
            "Motivo:",
            event.reason || "No especificado"
        );
    };
}

async function disconnectWebSocket() {
    if (controlSessionActive && isAuthenticated) {
        await stopControlSession(true);
    }

    if (websocket) {
        websocket.close(1000, "Desconexión solicitada por el usuario.");
    }

    stopLatencyMonitoring();
    isAuthenticated = false;
    updateSessionInterface(false, "Desconectado de Windows.");
    startSessionButton.disabled = true;
    tokenInput.value = "";
}

// ==========================================
// ENVÍO DE GESTOS AL SERVIDOR
// ==========================================

function sendGesture(hand, gesture, landmarks, confidence = 0.9) {
    if (
        !websocket ||
        websocket.readyState !== WebSocket.OPEN ||
        !isAuthenticated ||
        !controlSessionActive
    ) {
        return;
    }

    const normalizedHand = String(hand).toLowerCase();
    const state = handStates[normalizedHand];

    if (!state) return;

    const gestureMap = {
        "Índice extendido": "index",
        "Pinza": "pinch",
        "Mano abierta": "open_hand",
        "Puño": "fist",
        "Gesto no identificado": "neutral"
    };

    const backendGesture = gestureMap[gesture];

    if (!backendGesture) return;

    const isGameMode = controlModeSelect.value === "game";

    // La mano derecha se reserva para el joystick.
    if (
        normalizedHand === "right" &&
        backendGesture !== "index"
    ) {
        state.smoothedX = null;
        state.smoothedY = null;
        return;
    }

    const now = performance.now();

    if (now - state.lastGestureSentAt < GESTURE_SEND_INTERVAL) {
        return;
    }

    let outgoingX = 0.5;
    let outgoingY = 0.5;

    if (landmarks && landmarks.length > 9) {

        // Celeste utiliza el centro de la palma.
        // Escritorio conserva la punta del índice.
        const referencePoint = normalizedHand === "right"
            ? (isGameMode
                ? getPalmCenter(landmarks)
                : landmarks[8])
            : landmarks[9];

        outgoingX = referencePoint.x;
        outgoingY = referencePoint.y;

        if (
            normalizedHand === "right" &&
            backendGesture === "index"
        ) {

            if (isGameMode) {

                // Calibrar la posición neutral durante 15 muestras.
                if (!gameJoystickCalibration.calibrated) {

                    const completed = calibrateGameJoystick(
                        referencePoint
                    );

                    state.lastGestureSentAt = now;

                    if (!completed) {
                        sessionStatus.textContent =
                            `Calibrando joystick: ${
                                gameJoystickCalibration.samples.length
                            }/${gameJoystickCalibration.requiredSamples}. Mantén la mano quieta.`;
                        return;
                    }

                    sessionStatus.textContent =
                        "Joystick calibrado. Ya puedes controlar a Madeline.";

                    // Evitar un movimiento involuntario al terminar.
                    return;
                }

                // Transformar el desplazamiento respecto al centro
                // calibrado a coordenadas entre 0 y 1.
                const deltaX =
                    referencePoint.x -
                    gameJoystickCalibration.centerX;

                const deltaY =
                    referencePoint.y -
                    gameJoystickCalibration.centerY;

                outgoingX = clamp(
                    0.5 + deltaX /
                    (2 * gameJoystickCalibration.rangeX),
                    0,
                    1
                );

                outgoingY = clamp(
                    0.5 + deltaY /
                    (2 * gameJoystickCalibration.rangeY),
                    0,
                    1
                );

            } else {

                // Mantener el comportamiento anterior del escritorio.
                const mappedY = mapToActiveZone(
                    referencePoint.y,
                    ACTIVE_ZONE.yMin,
                    ACTIVE_ZONE.yMax
                );

                const targetX = clamp(
                    0.5 +
                    (mapToActiveZone(
                        referencePoint.x,
                        ACTIVE_ZONE.xMin,
                        ACTIVE_ZONE.xMax
                    ) - 0.5) *
                    controlSettings.cursorSensitivity,
                    0,
                    1
                );

                const targetY = clamp(
                    0.5 +
                    (mappedY - 0.5) *
                    controlSettings.cursorSensitivity,
                    0,
                    1
                );

                if (
                    state.smoothedX === null ||
                    state.smoothedY === null
                ) {
                    state.smoothedX = targetX;
                    state.smoothedY = targetY;
                } else {
                    state.smoothedX +=
                        controlSettings.cursorResponse *
                        (targetX - state.smoothedX);

                    state.smoothedY +=
                        controlSettings.cursorResponse *
                        (targetY - state.smoothedY);
                }

                outgoingX = state.smoothedX;
                outgoingY = state.smoothedY;
            }
        }

        // Conservar el escalado del scroll en escritorio.
        if (
            normalizedHand === "left" &&
            backendGesture === "open_hand" &&
            !isGameMode
        ) {
            outgoingY = clamp(
                0.5 +
                (referencePoint.y - 0.5) *
                controlSettings.scrollSensitivity,
                0,
                1
            );
        }
    }

    const message = {
        type: "gesture",
        mode: controlModeSelect.value,
        hand: normalizedHand,
        gesture: backendGesture,
        x: outgoingX,
        y: outgoingY,
        confidence: Math.max(
            0,
            Math.min(1, Number(confidence) || 0)
        )
    };

    try {
        websocket.send(JSON.stringify(message));
        state.lastGestureSentAt = now;
    } catch (error) {
        console.error("No se pudo enviar el gesto:", error);
    }
}

// ==========================================
// INICIALIZAR MEDIAPIPE
// ==========================================

async function initializeHandWorkerForCamera() {
    if (workerReady) {
        return;
    }

    updateStatus("Cargando reconocimiento bilateral en segundo plano...", "#f59e0b");
    await initializeHandWorker();
}

// ==========================================
// RECONOCIMIENTO DE GESTOS
// ==========================================

function distance(a, b) {
    return Math.hypot(
        a.x - b.x,
        a.y - b.y,
        a.z - b.z
    );
}


function classifyGesture(landmarks, currentGesture = "Gesto no identificado") {
    const wrist = landmarks[0];

    const tips = [8, 12, 16, 20];
    const pips = [6, 10, 14, 18];

    const extended = tips.map((tip, i) => {
        return distance(landmarks[tip], wrist) >
            distance(landmarks[pips[i]], wrist) * 1.15;
    });

    const [index, middle, ring, pinky] = extended;

    const allCurled = !index && !middle && !ring && !pinky;
    const allExtended = index && middle && ring && pinky;

    const pinchDistance = distance(
        landmarks[4],
        landmarks[8]
    );

    const palmSize = distance(
        landmarks[0],
        landmarks[9]
    );

    if (palmSize <= 0) {
        return "Gesto no identificado";
    }

    const pinchRatio = pinchDistance / palmSize;

    // 1. PRIORIDAD: puño cerrado = salto.
    if (allCurled) {
        return "Puño";
    }

    // 2. PRIORIDAD: los cuatro dedos extendidos = dash.
    if (allExtended) {
        return "Mano abierta";
    }

    // 3. Pinza: índice extendido, los otros dedos recogidos
    // y pulgar e índice suficientemente próximos.
    const pinchThreshold =
        currentGesture === "Pinza" ? 0.43 : 0.30;

    const pinchPose =
        index && !middle && !ring && !pinky;

    if (pinchPose && pinchRatio < pinchThreshold) {
        return "Pinza";
    }

    // 4. Índice extendido = movimiento del joystick derecho.
    if (pinchPose) {
        return "Índice extendido";
    }

    return "Gesto no identificado";
}



function stabilizeGesture(candidate, state) {
    if (candidate === state.stableGesture) {
        state.pendingGesture = null;
        state.pendingGestureFrames = 0;
        return state.stableGesture;
    }

    if (candidate === state.pendingGesture) {
        state.pendingGestureFrames++;
    } else {
        state.pendingGesture = candidate;
        state.pendingGestureFrames = 1;
    }

    let requiredFrames = 3;

    // Las acciones principales responden con dos fotogramas.
    if (
        candidate === "Pinza" ||
        candidate === "Puño" ||
        candidate === "Mano abierta"
    ) {
        requiredFrames = 2;
    }

    // Protección contra falsos saltos mientras se está agarrando.
    if (
        state.stableGesture === "Pinza" &&
        candidate === "Puño"
    ) {
        requiredFrames = 4;
    }

    // Neutral requiere más estabilidad para evitar liberar
    // una acción por un fallo aislado de reconocimiento.
    if (candidate === "Gesto no identificado") {
        requiredFrames = 5;
    }

    if (state.pendingGestureFrames >= requiredFrames) {
        state.stableGesture = candidate;
        state.pendingGesture = null;
        state.pendingGestureFrames = 0;
    }

    return state.stableGesture;
}


// ==========================================
// DIBUJAR MANO Y CONEXIONES
// ==========================================

function drawHand(landmarks) {
    const width = canvas.width;
    const height = canvas.height;

    ctx.lineWidth = 3;
    ctx.strokeStyle = "#38bdf8";

    connections.forEach(([start, end]) => {
        const pointA = landmarks[start];
        const pointB = landmarks[end];

        ctx.beginPath();
        ctx.moveTo(pointA.x * width, pointA.y * height);
        ctx.lineTo(pointB.x * width, pointB.y * height);
        ctx.stroke();
    });

    landmarks.forEach(point => {
        ctx.beginPath();
        ctx.arc(point.x * width, point.y * height, 5, 0, 2 * Math.PI);
        ctx.fillStyle = "#22c55e";
        ctx.fill();
    });
}

// ==========================================
// PROCESAR RESULTADOS DEL WEB WORKER
// ==========================================

function processWorkerResult(message) {
    const landmarksList = message.landmarks || [];
    const handednessResults = message.handednesses || [];

    metricsFrameCount++;
    metricsInferenceTotal += Number(message.inferenceMs) || 0;

    const metricsNow = performance.now();
    if (metricsNow - metricsWindowStart >= 1000) {
        const elapsed = metricsNow - metricsWindowStart;
        const fps = metricsFrameCount * 1000 / elapsed;
        const averageInference = metricsFrameCount > 0
            ? metricsInferenceTotal / metricsFrameCount
            : 0;

        performanceStatus.textContent =
            `Rendimiento: ${fps.toFixed(1)} FPS | ` +
            `MediaPipe: ${averageInference.toFixed(1)} ms`;

        metricsWindowStart = metricsNow;
        metricsFrameCount = 0;
        metricsInferenceTotal = 0;
    }

    if (
        canvas.width !== camera.videoWidth ||
        canvas.height !== camera.videoHeight
    ) {
        canvas.width = camera.videoWidth;
        canvas.height = camera.videoHeight;
    }

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const detectedSides = new Set();
    const handDescriptions = [];

    for (let i = 0; i < landmarksList.length; i++) {
        const landmarks = landmarksList[i];
        const category = handednessResults[i]?.[0];
        const side = String(category?.categoryName || "").toLowerCase();
        const confidence = Number(category?.score ?? 0);

        if (
            !landmarks ||
            !["left", "right"].includes(side) ||
            confidence < 0.45 ||
            detectedSides.has(side)
        ) {
            continue;
        }

        detectedSides.add(side);
        const state = handStates[side];
        state.visible = true;
        state.missingFrames = 0;

        const candidate = classifyGesture(landmarks, state.stableGesture);
        const gesture = stabilizeGesture(candidate, state);

        drawHand(landmarks);

        const wrist = landmarks[0];
        ctx.fillStyle = side === "right" ? "#38bdf8" : "#fbbf24";
        ctx.font = "bold 17px Arial";
        ctx.fillText(
            `${side === "right" ? "Derecha" : "Izquierda"}: ${gesture}`,
            wrist.x * canvas.width + 10,
            wrist.y * canvas.height - 15
        );

        handDescriptions.push(
            `${side === "right" ? "Derecha" : "Izquierda"}: ${gesture}`
        );

        // Derecha: cursor. Izquierda: clic, clic derecho y scroll.
        const isControlGesture = side === "right"
            ? gesture === "Índice extendido"
            : ["Pinza", "Puño", "Mano abierta", "Índice extendido", "Gesto no identificado"].includes(gesture);

        if (isControlGesture) {
            sendGesture(side, gesture, landmarks, confidence);
        }
    }

    // Si la mano izquierda desaparece varios fotogramas seguidos,
    // enviar neutral para liberar el clic sin esperar al watchdog del servidor.
    for (const side of ["left", "right"]) {
        const state = handStates[side];

        if (detectedSides.has(side)) {
            continue;
        }

        if (state.visible) {
            state.missingFrames++;
            if (state.missingFrames >= 4) {
                if (side === "left") {
                    sendGesture("left", "Gesto no identificado", null, 1);
                }
                state.visible = false;
                state.stableGesture = "Gesto no identificado";
                state.pendingGesture = null;
                state.pendingGestureFrames = 0;
                state.smoothedX = null;
                state.smoothedY = null;
                state.missingFrames = 0;
            }
        }
    }

    if (handDescriptions.length === 0) {
        updateStatus("Buscando manos...", "#f59e0b");
        return;
    }

    updateStatus(
        `Manos detectadas: ${detectedSides.size} | ${handDescriptions.join(" | ")}`,
        "#22c55e"
    );
}

// ==========================================
// CAPTURAR Y ENVIAR FOTOGRAMAS AL WORKER
// ==========================================

function detectHands() {
    if (!cameraStream || !workerReady || !handWorker) {
        animationId = null;
        return;
    }

    if (
        camera.readyState >= 2 &&
        camera.currentTime !== lastVideoTime &&
        !workerBusy
    ) {
        lastVideoTime = camera.currentTime;
        workerBusy = true;

        // Los timestamps enviados a VIDEO deben ser estrictamente crecientes.
        const timestamp = Math.max(performance.now(), lastFrameTimestamp + 1);
        lastFrameTimestamp = timestamp;
        const requestId = ++frameSequence;

        // Solo se envía un fotograma pendiente. Los antiguos se descartan:
        // cuando el Worker termine, se capturará el fotograma más reciente.
        createImageBitmap(camera)
            .then((bitmap) => {
                if (!cameraStream || !handWorker || !workerReady) {
                    bitmap.close();
                    workerBusy = false;
                    return;
                }

                try {
                    handWorker.postMessage(
                        {
                            type: "frame",
                            requestId,
                            timestamp,
                            bitmap
                        },
                        [bitmap]
                    );
                } catch (error) {
                    bitmap.close();
                    workerBusy = false;
                    console.error("No se pudo transferir el fotograma al Worker:", error);
                    updateStatus("No se pudo enviar la imagen al procesador.", "#ef4444");
                }
            })
            .catch((error) => {
                workerBusy = false;
                console.error("No se pudo crear ImageBitmap:", error);
                updateStatus("No se pudo preparar la imagen de la cámara.", "#ef4444");
            });
    }

    // El bucle continúa, pero nunca encola más de una inferencia a la vez.
    animationId = requestAnimationFrame(detectHands);
}

// ==========================================
// ACTIVAR CÁMARA Y RECONOCIMIENTO
// ==========================================

async function startCamera() {
    if (cameraStream) {
        return;
    }

    try {
        startButton.disabled = true;
        updateStatus("Iniciando cámara...", "#f59e0b");

        await initializeHandWorkerForCamera();

        if (typeof createImageBitmap !== "function") {
            throw new Error("Este navegador no admite createImageBitmap, necesario para transferir fotogramas al Worker.");
        }

        cameraStream = await navigator.mediaDevices.getUserMedia({
    video: {
        facingMode: "environment",
        width: { ideal: 640 },
        height: { ideal: 480 },
        frameRate: { ideal: 30, max: 30 }
    },
    audio: false
});

        camera.srcObject = cameraStream;
        await camera.play();

            // Consultar configuración real de la cámara
            const videoTrack = cameraStream.getVideoTracks()[0];
            const cameraSettings = videoTrack.getSettings();

            cameraInfoStatus.textContent =
            `Cámara: ${cameraSettings.width}x${cameraSettings.height} | ` +
            `Captura: ${cameraSettings.frameRate ?? "No disponible"} FPS`;

            console.log(
            "Resolución real de cámara:",
            camera.videoWidth,
            "x",
            camera.videoHeight
        );

        cameraPlaceholder.style.display = "none";
        stopButton.disabled = false;

        // Reiniciar las métricas para la nueva sesión de cámara.
        metricsWindowStart = performance.now();
        metricsFrameCount = 0;
        metricsInferenceTotal = 0;
        lastVideoTime = -1;
        lastFrameTimestamp = 0;

        performanceStatus.textContent = "Rendimiento: calculando...";
        updateStatus("Cámara activa. Muestra tu mano.", "#22c55e");

        if (animationId === null) {
            detectHands();
        }

    } catch (error) {
        console.error("Error al iniciar la cámara o MediaPipe:", error);

        if (cameraStream) {
            cameraStream.getTracks().forEach(track => track.stop());
            cameraStream = null;
        }

        camera.srcObject = null;
        startButton.disabled = false;
        stopButton.disabled = true;

        updateStatus("Error al iniciar el sistema", "#ef4444");
        alert(
        "Error al iniciar AirControl:\n\n" +
        "Tipo: " + (error.name || "Desconocido") + "\n" +
        "Detalle: " + (error.message || String(error))
        );
    }
}
// ==========================================
// DETENER CÁMARA Y RECONOCIMIENTO
// ==========================================
function stopCamera() {
    if (handStates.left.visible && websocket && websocket.readyState === WebSocket.OPEN && isAuthenticated) {
        handStates.left.lastGestureSentAt = 0;
        sendGesture("left", "Gesto no identificado", null, 1);
    }

    if (animationId !== null) {
        cancelAnimationFrame(animationId);
        animationId = null;
    }

    if (cameraStream) {
        cameraStream.getTracks().forEach(track => track.stop());
        cameraStream = null;
    }

    camera.srcObject = null;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    cameraPlaceholder.style.display = "flex";

    startButton.disabled = false;
    stopButton.disabled = true;

    metricsFrameCount = 0;
    metricsInferenceTotal = 0;
    performanceStatus.textContent = "Rendimiento: esperando cámara...";

    handStates.left = createHandState();
    handStates.right = createHandState();
    updateStatus("Cámara detenida", "#ef4444");
}

// ==========================================
// EVENTOS DE LOS BOTONES
// ==========================================

startButton.addEventListener("click", startCamera);
stopButton.addEventListener("click", stopCamera);
connectButton.addEventListener("click", connectWebSocket);
disconnectButton.addEventListener("click", disconnectWebSocket);
startSessionButton.addEventListener("click", startControlSession);
stopSessionButton.addEventListener("click", () => stopControlSession(false));

// Estado inicial de la interfaz.
connectButton.disabled = false;
disconnectButton.disabled = true;
startSessionButton.disabled = true;
stopSessionButton.disabled = true;
stopButton.disabled = true;
updateSessionInterface(false, "Conecta con Windows para iniciar una sesión.");
updateStatus("Sistema desconectado", "#ef4444");
