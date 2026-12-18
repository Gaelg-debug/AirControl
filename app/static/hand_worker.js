/*
 * AirControl - MediaPipe Hand Landmarker Worker
 * Non-module Tasks Vision bundle is used with importScripts so that
 * the model and synchronous inference run outside the browser UI thread.
 */

"use strict";

const MEDIAPIPE_VERSION = "0.10.36-rc.20260613";
const MEDIAPIPE_BUNDLE_URL =
    `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}/vision_bundle.js`;
const MEDIAPIPE_WASM_URL =
    `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}/wasm`;
const HAND_MODEL_URL =
    "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";

let handLandmarker = null;
let initializationPromise = null;

async function initialize(options = {}) {
    if (handLandmarker) {
        return;
    }

    if (initializationPromise) {
        return initializationPromise;
    }

    initializationPromise = (async () => {
        // The plain-JS bundle exposes the Tasks Vision API on self.Vision.
        if (!self.Vision) {
            importScripts(MEDIAPIPE_BUNDLE_URL);
        }

        if (!self.Vision || !self.Vision.FilesetResolver || !self.Vision.HandLandmarker) {
            throw new Error("No se encontró la API Vision dentro del bundle de MediaPipe.");
        }

        const { FilesetResolver, HandLandmarker } = self.Vision;
        const vision = await FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_URL);

        handLandmarker = await HandLandmarker.createFromOptions(vision, {
            baseOptions: {
                modelAssetPath: HAND_MODEL_URL,
                delegate: options.delegate === "GPU" ? "GPU" : "CPU"
            },
            runningMode: "VIDEO",
            numHands: 2,
            minHandDetectionConfidence: 0.5,
            minHandPresenceConfidence: 0.4,
            minTrackingConfidence: 0.5
        });
    })();

    try {
        await initializationPromise;
    } catch (error) {
        initializationPromise = null;
        handLandmarker = null;
        throw error;
    }
}

self.onmessage = async (event) => {
    const message = event.data || {};

    if (message.type === "init") {
        try {
            await initialize(message);
            self.postMessage({
                type: "ready",
                numHands: 2,
                delegate: message.delegate === "GPU" ? "GPU" : "CPU",
                mediapipeVersion: MEDIAPIPE_VERSION
            });
        } catch (error) {
            self.postMessage({
                type: "error",
                stage: "initialization",
                message: error?.message || String(error)
            });
        }
        return;
    }

    if (message.type === "frame") {
        const bitmap = message.bitmap;

        try {
            if (!handLandmarker) {
                throw new Error("El modelo todavía no está inicializado.");
            }
            if (!bitmap) {
                throw new Error("El fotograma recibido está vacío.");
            }

            const inferenceStart = performance.now();
            const results = handLandmarker.detectForVideo(
                bitmap,
                message.timestamp
            );
            const inferenceMs = performance.now() - inferenceStart;

            // Enviar solo los datos necesarios para dibujar y clasificar las manos.
            self.postMessage({
                type: "result",
                requestId: message.requestId,
                landmarks: results.landmarks || [],
                handednesses: results.handednesses || results.handedness || [],
                inferenceMs
            });
        } catch (error) {
            self.postMessage({
                type: "frame-error",
                requestId: message.requestId,
                message: error?.message || String(error)
            });
        } finally {
            if (bitmap && typeof bitmap.close === "function") {
                bitmap.close();
            }
        }
    }
};
