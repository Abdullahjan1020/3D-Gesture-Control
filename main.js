import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { CONFIG } from './config.js';
import {
  createHandTrackerState,
  initHandTracker,
  stopHandTracker,
} from './handTracker.js';
import {
  applyRotationFromHand,
  createGestureState,
  evaluateHandMovement,
} from './gestureInterpreter.js';

const hostEl = document.getElementById('canvas-host');
const statusEl = document.getElementById('status-text');
const resetBtn = document.getElementById('reset-view-btn');
const toggleGridBtn = document.getElementById('toggle-grid-btn');
const videoEl = document.getElementById('webcam-video');
const cameraPreviewEl = document.getElementById('camera-preview');
const handOverlayCanvas = document.getElementById('hand-overlay-canvas');
const trackingStatusEl = document.getElementById('tracking-status');
const gestureStatusEl = document.getElementById('gesture-status');
const toggleTrackingBtn = document.getElementById('toggle-tracking-btn');
const stopCameraBtn = document.getElementById('stop-camera-btn');
const handTrackerState = createHandTrackerState();
const gestureState = createGestureState();
const handOverlayContext = handOverlayCanvas.getContext('2d');
let isTrackingStartup = false;

videoEl.addEventListener('loadedmetadata', () => {
  cameraPreviewEl.style.aspectRatio = `${videoEl.videoWidth} / ${videoEl.videoHeight}`;
});

// 1. Scene, camera, and renderer setup
const scene = new THREE.Scene();
scene.background = new THREE.Color(CONFIG.lighting.skyColor);
scene.fog = new THREE.Fog(
  CONFIG.lighting.skyColor,
  CONFIG.lighting.fogNear,
  CONFIG.lighting.fogFar
);

const camera = new THREE.PerspectiveCamera(
  CONFIG.camera.fov,
  hostEl.clientWidth / Math.max(hostEl.clientHeight, 1),
  CONFIG.camera.near,
  CONFIG.camera.far
);
camera.position.set(...CONFIG.camera.initialPosition);

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setSize(hostEl.clientWidth, hostEl.clientHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
hostEl.appendChild(renderer.domElement);

// 2. Natural lighting (no neon or harsh contrast)
const hemiLight = new THREE.HemisphereLight(
  CONFIG.lighting.hemiSky,
  CONFIG.lighting.hemiGround,
  CONFIG.lighting.hemiIntensity
);
hemiLight.position.set(0, 20, 0);
scene.add(hemiLight);

const dirLight = new THREE.DirectionalLight(
  CONFIG.lighting.sunColor,
  CONFIG.lighting.sunIntensity
);
dirLight.position.set(...CONFIG.lighting.sunPosition);
dirLight.castShadow = true;
dirLight.shadow.mapSize.set(1024, 1024);
scene.add(dirLight);

// 3. Ground plane and optional reference grid
const floorGeo = new THREE.PlaneGeometry(CONFIG.floor.size, CONFIG.floor.size);
const floorMat = new THREE.MeshStandardMaterial({
  color: CONFIG.floor.color,
  roughness: 0.9,
  metalness: 0.05,
});
const floorMesh = new THREE.Mesh(floorGeo, floorMat);
floorMesh.rotation.x = -Math.PI / 2;
floorMesh.receiveShadow = true;
scene.add(floorMesh);

const gridHelper = new THREE.GridHelper(
  CONFIG.floor.size,
  CONFIG.floor.divisions,
  CONFIG.floor.gridMainColor,
  CONFIG.floor.gridSubColor
);
gridHelper.position.y = 0.01;
gridHelper.visible = CONFIG.floor.showGridDefault;
scene.add(gridHelper);

// 4. Placeholder geometry so Phase 1 is immediately inspectable before GLTF is plugged in
function createPlaceholderAssembly() {
  const group = new THREE.Group();

  const hallMat = new THREE.MeshStandardMaterial({
    color: 0xc9beae,
    roughness: 0.78,
    metalness: 0.08,
  });
  const roofMat = new THREE.MeshStandardMaterial({
    color: 0x7a6f61,
    roughness: 0.7,
    metalness: 0.12,
  });
  const accentMat = new THREE.MeshStandardMaterial({
    color: 0x9e472a,
    roughness: 0.65,
    metalness: 0.1,
  });

  const mainHall = new THREE.Mesh(new THREE.BoxGeometry(6.5, 2.2, 3.6), hallMat);
  mainHall.position.set(0, 1.1, -1.2);
  mainHall.castShadow = true;
  mainHall.receiveShadow = true;
  group.add(mainHall);

  const canopy = new THREE.Mesh(new THREE.BoxGeometry(7.2, 0.35, 4.4), roofMat);
  canopy.position.set(0, 2.38, -1.0);
  canopy.castShadow = true;
  group.add(canopy);

  // Simple bay markers along the front edge
  for (let i = 0; i < 4; i++) {
    const marker = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.25, 0.4), accentMat);
    marker.position.set(-2.4 + i * 1.6, 0.125, 1.4);
    marker.castShadow = true;
    marker.receiveShadow = true;
    group.add(marker);
  }

  return group;
}

