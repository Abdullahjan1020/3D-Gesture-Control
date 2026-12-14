import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { CONFIG } from './config.js';

const hostEl = document.getElementById('canvas-host');
const statusEl = document.getElementById('status-text');
const resetBtn = document.getElementById('reset-view-btn');
const toggleGridBtn = document.getElementById('toggle-grid-btn');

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
  controls.update();
  setStatus('View reset to default');
}

function setStatus(msg) {
  statusEl.textContent = msg;
}

// 6. UI buttons & keyboard fallback
resetBtn.addEventListener('click', resetCamera);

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