/**
 * Responsibility: own webcam lifecycle, worker communication, and paced frame delivery.
 * Exports: createHandTrackerState(), initHandTracker(), stopHandTracker().
 * Connected files: main.js starts/stops tracking and receives results; handTrackingWorker.js
 * runs MediaPipe inference; config.js supplies camera and model settings.
 */
import { CONFIG } from "./config.js";

/** Create the lifecycle and callback state shared by the tracker and main.js. */
export function createHandTrackerState() {
  return {
    isReady: false,
    isRunning: false,
    stream: null,
    videoElement: null,
    worker: null,
    latestResult: null,
    frameCallbackId: null,
    animationFrameId: null,
    framePending: false,
    lastFrameTimestamp: -Infinity,
    inferenceIntervalMs: 0,
    generation: 0,
    errorMessage: "",
    errorPhase: "",
    onResults: null,
    onError: null,
  };
}

/** Request camera permission and wait until the video can provide frames. */
async function startWebcamStream(videoElement, videoConfig) {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new Error("Webcam access is not available in this browser.");
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    video: {
      width: { ideal: videoConfig.width },
      height: { ideal: videoConfig.height },
      facingMode: videoConfig.facingMode,
    },
    audio: false,
  });

  try {
    videoElement.srcObject = stream;
    await new Promise((resolve, reject) => {
      if (videoElement.readyState >= HTMLMediaElement.HAVE_METADATA) {
        resolve();
        return;
      }

      const handleLoaded = () => {
        videoElement.removeEventListener("error", handleError);
        resolve();
      };
      const handleError = () => {
        videoElement.removeEventListener("loadedmetadata", handleLoaded);
        reject(new Error("The webcam video could not be loaded."));
      };

      videoElement.addEventListener("loadedmetadata", handleLoaded, { once: true });
      videoElement.addEventListener("error", handleError, { once: true });
    });
    await videoElement.play();
    return stream;
  } catch (error) {
    stream.getTracks().forEach((track) => track.stop());
    videoElement.srcObject = null;
    throw error;
  }
}

/** Start the inference worker and route readiness, results, and errors to tracker state. */
function createTrackingWorker(trackingConfig, trackerState) {
  const worker = new Worker(new URL("./handTrackingWorker.js", import.meta.url));

  const ready = new Promise((resolve, reject) => {
    let isReady = false;
    const handleMessage = (event) => {
      if (event.data.type === "ready") {
        isReady = true;
        resolve();
      } else if (event.data.type === "error") {
        const error = new Error(event.data.message);
        error.stack = event.data.stack || error.stack;
        trackerState.errorMessage = error.message;
        trackerState.errorPhase = event.data.phase || "worker";
        if (!isReady) {
          reject(error);
        } else {
          trackerState.framePending = false;
          trackerState.onError?.(error);
          stopTrackingWorker(trackerState);
        }
      } else if (event.data.type === "result") {
        trackerState.framePending = false;
        trackerState.latestResult = event.data;
        trackerState.onResults?.(event.data);
      }
    };
    // Worker messages carry readiness, inference results, or explicit pipeline errors.
    worker.addEventListener("message", handleMessage);
    // Failures outside the message protocol still notify the UI and stop the worker.
    worker.addEventListener(
      "error",
      (event) => {
        const error = new Error(event.message || "Hand tracking worker failed.");
        trackerState.errorMessage = error.message;
        trackerState.errorPhase = "worker";
        if (!isReady) {
          reject(error);
        } else {
          trackerState.onError?.(error);
          stopTrackingWorker(trackerState);
        }
      },
      { once: true }
    );
  });

  worker.postMessage({ type: "initialize", config: trackingConfig });
  return { worker, ready };
}

/** Stop worker/frame callbacks and invalidate any asynchronous work still in flight. */
function stopTrackingWorker(trackerState) {
  trackerState.generation += 1;
  trackerState.isRunning = false;
  trackerState.isReady = false;
  trackerState.framePending = false;
  trackerState.lastFrameTimestamp = -Infinity;

  if (trackerState.frameCallbackId !== null && trackerState.videoElement) {
    trackerState.videoElement.cancelVideoFrameCallback?.(trackerState.frameCallbackId);
    trackerState.frameCallbackId = null;
  }
  if (trackerState.animationFrameId !== null) {
    cancelAnimationFrame(trackerState.animationFrameId);
    trackerState.animationFrameId = null;
  }
  if (trackerState.worker) {
    trackerState.worker.terminate();
    trackerState.worker = null;
  }
}