const modelRoot = new THREE.Group();
modelRoot.scale.setScalar(CONFIG.model.scale);
modelRoot.position.set(...CONFIG.model.position);
modelRoot.rotation.y = CONFIG.model.rotationY;
scene.add(modelRoot);

const placeholder = createPlaceholderAssembly();
modelRoot.add(placeholder);

function loadConfiguredModel() {
  if (!CONFIG.model.gltfUrl) {
    setStatus('Placeholder scene active — set CONFIG.model.gltfUrl to load your .glb/.gltf');
    return;
  }

  const loader = new GLTFLoader();
  setStatus(`Loading model: ${CONFIG.model.gltfUrl}...`);

  loader.load(
    CONFIG.model.gltfUrl,
    (gltf) => {
      modelRoot.remove(placeholder);
      const loaded = gltf.scene;
      loaded.traverse((obj) => {
        if (obj.isMesh) {
          obj.castShadow = true;
          obj.receiveShadow = true;
        }
      });
      modelRoot.add(loaded);
      setStatus('Model loaded — Drag to orbit, scroll to zoom, R to reset');
    },
    undefined,
    (err) => {
      console.error('GLTF load failed, keeping placeholder:', err);
      setStatus('Could not load GLTF — using placeholder scene');
    }
  );
}

loadConfiguredModel();

// 5. OrbitControls (mouse + touch + keyboard fallback)
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(...CONFIG.camera.target);
controls.enableDamping = true;
controls.dampingFactor = CONFIG.camera.dampingFactor;
controls.minDistance = CONFIG.camera.minDistance;
controls.maxDistance = CONFIG.camera.maxDistance;
controls.maxPolarAngle = Math.PI / 2 - 0.03;
controls.update();

function resetCamera() {
  camera.position.set(...CONFIG.camera.initialPosition);
  controls.target.set(...CONFIG.camera.target);
  modelRoot.position.set(...CONFIG.model.position);
  modelRoot.scale.setScalar(CONFIG.model.scale);
  modelRoot.rotation.set(0, CONFIG.model.rotationY, 0);
  controls.update();
  setStatus('Camera and model reset to default');
}

function setStatus(msg) {
  statusEl.textContent = msg;
}

const handConnections = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

function clearHandOverlay() {
  handOverlayContext.clearRect(
    0,
    0,
    handOverlayCanvas.width,
    handOverlayCanvas.height
  );
}

