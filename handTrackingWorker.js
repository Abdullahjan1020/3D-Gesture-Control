/**
 * Responsibility: load MediaPipe Vision and detect hand landmarks off the UI thread.
 * Entry point: the message listener handles initialize/detect requests from handTracker.js;
 * results and explicit errors are posted back to handTracker.js.
 */
let handLandmarker = null;

/** [DEMO: MediaPipe Worker] Initialize the model or process one transferred video frame. */
self.addEventListener("message", async (event) => {
  const { type } = event.data;

  if (type === "initialize") {
    try {
      const { config } = event.data;
      importScripts(config.libraryScriptUrl);

      if (!self.Vision) {
        throw new Error("MediaPipe Vision bundle did not expose its browser API.");
      }

      const { FilesetResolver, HandLandmarker } = self.Vision;
      const visionFileset = await FilesetResolver.forVisionTasks(config.wasmBaseUrl);
      handLandmarker = await HandLandmarker.createFromOptions(visionFileset, {
        baseOptions: {
          modelAssetPath: config.modelAssetPath,
          delegate: config.delegate,
        },
        runningMode: config.runningMode,
        numHands: config.maxNumHands,
        minHandDetectionConfidence: config.minHandDetectionConfidence,
        minHandPresenceConfidence: config.minHandPresenceConfidence,
        minTrackingConfidence: config.minTrackingConfidence,
      });
      self.postMessage({ type: "ready" });
    } catch (error) {
      console.error("[hand-tracking-worker] MediaPipe initialization failed.", error);
      self.postMessage({
        type: "error",
        phase: "initialize",
        message: error.message || "MediaPipe hand tracking could not be initialized.",
        stack: error.stack || "",
      });
    }
    return;
  }

  if (type === "detect" && handLandmarker) {
    const { bitmap, timestamp } = event.data;
    try {
      const result = handLandmarker.detectForVideo(bitmap, timestamp);
      self.postMessage({
        type: "result",
        landmarks: result.landmarks || [],
        worldLandmarks: result.worldLandmarks || [],
        handedness: result.handedness || [],
      });
    } catch (error) {
      console.error("[hand-tracking-worker] Landmark detection failed.", error);
      self.postMessage({
        type: "error",
        phase: "detection",
        message: error.message || "Hand landmark detection failed.",
        stack: error.stack || "",
      });
    } finally {
      bitmap.close();
    }
  }
});
