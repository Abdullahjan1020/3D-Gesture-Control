/**
 * Responsibility: assemble and run the 3D Terminal Viewer, UI actions, and gesture controls.
 * Entry points/sections: Three.js scene and bus-stop builders, view/action state handlers,
 * tracking callbacks, UI/keyboard listeners, resize handling, and animate().
 * Connected files: config.js provides settings; handTracker.js provides camera frames;
 * gestureInterpreter.js converts landmarks; index.html supplies controls; style.css styles them.
 */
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
const toggleAccessibilityBtn = document.getElementById('toggle-accessibility-btn');
const assistantMessageEl = document.getElementById('assistant-message');
const assistantTargetEl = document.getElementById('assistant-target');
const assistantDensityEl = document.getElementById('assistant-density');
const gestureIndicatorEl = document.getElementById('gesture-indicator');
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
let highlightedTargetKey = null;
let largeTextEnabled = CONFIG.accessibility.defaultLargeText;
let highContrastEnabled = CONFIG.accessibility.defaultHighContrast;
let wasHandDetected = false;
const actionHistory = [];
const highlightedMaterials = new Map();
const originalWireframeByMaterial = new WeakMap();

/** Keep the preview's aspect ratio aligned with the actual webcam stream. */
videoEl.addEventListener('loadedmetadata', () => {
  cameraPreviewEl.style.aspectRatio = `${videoEl.videoWidth} / ${videoEl.videoHeight}`;
});

// [DEMO: 3D Viewport] Create the Three.js scene, camera, and renderer.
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

// [DEMO: Day/Evening Lighting - L] Configure the scene's natural and lamp lighting.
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

/** Apply a configured day/evening palette to the sky, fog, and all lights. */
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
    `Day / Evening (${CONFIG.shortcuts.lighting.toUpperCase()})`;
  toggleLightingBtn.setAttribute('aria-label', 'Toggle Day / Evening lighting');
  toggleLightingBtn.setAttribute('aria-pressed', String(mode === 'evening'));
}

/** [DEMO: Wireframe - W] Toggle mesh materials while preserving original wireframe flags. */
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

/** [DEMO: Day/Evening Lighting - L] Record undo state and switch between lighting modes. */
function toggleLightingMode() {
  const nextMode = lightingMode === 'day' ? 'evening' : 'day';
  recordActionState();
  applyLightingMode(nextMode);
  const message = `${CONFIG.lighting.modes[nextMode].label} lighting`;
  setStatus(message);
  updateAssistantReply(message, highlightedTargetKey);
  setGestureStatus('Panel action', 'Panel Action');
}

/** [DEMO: Wireframe - W] Record undo state and invert the model wireframe setting. */
function toggleWireframeMode() {
  recordActionState();
  setModelWireframe(!wireframeEnabled);
  setStatus(`Wireframe ${wireframeEnabled ? 'on' : 'off'}`);
  setGestureStatus('Panel action', 'Panel Action');
}

applyLightingMode(lightingMode);

// [DEMO: Grid - G] Add the ground plane and independently toggleable reference grid.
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

// [DEMO: Bus-Stop Meshes] Build the configured shelter, BUS sign, bus, platform, and road.
/** Create the standard material shared by procedural scene meshes. */
function createSceneMaterial(color, roughness) {
  return new THREE.MeshStandardMaterial({ color, roughness });
}

/** Add a positioned mesh with the scene's shadow behavior. */
function addSceneMesh(parent, geometry, material, position) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(...position);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

/** Convenience builder for the box-shaped bus-stop components. */
function addSceneBox(parent, size, position, material) {
  return addSceneMesh(parent, new THREE.BoxGeometry(...size), material, position);
}

/** [DEMO: Bus-Stop Meshes - Shelter] Build shelter frame, glass, roof, and bench. */
function createShelter(assemblyParent, platformTop, shelterConfig) {
  const parent = new THREE.Group();
  assemblyParent.add(parent);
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
  return parent;
}

/** [DEMO: Bus-Stop Meshes - BUS Sign] Build the sign and its canvas-rendered label. */
function createBusStopSign(assemblyParent, platformTop, signConfig) {
  const parent = new THREE.Group();
  assemblyParent.add(parent);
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
  return parent;
}

/** [DEMO: Bus-Stop Meshes - Bus] Assemble body, panels, windows, wheels, and lights. */
function createBus(assemblyParent, roadTop, busConfig) {
  const parent = new THREE.Group();
  assemblyParent.add(parent);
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
  return parent;
}