function drawHandLandmarks(result) {
  const landmarks = result.landmarks[0];
  if (!landmarks || !videoEl.videoWidth || !videoEl.videoHeight) {
    clearHandOverlay();
    return false;
  }

  if (
    handOverlayCanvas.width !== videoEl.videoWidth ||
    handOverlayCanvas.height !== videoEl.videoHeight
  ) {
    handOverlayCanvas.width = videoEl.videoWidth;
    handOverlayCanvas.height = videoEl.videoHeight;
  }

  clearHandOverlay();
  handOverlayContext.lineWidth = Math.max(2, videoEl.videoWidth / 240);
  handOverlayContext.lineCap = 'round';
  handOverlayContext.lineJoin = 'round';
  handOverlayContext.strokeStyle = '#9e472a';
  handOverlayContext.fillStyle = '#faf8f5';

  const pointFor = (landmark) => ({
    x: (CONFIG.handTracking.mirror ? 1 - landmark.x : landmark.x) * handOverlayCanvas.width,
    y: landmark.y * handOverlayCanvas.height,
  });

  handConnections.forEach(([startIndex, endIndex]) => {
    const start = pointFor(landmarks[startIndex]);
    const end = pointFor(landmarks[endIndex]);
    handOverlayContext.beginPath();
    handOverlayContext.moveTo(start.x, start.y);
    handOverlayContext.lineTo(end.x, end.y);
    handOverlayContext.stroke();
  });

  landmarks.forEach((landmark) => {
    const point = pointFor(landmark);
    handOverlayContext.beginPath();
    handOverlayContext.arc(point.x, point.y, handOverlayCanvas.width / 100, 0, Math.PI * 2);
    handOverlayContext.fill();
    handOverlayContext.stroke();
  });
  return true;
}

function setTrackingStatus(message) {
  trackingStatusEl.textContent = message;
}

function setGestureStatus(message) {
  gestureStatusEl.textContent = `Gesture: ${message}`;
}

function applyZoomFromHand(frameGesture) {
  if (!frameGesture.hasHand || !frameGesture.isPinching || frameGesture.isFist) {
    return;
  }

  const offset = camera.position.clone().sub(controls.target);
  const distance = offset.length();
  const nextDistance = THREE.MathUtils.clamp(
    distance * Math.exp(frameGesture.deltaY * CONFIG.gestures.zoomSensitivity),
    controls.minDistance,
    controls.maxDistance
  );
  offset.setLength(nextDistance);
  camera.position.copy(controls.target).add(offset);
  controls.update();
}

function getCameraErrorMessage(errorName, message) {
  if (errorName === 'NotAllowedError' || errorName === 'PermissionDeniedError') {
    return 'Camera permission denied';
  }
  if (errorName === 'NotFoundError' || errorName === 'DevicesNotFoundError') {
    return 'No webcam was found';
  }
  if (errorName === 'NotReadableError' || errorName === 'TrackStartError') {
    return 'Webcam is busy or unavailable';
  }
  if (!window.isSecureContext) {
    return 'Open this page on localhost or HTTPS to use the webcam';
  }
  return message || 'Hand tracking could not be initialized';
}

function reportTrackingError(error, phase) {
  console.error(`[hand-tracking] ${phase} failed.`, error);
}

