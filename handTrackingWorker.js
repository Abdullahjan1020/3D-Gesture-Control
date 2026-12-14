import { FilesetResolver, HandLandmarker } from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@latest";

let handLandmarker = null;

self.addEventListener("message", async (event) => {
  const { type } = event.data;

  if (type === "initialize") {
    try {
      const { config } = event.data;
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
      self.postMessage({
        type: "error",
        message: error.message || "MediaPipe hand tracking could not be initialized.",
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
      self.postMessage({
        type: "error",
        message: error.message || "Hand landmark detection failed.",
      });
    } finally {
      bitmap.close();
    }
  }
});