/** Join the platform, curb, road, shelter, sign, and bus into highlightable groups. */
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

  const shelterGroup = createShelter(group, platformTop, busStop.shelter);
  const busSignGroup = createBusStopSign(group, platformTop, busStop.sign);
  const busGroup = createBus(group, roadTop, busStop.bus);
  return { group, shelterGroup, busSignGroup, busGroup };
}

const modelRoot = new THREE.Group();
modelRoot.scale.setScalar(CONFIG.model.scale);
modelRoot.position.set(...CONFIG.model.position);
modelRoot.rotation.y = CONFIG.model.rotationY;
scene.add(modelRoot);

const proceduralScene = createProceduralBusStop();
const { shelterGroup, busSignGroup, busGroup } = proceduralScene;
const targetGroups = {
  shelter: shelterGroup,
  bus: busGroup,
  sign: busSignGroup,
};
modelRoot.add(proceduralScene.group);
setModelWireframe(wireframeEnabled);

/** Load an optional configured GLTF; leave the procedural scene active on failure. */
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
      modelRoot.remove(proceduralScene.group);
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

// [DEMO: Camera Orbit & Fallbacks] OrbitControls retains mouse, touch, and keyboard navigation.
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(...CONFIG.camera.target);
controls.enableDamping = true;
controls.dampingFactor = CONFIG.camera.dampingFactor;
controls.minDistance = CONFIG.camera.minDistance;
controls.maxDistance = CONFIG.camera.maxDistance;
controls.maxPolarAngle = Math.PI / 2 - 0.03;
controls.update();

/** Apply an exact camera/target pose without residual OrbitControls damping deltas. */
function setCameraPose(position, target) {
  const dampingEnabled = controls.enableDamping;
  controls.enableDamping = false;
  // Clear pending OrbitControls deltas before applying the exact saved pose.
  controls.update();
  camera.position.fromArray(position);
  controls.target.fromArray(target);
  controls.update();
  controls.enableDamping = dampingEnabled;
}

/** Capture the view and scene settings needed by the [DEMO: Highlight & Undo] history. */
function captureActionState() {
  return {
    cameraPosition: camera.position.toArray(),
    controlsTarget: controls.target.toArray(),
    modelPosition: modelRoot.position.toArray(),
    modelScale: modelRoot.scale.toArray(),
    modelRotation: modelRoot.rotation.toArray(),
    lightingMode,
    highlightedTargetKey,
    gridVisible: gridHelper.visible,
    wireframeEnabled,
  };
}

/** Save the current state before a user action, retaining only the configured history. */
function recordActionState() {
  actionHistory.push(captureActionState());
  // Keep undo memory bounded while retaining the newest configured number of actions.
  if (actionHistory.length > CONFIG.assistant.actionHistoryLimit) {
    actionHistory.shift();
  }
}

/** Update the assistant message, selected target, and scene-density readout. */
function updateAssistantReply(message, targetKey = null) {
  const target = targetKey ? CONFIG.assistant.targets[targetKey] : null;
  assistantMessageEl.textContent = message;
  assistantTargetEl.textContent = target ? target.label : 'Bus-stop scene';
  assistantDensityEl.textContent = target
    ? target.densityReadout
    : CONFIG.assistant.sceneDensityReadout;
}

/** Restore original material colors/emissive values and clear the active highlight. */
function restoreHighlight() {
  // Restore each shared material's baseline before discarding its highlight snapshot.
  highlightedMaterials.forEach((original, material) => {
    if (original.emissive && material.emissive) {
      material.emissive.copy(original.emissive);
      material.emissiveIntensity = original.emissiveIntensity;
    }
    if (original.color && material.color) {
      material.color.copy(original.color);
    }
  });
  highlightedMaterials.clear();
  highlightedTargetKey = null;
}

/** [DEMO: Highlight & Undo] Highlight a named shelter, bus, or sign mesh group. */
function highlightTarget(targetKey) {
  const group = targetGroups[targetKey];
  const target = CONFIG.assistant.targets[targetKey];
  if (!group || !target) {
    throw new Error(`Unknown scene highlight target: ${targetKey}`);
  }

  restoreHighlight();
  group.traverse((object) => {
    if (!object.isMesh) {
      return;
    }

    const materials = Array.isArray(object.material)
      ? object.material
      : [object.material];
    materials.forEach((material) => {
      if (!material.emissive && !material.color) {
        return;
      }
      if (!highlightedMaterials.has(material)) {
        highlightedMaterials.set(material, {
          emissive: material.emissive ? material.emissive.clone() : null,
          emissiveIntensity: material.emissiveIntensity,
          color: material.emissive ? null : material.color.clone(),
        });
      }
      if (material.emissive) {
        material.emissive.setHex(CONFIG.assistant.highlightColor);
        material.emissiveIntensity = CONFIG.assistant.highlightIntensity;
      } else {
        material.color.setHex(CONFIG.assistant.highlightColor);
      }
    });
  });
  highlightedTargetKey = targetKey;
}