async function startHandTracking() {
  if (isTrackingStartup || handTrackerState.isRunning) {
    return;
  }

  isTrackingStartup = true;
  toggleTrackingBtn.disabled = true;
  toggleTrackingBtn.textContent = 'Starting...';
  setTrackingStatus('Camera Starting');

  const result = await initHandTracker(
    handTrackerState,
    videoEl,
    {
      onResults: (trackingResult) => {
        const hasHand = drawHandLandmarks(trackingResult);
        setTrackingStatus(hasHand ? 'Tracking Active' : 'No Hand Detected');

        if (!CONFIG.gestures.enabled) {
          setGestureStatus('Ready');
          return;
        }

        const frameGesture = evaluateHandMovement(
          trackingResult.landmarks[0],
          gestureState
        );
        if (frameGesture.fistStarted) {
          resetCamera();
        } else if (frameGesture.isPinching && !frameGesture.isFist) {
          applyZoomFromHand(frameGesture);
        } else {
          applyRotationFromHand(modelRoot, frameGesture);
        }

        if (frameGesture.isFist) {
          setGestureStatus('Fist Reset');
        } else if (frameGesture.isPinching) {
          setGestureStatus('Pinch Zoom');
        } else if (frameGesture.hasHand) {
          setGestureStatus('Rotate');
        } else {
          setGestureStatus('Ready');
        }
      },
      onError: (error) => {
        reportTrackingError(error, handTrackerState.errorPhase || 'detection');
        clearHandOverlay();
        evaluateHandMovement(null, gestureState);
        setGestureStatus('Ready');
        toggleTrackingBtn.textContent = 'Retry Hand Tracking';
        stopCameraBtn.hidden = !handTrackerState.stream;
        setTrackingStatus(
          `Hand Tracking Unavailable — Mouse/Keyboard Active (${error.message}). ` +
            'Camera preview remains active.'
        );
      },
    }
  );

  isTrackingStartup = false;
  toggleTrackingBtn.disabled = false;
  if (result.ok) {
    toggleTrackingBtn.textContent = 'Stop Hand Tracking';
    stopCameraBtn.hidden = true;
    setTrackingStatus('Tracking Active — show one hand to the camera');
  } else {
    clearHandOverlay();
    toggleTrackingBtn.textContent = 'Retry Hand Tracking';
    const error = new Error(result.error || 'Hand tracking could not be initialized.');
    error.name = result.errorName || 'Error';
    reportTrackingError(error, result.errorPhase || 'initialization');

    if (result.errorPhase === 'camera') {
      const reason = getCameraErrorMessage(result.errorName, result.error);
      setTrackingStatus(`Camera Unavailable — Mouse/Keyboard Active (${reason})`);
      stopCameraBtn.hidden = true;
    } else {
      setTrackingStatus(
        `Hand Tracking Unavailable — Mouse/Keyboard Active (${result.error}). ` +
          'Camera preview remains active.'
      );
      stopCameraBtn.hidden = !handTrackerState.stream;
    }
  }
}

function stopHandTracking() {
  stopHandTracker(handTrackerState);
  clearHandOverlay();
  evaluateHandMovement(null, gestureState);
  setGestureStatus('Ready');
  toggleTrackingBtn.textContent = 'Start Hand Tracking';
  stopCameraBtn.hidden = true;
  setTrackingStatus('Camera is off — Mouse/Keyboard Active');
}

// 6. UI buttons & keyboard fallback
resetBtn.addEventListener('click', resetCamera);

toggleTrackingBtn.addEventListener('click', () => {
  if (handTrackerState.isRunning) {
    stopHandTracking();
  } else {
    startHandTracking();
  }
});

stopCameraBtn.addEventListener('click', stopHandTracking);

toggleGridBtn.addEventListener('click', () => {
  gridHelper.visible = !gridHelper.visible;
  setStatus(gridHelper.visible ? 'Reference grid shown' : 'Reference grid hidden');
});

window.addEventListener('keydown', (e) => {
  // Avoid hijacking keys when typing inside an input
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;

  if (e.key === 'r' || e.key === 'R') {
    resetCamera();
  } else if (e.key === '+' || e.key === '=') {
    camera.position.lerp(controls.target, 0.12);
    controls.update();
  } else if (e.key === '-' || e.key === '_') {
    const offset = camera.position.clone().sub(controls.target);
    const nextLen = Math.min(CONFIG.camera.maxDistance, offset.length() * CONFIG.camera.zoomStep);
    offset.setLength(nextLen);
    camera.position.copy(controls.target).add(offset);
    controls.update();
  } else if (e.key === 'ArrowLeft') {
    modelRoot.rotation.y -= CONFIG.camera.rotateStep;
  } else if (e.key === 'ArrowRight') {
    modelRoot.rotation.y += CONFIG.camera.rotateStep;
  }
});

// 7. Resize handling
window.addEventListener('resize', () => {
  const width = hostEl.clientWidth;
  const height = Math.max(hostEl.clientHeight, 1);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  renderer.setSize(width, height);
});

// 8. Render loop
function animate() {
  requestAnimationFrame(animate);
  controls.update();
  renderer.render(scene, camera);
}

animate();

if (CONFIG.handTracking.enabledByDefault) {
  startHandTracking();
}