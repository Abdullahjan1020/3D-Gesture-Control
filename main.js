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
const toggleLightingBtn = document.getElementById('toggle-lighting-btn');
const toggleWireframeBtn = document.getElementById('toggle-wireframe-btn');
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
let lightingMode = CONFIG.lighting.defaultMode;
let wireframeEnabled = CONFIG.view.wireframeDefault;
const originalWireframeByMaterial = new WeakMap();

videoEl.addEventListener('loadedmetadata', () => {
  cameraPreviewEl.style.aspectRatio = `${videoEl.videoWidth} / ${videoEl.videoHeight}`;
});

// 1. Scene, camera, and renderer setup
const initialLighting = CONFIG.lighting.modes[lightingMode];
const scene = new THREE.Scene();
scene.background = new THREE.Color(initialLighting.skyColor);
scene.fog = new THREE.Fog(
  initialLighting.skyColor,
  initialLighting.fogNear,
  initialLighting.fogFar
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
renderer.setPixelRatio(
  Math.min(window.devicePixelRatio || 1, CONFIG.renderer.maxPixelRatio)
);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
hostEl.appendChild(renderer.domElement);

// 2. Natural lighting (no neon or harsh contrast)
const hemiLight = new THREE.HemisphereLight(
  initialLighting.hemiSky,
  initialLighting.hemiGround,
  initialLighting.hemiIntensity
);
hemiLight.position.set(...initialLighting.hemiPosition);
scene.add(hemiLight);

const dirLight = new THREE.DirectionalLight(
  initialLighting.directionalColor,
  initialLighting.directionalIntensity
);
dirLight.position.set(...initialLighting.directionalPosition);
dirLight.castShadow = true;
dirLight.shadow.mapSize.set(1024, 1024);
scene.add(dirLight);

const lampLight = new THREE.PointLight(
  initialLighting.lampColor,
  initialLighting.lampIntensity,
  initialLighting.lampDistance,
  initialLighting.lampDecay
);
lampLight.position.set(...initialLighting.lampPosition);
scene.add(lampLight);

function applyLightingMode(mode) {
  const lighting = CONFIG.lighting.modes[mode];
  if (!lighting) {
    throw new Error(`Unknown lighting mode: ${mode}`);
  }

  lightingMode = mode;
  const skyColor = new THREE.Color(lighting.skyColor);
  scene.background.copy(skyColor);
  scene.fog.color.copy(skyColor);
  scene.fog.near = lighting.fogNear;
  scene.fog.far = lighting.fogFar;
  hemiLight.color.setHex(lighting.hemiSky);
  hemiLight.groundColor.setHex(lighting.hemiGround);
  hemiLight.intensity = lighting.hemiIntensity;
  hemiLight.position.set(...lighting.hemiPosition);
  dirLight.color.setHex(lighting.directionalColor);
  dirLight.intensity = lighting.directionalIntensity;
  dirLight.position.set(...lighting.directionalPosition);
  dirLight.shadow.mapSize.set(lighting.shadowMapSize, lighting.shadowMapSize);
  lampLight.color.setHex(lighting.lampColor);
  lampLight.intensity = lighting.lampIntensity;
  lampLight.position.set(...lighting.lampPosition);
  lampLight.distance = lighting.lampDistance;
  lampLight.decay = lighting.lampDecay;
  toggleLightingBtn.textContent =
    `Lighting: ${lighting.label} (${CONFIG.shortcuts.lighting.toUpperCase()})`;
  toggleLightingBtn.setAttribute('aria-pressed', String(mode === 'evening'));
}

function setModelWireframe(enabled) {
  wireframeEnabled = enabled;
  modelRoot.traverse((object) => {
    if (!object.isMesh) {
      return;
    }

    const materials = Array.isArray(object.material)
      ? object.material
      : [object.material];
    materials.forEach((material) => {
      if (!originalWireframeByMaterial.has(material)) {
        originalWireframeByMaterial.set(material, material.wireframe);
      }
      material.wireframe = enabled || originalWireframeByMaterial.get(material);
    });
  });
  toggleWireframeBtn.textContent =
    `Wireframe: ${enabled ? 'On' : 'Off'} (${CONFIG.shortcuts.wireframe.toUpperCase()})`;
  toggleWireframeBtn.setAttribute('aria-pressed', String(enabled));
}

function toggleLightingMode() {
  const nextMode = lightingMode === 'day' ? 'evening' : 'day';
  applyLightingMode(nextMode);
  setStatus(`${CONFIG.lighting.modes[nextMode].label} lighting`);
}

function toggleWireframeMode() {
  setModelWireframe(!wireframeEnabled);
  setStatus(`Wireframe ${wireframeEnabled ? 'on' : 'off'}`);
}

applyLightingMode(lightingMode);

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

// 4. Procedural bus stop, built on the y=0 platform base.
function createSceneMaterial(color, roughness) {
  return new THREE.MeshStandardMaterial({ color, roughness });
}

function addSceneMesh(parent, geometry, material, position) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(...position);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function addSceneBox(parent, size, position, material) {
  return addSceneMesh(parent, new THREE.BoxGeometry(...size), material, position);
}

function createShelter(parent, platformTop, shelterConfig) {
  const {
    positionXZ,
    width,
    depth,
    postHeight,
    postWidth,
    glassThickness,
    glassHeight,
    glassBottomOffset,
    glassOpacity,
    glassRoughness,
    roofOverhang,
    roofThickness,
  } = shelterConfig;
  const [centerX, centerZ] = positionXZ;
  const postMaterial = createSceneMaterial(
    shelterConfig.postColor,
    shelterConfig.postRoughness
  );
  const roofMaterial = createSceneMaterial(
    shelterConfig.roofColor,
    shelterConfig.roofRoughness
  );
  const glassMaterial = new THREE.MeshStandardMaterial({
    color: shelterConfig.glassColor,
    roughness: glassRoughness,
    transparent: true,
    opacity: glassOpacity,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const postX = width / 2 - postWidth / 2;
  const postZ = depth / 2 - postWidth / 2;
  const postY = platformTop + postHeight / 2;

  for (const xDirection of [-1, 1]) {
    for (const zDirection of [-1, 1]) {
      addSceneBox(
        parent,
        [postWidth, postHeight, postWidth],
        [centerX + xDirection * postX, postY, centerZ + zDirection * postZ],
        postMaterial
      );
    }
  }

  const glassCenterY = platformTop + glassBottomOffset + glassHeight / 2;
  addSceneBox(
    parent,
    [width - postWidth * 2, glassHeight, glassThickness],
    [centerX, glassCenterY, centerZ - depth / 2 + glassThickness / 2],
    glassMaterial
  );
  for (const direction of [-1, 1]) {
    addSceneBox(
      parent,
      [glassThickness, glassHeight, depth - postWidth * 2],
      [
        centerX + direction * (width / 2 - glassThickness / 2),
        glassCenterY,
        centerZ,
      ],
      glassMaterial
    );
  }

  addSceneBox(
    parent,
    [width + roofOverhang * 2, roofThickness, depth + roofOverhang * 2],
    [centerX, platformTop + postHeight + roofThickness / 2, centerZ],
    roofMaterial
  );

  const bench = shelterConfig.bench;
  const benchCenterX = centerX + bench.positionXZ[0];
  const benchCenterZ = centerZ + bench.positionXZ[1];
  const benchMaterial = createSceneMaterial(bench.color, bench.roughness);
  const benchLegMaterial = createSceneMaterial(
    bench.metalColor,
    bench.metalRoughness
  );
  addSceneBox(
    parent,
    [bench.width, bench.seatThickness, bench.depth],
    [benchCenterX, platformTop + bench.seatY, benchCenterZ],
    benchMaterial
  );

  const legCenterY =
    platformTop + bench.seatY - bench.seatThickness / 2 - bench.legHeight / 2;
  const legOffsetX = bench.width / 2 - bench.legWidth / 2;
  for (const direction of [-1, 1]) {
    addSceneBox(
      parent,
      [bench.legWidth, bench.legHeight, bench.legWidth],
      [benchCenterX + direction * legOffsetX, legCenterY, benchCenterZ],
      benchLegMaterial
    );
  }
}

function createBusStopSign(parent, platformTop, signConfig) {
  const [centerX, centerZ] = signConfig.positionXZ;
  const board = signConfig.board;
  const poleMaterial = createSceneMaterial(
    signConfig.poleColor,
    signConfig.poleRoughness
  );
  const boardMaterial = createSceneMaterial(board.color, board.roughness);
  const pole = addSceneMesh(
    parent,
    new THREE.CylinderGeometry(
      signConfig.poleRadius,
      signConfig.poleRadius,
      signConfig.poleHeight,
      signConfig.poleSegments
    ),
    poleMaterial,
    [
      centerX,
      platformTop + signConfig.poleHeight / 2,
      centerZ - signConfig.poleRearOffset,
    ]
  );
  pole.castShadow = true;

  const boardY = platformTop + board.centerHeight;
  addSceneBox(
    parent,
    [board.width, board.height, board.depth],
    [centerX, boardY, centerZ],
    boardMaterial
  );

  const canvas = document.createElement('canvas');
  canvas.width = board.textureWidth;
  canvas.height = board.textureHeight;
  const context = canvas.getContext('2d');
  if (!context) {
    throw new Error('The BUS sign text could not create a 2D canvas context.');
  }

  context.clearRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = `#${board.textColor.toString(16).padStart(6, '0')}`;
  context.font = `${board.fontWeight} ${board.fontSize}px ${board.fontFamily}`;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(board.text, canvas.width / 2, canvas.height / 2);

  const signTexture = new THREE.CanvasTexture(canvas);
  signTexture.colorSpace = THREE.SRGBColorSpace;
  const signTextMaterial = new THREE.MeshBasicMaterial({
    map: signTexture,
    transparent: true,
    side: THREE.DoubleSide,
  });
  addSceneMesh(
    parent,
    new THREE.PlaneGeometry(
      board.width - board.textInset * 2,
      board.height - board.textInset * 2
    ),
    signTextMaterial,
    [centerX, boardY, centerZ + board.depth / 2 + board.textOffset]
  );
}

function createBus(parent, roadTop, busConfig) {
  const [centerX, centerZ] = busConfig.positionXZ;
  const bodyBottom =
    roadTop + busConfig.wheelRadius * 2 - busConfig.bodyBottomOverlap;
  const bodyCenterY = bodyBottom + busConfig.bodyHeight / 2;
  const bodyFrontZ = centerZ + busConfig.length / 2;
  const bodyMaterial = createSceneMaterial(
    busConfig.bodyColor,
    busConfig.bodyRoughness
  );
  const whiteMaterial = createSceneMaterial(
    busConfig.whiteColor,
    busConfig.whiteRoughness
  );
  const chassisMaterial = createSceneMaterial(
    busConfig.chassisColor,
    busConfig.chassisRoughness
  );
  const windowMaterial = createSceneMaterial(
    busConfig.windowColor,
    busConfig.windowRoughness
  );
  const wheelMaterial = createSceneMaterial(
    busConfig.wheelColor,
    busConfig.wheelRoughness
  );
  const hubMaterial = createSceneMaterial(busConfig.hubColor, busConfig.hubRoughness);
  const bumperMaterial = createSceneMaterial(
    busConfig.bumperColor,
    busConfig.bumperRoughness
  );
  const headlightMaterial = createSceneMaterial(
    busConfig.headlightColor,
    busConfig.headlightRoughness
  );

  addSceneBox(
    parent,
    [busConfig.chassisWidth, busConfig.chassisHeight, busConfig.chassisLength],
    [centerX, roadTop + busConfig.chassisCenterAboveRoad, centerZ],
    chassisMaterial
  );
  addSceneBox(
    parent,
    [busConfig.width, busConfig.bodyHeight, busConfig.length],
    [centerX, bodyCenterY, centerZ],
    bodyMaterial
  );

  const lowerBandY = bodyBottom + busConfig.lowerBandHeight / 2;
  const lowerBandLength = busConfig.length - busConfig.lowerBandEndInset * 2;
  const sidePanelX = busConfig.width / 2 + busConfig.sidePanelThickness / 2;
  for (const direction of [-1, 1]) {
    addSceneBox(
      parent,
      [busConfig.sidePanelThickness, busConfig.lowerBandHeight, lowerBandLength],
      [centerX + direction * sidePanelX, lowerBandY, centerZ],
      whiteMaterial
    );
  }

  addSceneBox(
    parent,
    [
      busConfig.frontPanelWidth,
      busConfig.frontPanelHeight,
      busConfig.sidePanelThickness,
    ],
    [
      centerX,
      bodyBottom + busConfig.frontPanelHeight / 2,
      bodyFrontZ + busConfig.sidePanelThickness / 2,
    ],
    whiteMaterial
  );
  addSceneBox(
    parent,
    [
      busConfig.width + busConfig.roofLip * 2,
      busConfig.roofThickness,
      busConfig.length + busConfig.roofLip * 2,
    ],
    [
      centerX,
      bodyBottom + busConfig.bodyHeight + busConfig.roofThickness / 2,
      centerZ,
    ],
    whiteMaterial
  );

  const sideWindowY = bodyBottom + busConfig.sideWindowCenterOffset;
  const windowStart =
    -((busConfig.sideWindowCount - 1) * busConfig.sideWindowSpacing) / 2;
  for (let index = 0; index < busConfig.sideWindowCount; index += 1) {
    const windowZ = centerZ + windowStart + index * busConfig.sideWindowSpacing;
    for (const direction of [-1, 1]) {
      addSceneBox(
        parent,
        [
          busConfig.windowThickness,
          busConfig.sideWindowHeight,
          busConfig.sideWindowLength,
        ],
        [
          centerX + direction * (busConfig.width / 2 + busConfig.windowThickness / 2),
          sideWindowY,
          windowZ,
        ],
        windowMaterial
      );
    }
  }

  addSceneBox(
    parent,
    [
      busConfig.frontWindowWidth,
      busConfig.frontWindowHeight,
      busConfig.windowThickness,
    ],
    [
      centerX,
      bodyBottom + busConfig.frontWindowCenterOffset,
      bodyFrontZ + busConfig.windowThickness / 2,
    ],
    windowMaterial
  );

  const wheelY = roadTop + busConfig.wheelRadius;
  const wheelX = busConfig.width / 2 - busConfig.wheelWidth / 2 + busConfig.wheelProtrusion;
  const wheelZ = busConfig.length / 2 - busConfig.wheelInsetFromEnd;
  for (const xDirection of [-1, 1]) {
    for (const zDirection of [-1, 1]) {
      const position = [
        centerX + xDirection * wheelX,
        wheelY,
        centerZ + zDirection * wheelZ,
      ];
      const wheel = addSceneMesh(
        parent,
        new THREE.CylinderGeometry(
          busConfig.wheelRadius,
          busConfig.wheelRadius,
          busConfig.wheelWidth,
          busConfig.wheelSegments
        ),
        wheelMaterial,
        position
      );
      wheel.rotation.z = Math.PI / 2;
      const hub = addSceneMesh(
        parent,
        new THREE.CylinderGeometry(
          busConfig.hubRadius,
          busConfig.hubRadius,
          busConfig.hubWidth,
          busConfig.wheelSegments
        ),
        hubMaterial,
        position
      );
      hub.rotation.z = Math.PI / 2;
    }
  }

  addSceneBox(
    parent,
    [busConfig.bumperWidth, busConfig.bumperHeight, busConfig.bumperDepth],
    [
      centerX,
      roadTop + busConfig.bumperClearance + busConfig.bumperHeight / 2,
      bodyFrontZ + busConfig.bumperDepth / 2,
    ],
    bumperMaterial
  );

  for (const direction of [-1, 1]) {
    addSceneBox(
      parent,
      [
        busConfig.headlightWidth,
        busConfig.headlightHeight,
        busConfig.headlightDepth,
      ],
      [
        centerX + direction * busConfig.headlightOffsetX,
        bodyBottom + busConfig.headlightCenterAboveBodyBottom,
        bodyFrontZ + busConfig.headlightDepth / 2,
      ],
      headlightMaterial
    );
  }
}

function createProceduralBusStop() {
  const group = new THREE.Group();
  const busStop = CONFIG.model.busStop;
  group.scale.setScalar(busStop.assemblyScale);
  const platform = busStop.platform;
  const platformTop = platform.thickness;
  const platformX = platform.positionXZ[0];
  const platformZ = platform.positionXZ[1];
  const platformMaterial = createSceneMaterial(platform.color, platform.roughness);

  addSceneBox(
    group,
    [platform.width, platform.thickness, platform.depth],
    [platformX, platform.thickness / 2, platformZ],
    platformMaterial
  );

  const curb = busStop.curb;
  const curbMaterial = createSceneMaterial(curb.color, curb.roughness);
  const curbY = platformTop + curb.height / 2;
  addSceneBox(
    group,
    [platform.width, curb.height, curb.width],
    [
      platformX,
      curbY,
      platformZ - platform.depth / 2 + curb.width / 2,
    ],
    curbMaterial
  );
  for (const direction of [-1, 1]) {
    addSceneBox(
      group,
      [curb.width, curb.height, platform.depth - curb.width * 2],
      [
        platformX + direction * (platform.width / 2 - curb.width / 2),
        curbY,
        platformZ,
      ],
      curbMaterial
    );
  }

  const road = busStop.road;
  const roadTop = platformTop + road.thickness;
  addSceneBox(
    group,
    [road.width, road.thickness, road.depth],
    [road.centerXZ[0], platformTop + road.thickness / 2, road.centerXZ[1]],
    createSceneMaterial(road.color, road.roughness)
  );

  createShelter(group, platformTop, busStop.shelter);
  createBusStopSign(group, platformTop, busStop.sign);
  createBus(group, roadTop, busStop.bus);
  return group;
}

const modelRoot = new THREE.Group();
modelRoot.scale.setScalar(CONFIG.model.scale);
modelRoot.position.set(...CONFIG.model.position);
modelRoot.rotation.y = CONFIG.model.rotationY;
scene.add(modelRoot);

const proceduralAssembly = createProceduralBusStop();
modelRoot.add(proceduralAssembly);
setModelWireframe(wireframeEnabled);

function loadConfiguredModel() {
  if (!CONFIG.model.gltfUrl) {
    setStatus('Procedural bus-stop scene active — drag to orbit, scroll to zoom, R to reset');
    return;
  }

  const loader = new GLTFLoader();
  setStatus(`Loading model: ${CONFIG.model.gltfUrl}...`);

  loader.load(
    CONFIG.model.gltfUrl,
    (gltf) => {
      modelRoot.remove(proceduralAssembly);
      const loaded = gltf.scene;
      loaded.traverse((obj) => {
        if (obj.isMesh) {
          obj.castShadow = true;
          obj.receiveShadow = true;
        }
      });
      modelRoot.add(loaded);
      setModelWireframe(wireframeEnabled);
      setStatus('Model loaded — Drag to orbit, scroll to zoom, R to reset');
    },
    undefined,
    (err) => {
      console.error('GLTF load failed, keeping procedural bus-stop scene:', err);
      setStatus('Could not load GLTF — using procedural bus-stop scene');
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
  if (statusEl.textContent !== msg) {
    statusEl.textContent = msg;
  }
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
  if (trackingStatusEl.textContent !== message) {
    trackingStatusEl.textContent = message;
  }
}

function setGestureStatus(message) {
  const status = `Gesture: ${message}`;
  if (gestureStatusEl.textContent !== status) {
    gestureStatusEl.textContent = status;
  }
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

        if (frameGesture.holdGesture === 'fist') {
          setGestureStatus(`Hold fist to reset (${Math.round(frameGesture.holdProgress * 100)}%)`);
        } else if (frameGesture.isFist) {
          setGestureStatus('Fist held — reset complete');
        } else if (frameGesture.holdGesture === 'pinch') {
          setGestureStatus(`Hold pinch to zoom (${Math.round(frameGesture.holdProgress * 100)}%)`);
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
resetBtn.textContent = `Reset View (${CONFIG.shortcuts.reset.toUpperCase()})`;

toggleLightingBtn.addEventListener('click', toggleLightingMode);

toggleWireframeBtn.addEventListener('click', toggleWireframeMode);

toggleTrackingBtn.addEventListener('click', () => {
  if (handTrackerState.isRunning) {
    stopHandTracking();
  } else {
    startHandTracking();
  }
});

stopCameraBtn.addEventListener('click', stopHandTracking);

function setGridVisible(visible) {
  gridHelper.visible = visible;
  toggleGridBtn.textContent =
    `Grid: ${visible ? 'On' : 'Off'} (${CONFIG.shortcuts.grid.toUpperCase()})`;
  toggleGridBtn.setAttribute('aria-pressed', String(visible));
  setStatus(visible ? 'Reference grid shown' : 'Reference grid hidden');
}

toggleGridBtn.addEventListener('click', () => {
  setGridVisible(!gridHelper.visible);
});
toggleGridBtn.textContent =
  `Grid: ${gridHelper.visible ? 'On' : 'Off'} (${CONFIG.shortcuts.grid.toUpperCase()})`;
toggleGridBtn.setAttribute('aria-pressed', String(gridHelper.visible));

window.addEventListener('keydown', (e) => {
  // Avoid hijacking keys when typing inside an input
  const tag = document.activeElement?.tagName;
  if (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    document.activeElement?.isContentEditable
  ) {
    return;
  }

  const key = e.key.toLowerCase();
  if (key === CONFIG.shortcuts.reset) {
    resetCamera();
  } else if (key === CONFIG.shortcuts.lighting) {
    toggleLightingMode();
  } else if (key === CONFIG.shortcuts.grid) {
    setGridVisible(!gridHelper.visible);
  } else if (key === CONFIG.shortcuts.wireframe) {
    toggleWireframeMode();
  } else if (CONFIG.shortcuts.zoomIn.includes(e.key)) {
    camera.position.lerp(controls.target, 0.12);
    controls.update();
  } else if (CONFIG.shortcuts.zoomOut.includes(e.key)) {
    const offset = camera.position.clone().sub(controls.target);
    const nextLen = Math.min(CONFIG.camera.maxDistance, offset.length() * CONFIG.camera.zoomStep);
    offset.setLength(nextLen);
    camera.position.copy(controls.target).add(offset);
    controls.update();
  } else if (e.key === CONFIG.shortcuts.rotateLeft) {
    modelRoot.rotation.y -= CONFIG.camera.rotateStep;
  } else if (e.key === CONFIG.shortcuts.rotateRight) {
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