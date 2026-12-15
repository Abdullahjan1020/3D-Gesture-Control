// Central configuration for Phase 1.
// Keep tunable scene, camera, and model values here for easy adjustments.
export const CONFIG = {
  model: {
    // Set to a local/relative path like "./assets/terminal.glb" when your GLTF is ready.
    // Leave null to display a clean placeholder architectural block assembly.
    gltfUrl: null,
    scale: 1,
    position: [0, 0, 0],
    rotationY: 0,
  },
  camera: {
    fov: 45,
    near: 0.1,
    far: 200,
    initialPosition: [9, 6.5, 11],
    target: [0, 1.2, 0],
    minDistance: 3,
    maxDistance: 35,
    dampingFactor: 0.07,
    zoomStep: 1.15,
    rotateStep: 0.06,
  },
  lighting: {
    skyColor: 0xe6e0d6,
    fogNear: 22,
    fogFar: 65,
    hemiSky: 0xfaf6ee,
    hemiGround: 0x9c9284,
    hemiIntensity: 1.15,
    sunColor: 0xfff3de,
    sunIntensity: 1.6,
    sunPosition: [10, 14, 8],
  },
  floor: {
    size: 24,
    divisions: 24,
    color: 0xd8d1c5,
    gridMainColor: 0xb8afa0,
    gridSubColor: 0xc9c1b3,
    showGridDefault: true,
  },
  handTracking: {
    enabledByDefault: true,
    maxNumHands: 1,
    runningMode: "VIDEO",
    delegate: "CPU",
    minHandDetectionConfidence: 0.6,
    minHandPresenceConfidence: 0.6,
    minTrackingConfidence: 0.6,
    libraryScriptUrl:
      "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.4.0/vision_bundle.js",
    wasmBaseUrl: "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.4.0/wasm",
    modelAssetPath:
      "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",
    video: {
      width: 640,
      height: 480,
      facingMode: "user",
    },
    mirror: true,
    inferenceIntervalMs: 33,
  },
  gestures: {
    enabled: true,
    pinchThreshold: 0.055,
    pinchReleaseThreshold: 0.075,
    fistTipToWristRatio: 1.15,
    fistFingerCount: 3,
    rotationSensitivityX: 3.2,
    rotationSensitivityY: 2.4,
    zoomSensitivity: 4,
    maxPitchRadians: 0.65,
    minPitchRadians: -0.25,
  }
};