/** [DEMO: MediaPipe Worker] Transfer one video bitmap at a time at the configured rate. */
function scheduleVideoFrame(trackerState, generation) {
  if (!trackerState.isRunning || trackerState.generation !== generation) {
    return;
  }

  const video = trackerState.videoElement;
  const handleFrame = (now, metadata = {}) => {
    if (!trackerState.isRunning || trackerState.generation !== generation) {
      return;
    }

    if (
      !trackerState.framePending &&
      now - trackerState.lastFrameTimestamp >= trackerState.inferenceIntervalMs &&
      video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
    ) {
      // Keep inference off the UI thread and allow only one transferable frame in flight.
      trackerState.framePending = true;
      trackerState.lastFrameTimestamp = now;
      createImageBitmap(video)
        .then((bitmap) => {
          if (!trackerState.isRunning || trackerState.generation !== generation) {
            bitmap.close();
            trackerState.framePending = false;
            trackerState.lastFrameTimestamp = -Infinity;
            return;
          }

          const timestamp = Number.isFinite(metadata.mediaTime)
            ? metadata.mediaTime * 1000
            : now;
          trackerState.worker.postMessage(
            { type: "detect", bitmap, timestamp },
            [bitmap]
          );
        })
        .catch((error) => {
          trackerState.framePending = false;
          trackerState.errorMessage = error.message;
          trackerState.errorPhase = "frame";
          trackerState.onError?.(error);
          stopTrackingWorker(trackerState);
        });
    }

    requestNextVideoFrame(trackerState, generation);
  };

  requestVideoFrame(trackerState, generation, handleFrame);
}

/** Continue scheduling while the same tracking session remains active. */
function requestNextVideoFrame(trackerState, generation) {
  if (!trackerState.isRunning || trackerState.generation !== generation) {
    return;
  }
  scheduleVideoFrame(trackerState, generation);
}

/** Use the browser's video-frame callback, with animation-frame fallback. */
function requestVideoFrame(trackerState, generation, callback) {
  const video = trackerState.videoElement;
  if (typeof video.requestVideoFrameCallback === "function") {
    trackerState.frameCallbackId = video.requestVideoFrameCallback(callback);
  } else {
    trackerState.animationFrameId = requestAnimationFrame((timestamp) => callback(timestamp));
  }
}

/** [DEMO: Start Hand Tracking] Acquire camera, initialize MediaPipe, then stream results. */
export async function initHandTracker(
  trackerState,
  videoElement,
  callbacks = {},
  trackingConfig = CONFIG.handTracking
) {
  trackerState.videoElement = videoElement;
  trackerState.onResults = callbacks.onResults || null;
  trackerState.onError = callbacks.onError || null;
  trackerState.errorMessage = "";
  trackerState.errorPhase = "";
  const generation = ++trackerState.generation;
  let phase = "camera";

  try {
    let stream = trackerState.stream;
    const hasLiveStream =
      stream &&
      videoElement.srcObject === stream &&
      stream.getVideoTracks().some((track) => track.readyState === "live");

    if (!hasLiveStream) {
      stream = await startWebcamStream(videoElement, trackingConfig.video);
      if (trackerState.generation !== generation) {
        stream.getTracks().forEach((track) => track.stop());
        if (videoElement.srcObject === stream) {
          videoElement.srcObject = null;
        }
        return { ok: false, error: "Hand tracking was stopped." };
      }
      trackerState.stream = stream;
    }

    phase = "mediapipe";
    trackerState.inferenceIntervalMs = trackingConfig.inferenceIntervalMs || 0;
    const { worker, ready } = createTrackingWorker(trackingConfig, trackerState);
    trackerState.worker = worker;
    await ready;
    if (trackerState.generation !== generation) {
      stopHandTracker(trackerState);
      return { ok: false, error: "Hand tracking was stopped." };
    }

    trackerState.isReady = true;
    trackerState.isRunning = true;
    scheduleVideoFrame(trackerState, generation);
    return { ok: true };
  } catch (error) {
    if (trackerState.generation === generation) {
      stopTrackingWorker(trackerState);
      trackerState.errorMessage = error.message || "Unable to start hand tracking.";
      trackerState.errorPhase = phase;
    }
    return {
      ok: false,
      error: trackerState.errorMessage || error.message,
      errorName: error.name || "",
      errorPhase: trackerState.errorPhase || phase,
    };
  }
}

/** [DEMO: Camera Off / Tracking Stop] Release worker, video callbacks, and camera tracks. */
export function stopHandTracker(trackerState) {
  stopTrackingWorker(trackerState);
  if (trackerState.stream) {
    trackerState.stream.getTracks().forEach((track) => track.stop());
    trackerState.stream = null;
  }
  if (trackerState.videoElement) {
    trackerState.videoElement.pause();
    trackerState.videoElement.srcObject = null;
  }

  trackerState.latestResult = null;
}