/** Restore a saved view and scene configuration after undo. */
function restoreActionState(state) {
  setCameraPose(state.cameraPosition, state.controlsTarget);
  modelRoot.position.fromArray(state.modelPosition);
  modelRoot.scale.fromArray(state.modelScale);
  modelRoot.rotation.fromArray(state.modelRotation);
  applyLightingMode(state.lightingMode);
  setGridVisible(state.gridVisible, { record: false, updateStatus: false });
  setModelWireframe(state.wireframeEnabled);
  if (state.highlightedTargetKey) {
    highlightTarget(state.highlightedTargetKey);
  } else {
    restoreHighlight();
  }
  controls.update();
  setStatus('Previous action restored');
  updateAssistantReply('Previous action restored.', highlightedTargetKey);
}

/** [DEMO: Highlight & Undo] Pop and restore the previous user-visible action state. */
function undoLastAction() {
  const previousState = actionHistory.pop();
  if (!previousState) {
    updateAssistantReply(CONFIG.assistant.undoEmptyMessage);
    setStatus(CONFIG.assistant.undoEmptyMessage);
    setGestureStatus('Panel action', 'Panel Action');
    return;
  }
  restoreActionState(previousState);
  setGestureStatus('Panel action', 'Panel Action');
}

/** [DEMO: Fist Reset - R] Restore the default camera/model pose and clear highlight. */
function resetCamera({ recordHistory = true } = {}) {
  if (recordHistory) {
    recordActionState();
  }
  setCameraPose(CONFIG.camera.initialPosition, CONFIG.camera.target);
  modelRoot.position.set(...CONFIG.model.position);
  modelRoot.scale.setScalar(CONFIG.model.scale);
  modelRoot.rotation.set(0, CONFIG.model.rotationY, 0);
  restoreHighlight();
  controls.update();
  setStatus('Camera and model reset to default');
  updateAssistantReply('View reset. Your scene is ready to explore.');
  setGestureStatus('View reset', 'Panel Action');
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

/** Clear landmark strokes when tracking stops, errors, or loses usable video dimensions. */
function clearHandOverlay() {
  handOverlayContext.clearRect(
    0,
    0,
    handOverlayCanvas.width,
    handOverlayCanvas.height
  );
}

/** [DEMO: MediaPipe Preview] Draw the detected hand skeleton over the mirrored video. */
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

/** Present camera/tracker lifecycle status in the live preview panel. */
function setTrackingStatus(message) {
  if (trackingStatusEl.textContent !== message) {
    trackingStatusEl.textContent = message;
  }
}

/** Present the current gesture and its compact indicator to the user. */
function setGestureStatus(message, indicator = 'Idle') {
  const status = `Gesture: ${message}`;
  if (gestureStatusEl.textContent !== status) {
    gestureStatusEl.textContent = status;
  }
  gestureIndicatorEl.textContent = indicator;
}

/** [DEMO: Accessibility Modes] Apply large-text scale and configurable high contrast. */
function applyAccessibilitySettings() {
  const palette = CONFIG.accessibility.highContrastPalette;
  const style = document.documentElement.style;
  const paletteProperties = {
    page: '--hc-page',
    panel: '--hc-panel',
    canvas: '--hc-canvas',
    text: '--hc-text',
    muted: '--hc-muted',
    border: '--hc-border',
    accent: '--hc-accent',
    accentHover: '--hc-accent-hover',
    secondary: '--hc-secondary',
    secondaryHover: '--hc-secondary-hover',
  };
  Object.entries(paletteProperties).forEach(([key, property]) => {
    style.setProperty(property, palette[key]);
  });
  style.setProperty(
    '--text-scale',
    largeTextEnabled ? String(CONFIG.accessibility.largeTextScale) : '1'
  );
  document.body.classList.toggle('high-contrast', highContrastEnabled);
  toggleAccessibilityBtn.textContent =
    `Large Text / High-Contrast: ${largeTextEnabled || highContrastEnabled ? 'On' : 'Off'}`;
  toggleAccessibilityBtn.setAttribute(
    'aria-pressed',
    String(largeTextEnabled || highContrastEnabled)
  );
}

/** Record undo state, highlight the requested mesh group, and refresh assistant feedback. */
function runHighlightAction(targetKey) {
  const target = CONFIG.assistant.targets[targetKey];
  recordActionState();
  highlightTarget(targetKey);
  const message = `${target.label} highlighted. ${target.statusMessage}`;
  updateAssistantReply(message, targetKey);
  setStatus(message);
  setGestureStatus('Panel action', 'Panel Action');
}

/** [DEMO: Pinch Zoom] Convert pinch-frame movement into a distance-clamped camera zoom. */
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

/** Translate camera permission/device failures into actionable panel text. */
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

/** Log a tracking failure with its startup or inference phase for diagnosis. */
function reportTrackingError(error, phase) {
  console.error(`[hand-tracking] ${phase} failed.`, error);
}

/** [DEMO: MediaPipe Worker] Start the camera and route each detected hand frame to gestures. */
async function startHandTracking() {
  if (isTrackingStartup || handTrackerState.isRunning) {
    return;
  }

  isTrackingStartup = true;
  toggleTrackingBtn.disabled = true;
  toggleTrackingBtn.textContent = 'Starting...';
  toggleTrackingBtn.setAttribute('aria-pressed', 'true');
  setTrackingStatus('Camera Starting');

  const result = await initHandTracker(
    handTrackerState,
    videoEl,
    {
      onResults: (trackingResult) => {
        const hasHand = drawHandLandmarks(trackingResult);
        setTrackingStatus(hasHand ? 'Tracking Active' : 'No Hand Detected');
        if (hasHand) {
          wasHandDetected = true;
        } else if (wasHandDetected) {
          wasHandDetected = false;
          updateAssistantReply(CONFIG.assistant.trackingLostMessage);
        }

        if (!CONFIG.gestures.enabled) {
          setGestureStatus('Ready', 'Idle');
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
          setGestureStatus(
            `Hold fist to reset (${Math.round(frameGesture.holdProgress * 100)}%)`,
            'Hold Reset'
          );
        } else if (frameGesture.isFist) {
          setGestureStatus('Fist held — reset complete', 'Hold Reset');
        } else if (frameGesture.holdGesture === 'pinch') {
          setGestureStatus(
            `Hold pinch to zoom (${Math.round(frameGesture.holdProgress * 100)}%)`,
            'Pinch Zoom'
          );
        } else if (frameGesture.isPinching) {
          setGestureStatus('Pinch Zoom', 'Pinch Zoom');
        } else if (frameGesture.hasHand) {
          setGestureStatus('Rotate', 'Rotate');
        } else {
          setGestureStatus('Ready', 'Idle');
        }
      },
      onError: (error) => {
        reportTrackingError(error, handTrackerState.errorPhase || 'detection');
        clearHandOverlay();
        evaluateHandMovement(null, gestureState);
        wasHandDetected = false;
        updateAssistantReply(CONFIG.assistant.trackingLostMessage);
        setGestureStatus('Ready', 'Idle');
        toggleTrackingBtn.textContent = 'Retry Hand Tracking';
        toggleTrackingBtn.setAttribute('aria-pressed', 'false');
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
    toggleTrackingBtn.setAttribute('aria-pressed', 'true');
    stopCameraBtn.hidden = true;
    setTrackingStatus('Tracking Active — show one hand to the camera');
  } else {
    clearHandOverlay();
    toggleTrackingBtn.setAttribute('aria-pressed', 'false');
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

/** [DEMO: Camera Off] Stop tracking, reset temporal gesture state, and restore fallbacks. */
function stopHandTracking() {
  stopHandTracker(handTrackerState);
  clearHandOverlay();
  evaluateHandMovement(null, gestureState);
  wasHandDetected = false;
  setGestureStatus('Ready', 'Idle');
  toggleTrackingBtn.textContent = 'Start Hand Tracking';
  toggleTrackingBtn.setAttribute('aria-pressed', 'false');
  stopCameraBtn.hidden = true;
  setTrackingStatus('Camera is off — Mouse/Keyboard Active');
}

// [DEMO: UI Actions & Keyboard Fallbacks] Wire panel buttons and documented shortcuts.
/** Button click resets the view; the same action is available through the R shortcut. */
resetBtn.addEventListener('click', resetCamera);
resetBtn.textContent = `Reset View (${CONFIG.shortcuts.reset.toUpperCase()})`;

/** [DEMO: Day/Evening Lighting - L] Panel equivalent of the L keyboard shortcut. */
toggleLightingBtn.addEventListener('click', toggleLightingMode);

/** [DEMO: Wireframe - W] Panel equivalent of the W keyboard shortcut. */
toggleWireframeBtn.addEventListener('click', toggleWireframeMode);

/** Start or stop webcam tracking while leaving mouse/keyboard controls available. */
toggleTrackingBtn.addEventListener('click', () => {
  if (handTrackerState.isRunning) {
    stopHandTracking();
  } else {
    startHandTracking();
  }
});

/** Explicitly release webcam tracks and stop the tracking worker. */
stopCameraBtn.addEventListener('click', stopHandTracking);

/** [DEMO: Grid - G] Synchronize grid visibility, button state, and optional undo history. */
function setGridVisible(visible, options = {}) {
  if (options.record !== false) {
    recordActionState();
  }
  gridHelper.visible = visible;
  toggleGridBtn.textContent =
    `Grid: ${visible ? 'On' : 'Off'} (${CONFIG.shortcuts.grid.toUpperCase()})`;
  toggleGridBtn.setAttribute('aria-pressed', String(visible));
  if (options.updateStatus !== false) {
    setStatus(visible ? 'Reference grid shown' : 'Reference grid hidden');
    setGestureStatus('Panel action', 'Panel Action');
  }
}

/** Toggle the reference grid from its panel button. */
toggleGridBtn.addEventListener('click', () => {
  setGridVisible(!gridHelper.visible);
});
toggleGridBtn.textContent =
  `Grid: ${gridHelper.visible ? 'On' : 'Off'} (${CONFIG.shortcuts.grid.toUpperCase()})`;
toggleGridBtn.setAttribute('aria-pressed', String(gridHelper.visible));
toggleGridBtn.setAttribute('aria-label', 'Toggle reference grid');
toggleWireframeBtn.setAttribute('aria-label', 'Toggle wireframe view');
toggleTrackingBtn.setAttribute('aria-pressed', 'false');
toggleTrackingBtn.setAttribute('aria-label', 'Start or stop hand tracking');
stopCameraBtn.setAttribute('aria-label', 'Turn camera off');
resetBtn.setAttribute('aria-label', 'Reset camera and scene view');

/** [DEMO: Highlight & Undo] Panel action for the shelter group. */
document.getElementById('highlight-shelter-btn').addEventListener('click', () => {
  runHighlightAction('shelter');
});
/** [DEMO: Highlight & Undo] Panel action for the bus group. */
document.getElementById('highlight-bus-btn').addEventListener('click', () => {
  runHighlightAction('bus');
});
/** [DEMO: Highlight & Undo] Panel action for the BUS sign group. */
document.getElementById('highlight-sign-btn').addEventListener('click', () => {
  runHighlightAction('sign');
});
/** Refresh assistant status for the current target, or the full scene if none is selected. */
document.getElementById('check-status-btn').addEventListener('click', () => {
  const target = highlightedTargetKey
    ? CONFIG.assistant.targets[highlightedTargetKey]
    : null;
  const message = target
    ? target.statusMessage
    : CONFIG.assistant.defaultMessage;
  updateAssistantReply(message, highlightedTargetKey);
  setStatus(message);
  setGestureStatus('Panel action', 'Panel Action');
});
/** [DEMO: Highlight & Undo] Restore the latest saved scene/view state. */
document.getElementById('undo-action-btn').addEventListener('click', undoLastAction);
/** [DEMO: Accessibility Modes] Toggle large text and high-contrast palette together. */
toggleAccessibilityBtn.addEventListener('click', () => {
  const enabled = !(largeTextEnabled || highContrastEnabled);
  largeTextEnabled = enabled;
  highContrastEnabled = enabled;
  applyAccessibilitySettings();
  setGestureStatus('Panel action', 'Panel Action');
});
updateAssistantReply(CONFIG.assistant.defaultMessage);
applyAccessibilitySettings();

/** [DEMO: L/G/W/R Shortcuts] Keep keyboard controls as a fallback to gesture and UI input. */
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

// [DEMO: Responsive Viewport] Keep camera projection and renderer dimensions in sync.
/** Resize the renderer and perspective camera to match the viewport host. */
window.addEventListener('resize', () => {
  const width = hostEl.clientWidth;
  const height = Math.max(hostEl.clientHeight, 1);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  renderer.setSize(width, height);
});

// [DEMO: Render Loop] Update controls and draw the active Three.js scene each frame.
/** Request the next frame, update damped controls, and render the scene. */
function animate() {
  requestAnimationFrame(animate);
  controls.update();
  renderer.render(scene, camera);
}

animate();

if (CONFIG.handTracking.enabledByDefault) {
  startHandTracking();
}