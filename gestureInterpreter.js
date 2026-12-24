/**
 * Responsibility: translate MediaPipe hand landmarks into stable gesture state and motion.
 * Exports: landmark helpers, gesture state/evaluation, and hand-driven model rotation.
 * Connected files: main.js consumes the gesture output; config.js supplies thresholds and
 * sensitivities; handTracker.js supplies the per-frame landmarks.
 */
import { CONFIG } from "./config.js";

/**
 * Measure 2D distance for pinch and curled-finger tests.
 */
export function computeLandmarkDistance2D(landmarkA, landmarkB) {
  const dx = landmarkA.x - landmarkB.x;
  const dy = landmarkA.y - landmarkB.y;
  return Math.hypot(dx, dy);
}

/**
 * Find the palm center used to track hand movement for scene orbit.
 */
export function computeHandCenter(landmarks) {
  const anchorIndices = [0, 5, 9, 13, 17];
  let sumX = 0;
  let sumY = 0;

  for (const index of anchorIndices) {
    sumX += landmarks[index].x;
    sumY += landmarks[index].y;
  }

  return {
    x: sumX / anchorIndices.length,
    y: sumY / anchorIndices.length
  };
}

/**
 * Initialize the temporal state required for smoothing and hold recognition.
 */
export function createGestureState() {
  return {
    isPinching: false,
    prevCenter: null,
    pinchDistance: null,
    wasFist: false,
    gestureCandidate: null,
    gestureCandidateSince: 0,
    activeGesture: null,
    smoothedDeltaX: 0,
    smoothedDeltaY: 0,
  };
}

/**
 * Detect a fist relative to palm size; used by the [DEMO: Fist Reset - R] hold.
 */
function isClosedFist(landmarks, gestureConfig, wasFist) {
  const wrist = landmarks[0];
  const palmScale = computeLandmarkDistance2D(wrist, landmarks[9]);
  if (palmScale === 0) {
    return false;
  }

  const tipToWristRatio = wasFist
    ? gestureConfig.fistReleaseTipToWristRatio
    : gestureConfig.fistTipToWristRatio;
  const curledFingerCount = [8, 12, 16, 20].reduce((count, tipIndex) => {
    const tipDistance = computeLandmarkDistance2D(wrist, landmarks[tipIndex]);
    return count + (tipDistance / palmScale <= tipToWristRatio ? 1 : 0);
  }, 0);

  return curledFingerCount >= gestureConfig.fistFingerCount;
}

/**
 * [DEMO: Pinch Zoom & Hold Gate] Smooth movement and classify pinch/fist per video frame.
 * The configured hold gate prevents a brief noisy pose from triggering a gesture.
 */
export function evaluateHandMovement(
  landmarks,
  gestureState,
  gestureConfig = CONFIG.gestures,
  now = performance.now()
) {
  if (!landmarks || landmarks.length < 21) {
    gestureState.isPinching = false;
    gestureState.wasFist = false;
    gestureState.prevCenter = null;
    gestureState.pinchDistance = null;
    gestureState.gestureCandidate = null;
    gestureState.gestureCandidateSince = 0;
    gestureState.activeGesture = null;
    gestureState.smoothedDeltaX = 0;
    gestureState.smoothedDeltaY = 0;
    return {
      hasHand: false,
      isPinching: false,
      isFist: false,
      fistStarted: false,
      pinchDistance: null,
      deltaX: 0,
      deltaY: 0,
      holdGesture: null,
      holdProgress: 0,
    };
  }

  const thumbTip = landmarks[4];
  const indexTip = landmarks[8];
  const pinchDistance = computeLandmarkDistance2D(thumbTip, indexTip);
  gestureState.pinchDistance = pinchDistance;

  // Separate engage/release thresholds keep noisy landmark distances from flickering pinch state.
  if (!gestureState.isPinching && pinchDistance <= gestureConfig.pinchThreshold) {
    gestureState.isPinching = true;
  } else if (gestureState.isPinching && pinchDistance >= gestureConfig.pinchReleaseThreshold) {
    gestureState.isPinching = false;
  }

  const isFist = isClosedFist(landmarks, gestureConfig, gestureState.wasFist);
  gestureState.wasFist = isFist;

  const center = computeHandCenter(landmarks);
  let rawDeltaX = 0;
  let rawDeltaY = 0;

  if (gestureState.prevCenter) {
    // Mirror X to match the horizontally mirrored selfie/webcam view
    rawDeltaX = -(center.x - gestureState.prevCenter.x);
    rawDeltaY = center.y - gestureState.prevCenter.y;
  }

  gestureState.prevCenter = center;

  const smoothingFactor = Math.max(0, Math.min(1, gestureConfig.smoothingFactor));
  gestureState.smoothedDeltaX +=
    (rawDeltaX - gestureState.smoothedDeltaX) * smoothingFactor;
  gestureState.smoothedDeltaY +=
    (rawDeltaY - gestureState.smoothedDeltaY) * smoothingFactor;
  const movementDeadzone = gestureConfig.movementDeadzone;
  const deltaX =
    Math.abs(gestureState.smoothedDeltaX) < movementDeadzone
      ? 0
      : gestureState.smoothedDeltaX;
  const deltaY =
    Math.abs(gestureState.smoothedDeltaY) < movementDeadzone
      ? 0
      : gestureState.smoothedDeltaY;

  const candidate = isFist ? "fist" : gestureState.isPinching ? "pinch" : null;
  if (candidate !== gestureState.gestureCandidate) {
    gestureState.gestureCandidate = candidate;
    gestureState.gestureCandidateSince = candidate ? now : 0;
    gestureState.activeGesture = null;
  }

  const holdDurationMs = gestureConfig.holdDurationMs;
  // A gesture only activates after remaining the same candidate for the full configured hold.
  const holdProgress = candidate
    ? Math.min(1, (now - gestureState.gestureCandidateSince) / holdDurationMs)
    : 0;
  const previousActiveGesture = gestureState.activeGesture;
  if (candidate && holdProgress >= 1) {
    gestureState.activeGesture = candidate;
  }

  const fistStarted =
    gestureState.activeGesture === "fist" && previousActiveGesture !== "fist";

  return {
    hasHand: true,
    isPinching: gestureState.activeGesture === "pinch",
    isFist,
    fistStarted,
    pinchDistance,
    deltaX,
    deltaY,
    holdGesture:
      candidate && gestureState.activeGesture !== candidate ? candidate : null,
    holdProgress,
  };
}

/**
 * [DEMO: Camera Orbit] Apply smoothed open-hand movement to model yaw and bounded pitch.
 */
export function applyRotationFromHand(modelRoot, frameGesture, gestureConfig = CONFIG.gestures) {
  if (
    !frameGesture.hasHand ||
    frameGesture.isPinching ||
    frameGesture.isFist ||
    frameGesture.holdGesture
  ) {
    return false;
  }

  const yawDelta = frameGesture.deltaX * gestureConfig.rotationSensitivityX;
  const pitchDelta = frameGesture.deltaY * gestureConfig.rotationSensitivityY;

  modelRoot.rotation.y += yawDelta;
  const nextPitch = modelRoot.rotation.x + pitchDelta;
  modelRoot.rotation.x = Math.max(
    gestureConfig.minPitchRadians,
    Math.min(gestureConfig.maxPitchRadians, nextPitch)
  );

  return Math.abs(yawDelta) > 0.0001 || Math.abs(pitchDelta) > 0.0001;
}