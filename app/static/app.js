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

const startButton = document.getElementById("startCamera");
const stopButton = document.getElementById("stopCamera");
const statusText = document.getElementById("statusText");
const statusIndicator = document.getElementById("statusIndicator");
const cameraPlaceholder = document.getElementById("cameraPlaceholder");

// Verificar que el HTML contiene los elementos esenciales.
if (
    !camera || !canvas || !ctx || !tokenInput || !connectButton ||
    !disconnectButton || !connectionStatus || !startButton ||
    !stopButton || !statusText || !statusIndicator || !cameraPlaceholder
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

let lastGestureSentAt = 0;
const GESTURE_SEND_INTERVAL = 33; // milisegundos

// Suavizado del movimiento del cursor.
let smoothedX = null;
let smoothedY = null;
const SMOOTHING_FACTOR = 0.45;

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
// ESTABILIZACIÓN DE GESTOS
// ==========================================

let stableGesture = "Gesto no identificado";
let pendingGesture = null;
let pendingGestureFrames = 0;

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

    handWorker = new Worker("/static/hand_worker.js?v=2");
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

            } else if (response.type === "pong") {
                const rtt = performance.now() - response.timestamp;

                if (Number.isFinite(rtt) && rtt >= 0) {
                    latencyStatus.textContent =
                        `Latencia WebSocket: ${rtt.toFixed(1)} ms`;
                }

            } else if (response.type === "gesture_received") {
                connectionStatus.textContent =
                    "Windows recibió el gesto: " + response.gesture;

            } else if (response.type === "error") {
                connectionStatus.textContent =
                    "Error: " + (response.message || "Error de comunicación.");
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

function disconnectWebSocket() {
    if (websocket) {
        websocket.close(1000, "Desconexión solicitada por el usuario.");
    }

    stopLatencyMonitoring();
    isAuthenticated = false;
    tokenInput.value = "";
}

// ==========================================
// ENVÍO DE GESTOS AL SERVIDOR
// ==========================================

function sendGesture(gesture, landmarks) {
    if (
        !websocket ||
        websocket.readyState !== WebSocket.OPEN ||
        !isAuthenticated
    ) {
        return;
    }

    const now = performance.now();

    // Limitar la frecuencia de envío de gestos.
    if (now - lastGestureSentAt < GESTURE_SEND_INTERVAL) {
        return;
    }

    const gestureMap = {
        "Índice extendido": "index",
        "Pinza": "pinch",
        "Mano abierta": "open_hand",
        "Puño": "fist"
    };

    const backendGesture = gestureMap[gesture];

    // No enviar gestos que no estén reconocidos.
    if (!backendGesture) {
        return;
    }

    const indexTip = landmarks[8];
    let outgoingX = indexTip.x;
    let outgoingY = indexTip.y;

    if (
    backendGesture === "index" ||
    backendGesture === "pinch"
    ) {
        // Adaptar las coordenadas a la zona activa de la cámara.
        const targetX = mapToActiveZone(
            indexTip.x,
            ACTIVE_ZONE.xMin,
            ACTIVE_ZONE.xMax
        );

        const targetY = mapToActiveZone(
            indexTip.y,
            ACTIVE_ZONE.yMin,
            ACTIVE_ZONE.yMax
        );

        // Suavizar el movimiento del cursor.
        if (smoothedX === null || smoothedY === null) {
            smoothedX = targetX;
            smoothedY = targetY;
        } else {
            smoothedX += SMOOTHING_FACTOR * (targetX - smoothedX);
            smoothedY += SMOOTHING_FACTOR * (targetY - smoothedY);
        }

        outgoingX = smoothedX;
        outgoingY = smoothedY;
    } else {
        smoothedX = null;
        smoothedY = null;
    }

    const message = {
        type: "gesture",
        mode: "desktop",
        gesture: backendGesture,
        x: outgoingX,
        y: outgoingY,
        confidence: 0.9
    };

    try {
        websocket.send(JSON.stringify(message));
        lastGestureSentAt = now;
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

function classifyGesture(landmarks, currentGesture = stableGesture) {

    const wrist = landmarks[0];

    const tips = [8, 12, 16, 20];
    const pips = [6, 10, 14, 18];

    const extended = tips.map((tip, i) => {
        return distance(landmarks[tip], wrist) >
            distance(landmarks[pips[i]], wrist) * 1.15;
    });

    const [index, middle, ring, pinky] = extended;

    const allCurled = !index && !middle && !ring && !pinky;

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

    // Histéresis: mantener la pinza aunque exista
    // una pequeña variación durante el movimiento.
    const pinchThreshold =
        currentGesture === "Pinza" ? 0.43 : 0.30;

    if (pinchRatio < pinchThreshold && !allCurled) {
        return "Pinza";
    }

    if (allCurled) {
        return "Puño";
    }

    if (index && middle && ring && pinky) {
        return "Mano abierta";
    }

    if (index && !middle && !ring && !pinky) {
        return "Índice extendido";
    }

    return "Gesto no identificado";
}

function stabilizeGesture(candidate) {

    if (candidate === stableGesture) {
        pendingGesture = null;
        pendingGestureFrames = 0;

        return stableGesture;
    }

    if (candidate === pendingGesture) {
        pendingGestureFrames++;
    } else {
        pendingGesture = candidate;
        pendingGestureFrames = 1;
    }

    let requiredFrames = 3;

    // La pinza necesita una transición más rápida.
    if (
        candidate === "Pinza" ||
        stableGesture === "Pinza"
    ) {
        requiredFrames = 2;
    }

    // Un gesto no identificado debe persistir más
    // para evitar liberar el clic por una detección aislada.
    if (candidate === "Gesto no identificado") {
        requiredFrames = 5;
    }

    if (pendingGestureFrames >= requiredFrames) {
        stableGesture = candidate;

        pendingGesture = null;
        pendingGestureFrames = 0;
    }

    return stableGesture;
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

    // Las métricas cuentan inferencias terminadas, no fotogramas capturados.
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

    // Mantener el canvas del mismo tamaño que el video de la cámara.
    if (
        canvas.width !== camera.videoWidth ||
        canvas.height !== camera.videoHeight
    ) {
        canvas.width = camera.videoWidth;
        canvas.height = camera.videoHeight;
    }

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    if (landmarksList.length === 0) {
        updateStatus("Buscando manos...", "#f59e0b");
        return;
    }

    const detectedSides = [];

    for (let i = 0; i < landmarksList.length; i++) {
        const landmarks = landmarksList[i];
        const category = handednessResults[i]?.[0];
        const side = category?.categoryName ?? "Desconocida";
        const confidence = category?.score ?? 0;

        drawHand(landmarks);

        const wrist = landmarks[0];
        ctx.fillStyle = "#ffffff";
        ctx.font = "bold 18px Arial";
        ctx.fillText(
            `${side} (${(confidence * 100).toFixed(0)}%)`,
            wrist.x * canvas.width + 10,
            wrist.y * canvas.height - 15
        );

        detectedSides.push(side);
    }

    updateStatus(
        `Manos detectadas: ${detectedSides.length} | ${detectedSides.join(" y ")}`,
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

    smoothedX = null;
    smoothedY = null;
    updateStatus("Cámara detenida", "#ef4444");
}

// ==========================================
// EVENTOS DE LOS BOTONES
// ==========================================

startButton.addEventListener("click", startCamera);
stopButton.addEventListener("click", stopCamera);
connectButton.addEventListener("click", connectWebSocket);
disconnectButton.addEventListener("click", disconnectWebSocket);

// Estado inicial de la interfaz.
connectButton.disabled = false;
disconnectButton.disabled = true;
stopButton.disabled = true;
updateStatus("Sistema desconectado", "#ef4444");
