import { CONFIG } from "./config.js";

/**
 * Computes 2D Euclidean distance between two normalized hand landmarks.
 */
export function computeLandmarkDistance2D(landmarkA, landmarkB) {
  const dx = landmarkA.x - landmarkB.x;
  const dy = landmarkA.y - landmarkB.y;
  return Math.hypot(dx, dy);
}

/**
 * Computes the average center point of the palm using wrist and MCP knuckles.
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
 * Creates a clean state object for tracking gesture values across frames.
 */
export function createGestureState() {
  return {
    isPinching: false,
    prevCenter: null,
    pinchDistance: null,
    wasFist: false,
  };
}

/**
 * Detects a curled fist by comparing fingertips with the wrist-to-palm scale.
 */
function isClosedFist(landmarks, gestureConfig) {
  const wrist = landmarks[0];
  const palmScale = computeLandmarkDistance2D(wrist, landmarks[9]);
  if (palmScale === 0) {
    return false;
  }

  const curledFingerCount = [8, 12, 16, 20].reduce((count, tipIndex) => {
    const tipDistance = computeLandmarkDistance2D(wrist, landmarks[tipIndex]);
    return count + (tipDistance / palmScale <= gestureConfig.fistTipToWristRatio ? 1 : 0);
  }, 0);

  return curledFingerCount >= gestureConfig.fistFingerCount;
}

/**
 * Evaluates pinch state and hand movement delta for a single hand's 21 landmarks.
 */
export function evaluateHandMovement(landmarks, gestureState, gestureConfig = CONFIG.gestures) {
  if (!landmarks || landmarks.length < 21) {
    gestureState.isPinching = false;
    gestureState.wasFist = false;
    gestureState.prevCenter = null;
    gestureState.pinchDistance = null;
    return {
      hasHand: false,
      isPinching: false,
      isFist: false,
      fistStarted: false,
      pinchDistance: null,
      deltaX: 0,
      deltaY: 0
    };
  }

  const thumbTip = landmarks[4];
  const indexTip = landmarks[8];
  const pinchDistance = computeLandmarkDistance2D(thumbTip, indexTip);
  gestureState.pinchDistance = pinchDistance;

  if (!gestureState.isPinching && pinchDistance <= gestureConfig.pinchThreshold) {
    gestureState.isPinching = true;
  } else if (gestureState.isPinching && pinchDistance >= gestureConfig.pinchReleaseThreshold) {
    gestureState.isPinching = false;
  }

  const isFist = isClosedFist(landmarks, gestureConfig);
  const fistStarted = isFist && !gestureState.wasFist;
  gestureState.wasFist = isFist;

  const center = computeHandCenter(landmarks);
  let deltaX = 0;
  let deltaY = 0;

  if (gestureState.prevCenter) {
    // Mirror X to match the horizontally mirrored selfie/webcam view
    deltaX = -(center.x - gestureState.prevCenter.x);
    deltaY = center.y - gestureState.prevCenter.y;
  }

  gestureState.prevCenter = center;

  return {
    hasHand: true,
    isPinching: gestureState.isPinching,
    isFist,
    fistStarted,
    pinchDistance,
    deltaX,
    deltaY
  };
}

/**
 * Applies hand-movement rotation to the 3D model group when not pinching.
 */
export function applyRotationFromHand(modelRoot, frameGesture, gestureConfig = CONFIG.gestures) {
  if (!frameGesture.hasHand || frameGesture.isPinching || frameGesture.isFist) {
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