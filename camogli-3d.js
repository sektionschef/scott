import "./seed.js";
import * as THREE from "./vendor/three/three.module.js";
import { OrbitControls } from "./vendor/three/examples/jsm/controls/OrbitControls.js";
import * as CANNON from "./vendor/cannon-es/cannon-es.js";
import {
  Artwork,
  buildPaperBackground,
  buildPaperTextureOverlay,
  defaultShadowHatching,
  EXPORT_BACKGROUND_COLOR,
  EXPORT_FRAME_COLOR,
  faceSideId,
  resolvePaperColor,
  SHADOW_LOOKS,
  SHADOW_STYLES,
  shadowSideId,
  STANDARD_PAPER,
} from "./artwork.js";
import {
  buildFaceBrightnessNormalization,
  createDefaultBrightnessProfile,
  faceStudioBrightness,
  normalizeFaceBrightness,
  profileBinIndexFromBrightness,
  STANDARD_HATCHING,
  studioDefaultHatchMode,
  studioDefaultSpacingForBrightness,
} from "./hatching.js";
import { clamp01, sanitizeHexColor, sanitizeIntegerSeed, sanitizeSvgColor } from "./drawingUtils.js";

// Match legacy debug runtime randomness: gaussianRand() uses Math.random internally.
Math.random = Seed.rand;

const container = document.getElementById("app");
const statusNode = document.getElementById("status");
const resetButton = document.getElementById("resetButton");
const focusButton = document.getElementById("focusButton");
const saveViewButton = document.getElementById("saveViewButton");
const toggleWallsButton = document.getElementById("toggleWallsButton");
const exportSvgButton = document.getElementById("exportSvgButton");
const exportGrayscaleSvgButton = document.getElementById("exportGrayscaleSvgButton");
const exportNoShadowSvgButton = document.getElementById("exportNoShadowSvgButton");
const saveLayoutButton = document.getElementById("saveLayoutButton");
const restoreLayoutButton = document.getElementById("restoreLayoutButton");
const resetStateButton = document.getElementById("resetStateButton");
const shadowColorToggle = document.getElementById("shadowColorToggle");
const searchParams = new URLSearchParams(window.location.search);
const runtimeConfig = (typeof window !== "undefined" && window.CAMOGLI_RUNTIME_CONFIG)
  ? window.CAMOGLI_RUNTIME_CONFIG
  : {};
// Release mode renders one final, hash-determined artwork without the studio UI.
const RELEASE_MODE = searchParams.get("release") === "1" || runtimeConfig.releaseMode === true;
const RELEASE_AUTO_FINALIZE = RELEASE_MODE
  && searchParams.get("autoFinalize") !== "0"
  && runtimeConfig.autoFinalize !== false;
const CUBE_COUNT_MIN = 6;
const CUBE_COUNT_MAX = 80;
const DEFAULT_CUBE_COUNT = 30;
if (RELEASE_AUTO_FINALIZE) {
  // Art Blocks waits for $renderPreview() instead of a fixed render delay.
  window.$useRenderPreview = true;
}
const DEBUG_SVG_HATCHING_LAB = searchParams.get("debugSvgHatching") === "1" || searchParams.get("debug") === "svgHatching";

function resolveCubeCount() {
  const urlValue = RELEASE_MODE ? searchParams.get("cubeCount") : null;
  // Number(null) is 0, so a missing parameter must not reach Number().
  const urlParam = urlValue === null ? Number.NaN : Number(urlValue);
  const raw = Number.isFinite(urlParam) ? urlParam : DEFAULT_CUBE_COUNT;
  const rounded = Math.round(raw);
  return Math.min(CUBE_COUNT_MAX, Math.max(CUBE_COUNT_MIN, rounded));
}

function readNumberParam(key, fallback, min = -Infinity, max = Infinity) {
  const raw = searchParams.get(key);
  // Number(null) is 0, so a missing parameter must not reach Number().
  const value = raw === null ? Number.NaN : Number(raw);
  if (!Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, value));
}

const SCENE_LAYOUT_STORAGE_KEY = "camogli3d.settledLayout.v1";
const HATCH_BRIGHTNESS_PROFILE_STORAGE_KEY = "camogli3d.hatchingBrightnessProfiles.v1";
const RESET_STATE_STORAGE_KEYS = [
  "camogli3d.settledLayout.v1",
  "camogli3d.hatchingBrightnessProfiles.v1",
  "camogli3d.exportStudio.namedPresets.v1",
  "camogli3d.defaultView",
  "paperBackgroundDebugPreset.v1",
];
let pendingLayoutRestore = false;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xffffff);

const CANVAS_ASPECT = 16 / 9;
// Release mode renders and exports at this fixed size, whatever the window or
// device pixel ratio, so a hash gives the same artwork on every screen. The
// page only scales the result for display.
const RELEASE_RENDER_WIDTH = 1600;
const RELEASE_RENDER_HEIGHT = 900;
const CANVAS_MARGIN_PX = 24;

function computeCanvasFrame() {
  if (RELEASE_MODE) {
    return { width: RELEASE_RENDER_WIDTH, height: RELEASE_RENDER_HEIGHT };
  }
  // Size to the #app pane (left column), not the full viewport
  const appEl = container; // container === document.getElementById("app")
  const paneWidth = Math.max(1, appEl.clientWidth || window.innerWidth - 340);
  const paneHeight = Math.max(1, appEl.clientHeight || window.innerHeight);
  let width = paneWidth;
  let height = Math.round(width / CANVAS_ASPECT);
  if (height > paneHeight) {
    height = paneHeight;
    width = Math.round(height * CANVAS_ASPECT);
  }
  return {
    width: Math.max(1, width),
    height: Math.max(1, height),
  };
}

const camera = new THREE.PerspectiveCamera(42, CANVAS_ASPECT, 0.1, 120);
camera.position.set(11, 9.5, 13);

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
renderer.setPixelRatio(RELEASE_MODE ? 1 : Math.min(window.devicePixelRatio || 1, 2));
{
  const initialFrame = computeCanvasFrame();
  setRendererSize(initialFrame);
}
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
container.style.position = "relative";
renderer.domElement.style.position = "relative";
renderer.domElement.style.zIndex = "1";
container.appendChild(renderer.domElement);

// Studio: the canvas is sized to the pane in CSS pixels. Release: the drawing
// buffer keeps the fixed release size and CSS scales it to fit the pane.
function setRendererSize(frame) {
  if (!RELEASE_MODE) {
    renderer.setSize(frame.width, frame.height);
    return;
  }
  renderer.setSize(frame.width, frame.height, false);
  renderer.domElement.style.width = "100%";
  renderer.domElement.style.height = "100%";
  renderer.domElement.style.objectFit = "contain";
}

// Size used for SVG export and screen projection.
function getExportFrameSize() {
  if (RELEASE_MODE) {
    return { width: RELEASE_RENDER_WIDTH, height: RELEASE_RENDER_HEIGHT };
  }
  return {
    width: Math.max(640, Math.round(renderer.domElement.clientWidth || window.innerWidth || 1600)),
    height: Math.max(360, Math.round(renderer.domElement.clientHeight || window.innerHeight || 900)),
  };
}

const livePaperOverlaySvg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
livePaperOverlaySvg.setAttribute("aria-hidden", "true");
livePaperOverlaySvg.style.position = "absolute";
livePaperOverlaySvg.style.left = "50%";
livePaperOverlaySvg.style.top = "50%";
livePaperOverlaySvg.style.transform = "translate(-50%, -50%)";
livePaperOverlaySvg.style.pointerEvents = "none";
livePaperOverlaySvg.style.zIndex = "2";
livePaperOverlaySvg.style.opacity = "1";
if (RELEASE_MODE) {
  // Scale with the canvas instead of using the fixed pixel size.
  livePaperOverlaySvg.style.width = "100%";
  livePaperOverlaySvg.style.height = "100%";
}
container.appendChild(livePaperOverlaySvg);

let studioActive = false;
let studioGeneration = 0;

function ensureLivePaperOverlayAttached() {
  if (!container.contains(livePaperOverlaySvg)) {
    container.appendChild(livePaperOverlaySvg);
  }
}

function renderLivePaperOverlay(frame = null) {
  if (studioActive) {
    livePaperOverlaySvg.style.display = "none";
    return;
  }
  ensureLivePaperOverlayAttached();
  const nextFrame = frame || computeCanvasFrame();
  const paperBackground = buildPaperBackground(nextFrame.width, nextFrame.height, readLivePaperOptions());
  const paperTopOverlay = buildPaperTextureOverlay(paperBackground.content, paperBackground.defs);
  livePaperOverlaySvg.style.display = paperTopOverlay ? "block" : "none";
  livePaperOverlaySvg.setAttribute("viewBox", `0 0 ${nextFrame.width} ${nextFrame.height}`);
  livePaperOverlaySvg.setAttribute("width", String(nextFrame.width));
  livePaperOverlaySvg.setAttribute("height", String(nextFrame.height));
  livePaperOverlaySvg.innerHTML = `<defs>${paperBackground.defs}</defs>${paperTopOverlay}`;
}

function applyCanvasFrame() {
  if (studioActive) return;
  const frame = computeCanvasFrame();
  camera.aspect = CANVAS_ASPECT;
  camera.updateProjectionMatrix();
  setRendererSize(frame);
  renderLivePaperOverlay(frame);
  renderer.render(scene, camera);
}

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.target.set(0, 1.9, 0);
controls.minDistance = 5;
controls.maxDistance = 26;
controls.maxPolarAngle = Math.PI * 0.495;
// A collector dragging the live view must not change the composition.
controls.enabled = !RELEASE_MODE;
controls.update();

// Rembrandt: minimal ambient so shadows go deep
const ambient = new THREE.AmbientLight(0xffffff, 0.28);
scene.add(ambient);

// Key light: warm, steep (70°), offset 30° to the left — one face blazing
const keyLight = new THREE.DirectionalLight(0xffffff, 4.2);
keyLight.position.set(-5, 18, 6);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(2048, 2048);
keyLight.shadow.camera.left = -16;
keyLight.shadow.camera.right = 16;
keyLight.shadow.camera.top = 16;
keyLight.shadow.camera.bottom = -16;
keyLight.shadow.camera.near = 0.5;
keyLight.shadow.camera.far = 40;
scene.add(keyLight);

// Fill: very cool, very dim — just enough to reveal shadow-side form
const fillLight = new THREE.DirectionalLight(0xffffff, 0.18);
fillLight.position.set(10, 6, -8);
scene.add(fillLight);

// Rim: faint warm edge light from behind to silhouette the tower
const rimLight = new THREE.DirectionalLight(0xffffff, 0.32);
rimLight.position.set(2, 4, -14);
scene.add(rimLight);

const world = new CANNON.World();
world.gravity.set(0, -9.82, 0);
world.broadphase = new CANNON.NaiveBroadphase();
world.allowSleep = true;
world.solver.iterations = 12;
world.defaultContactMaterial.friction = 0.88;
world.defaultContactMaterial.restitution = 0.01;

const materials = {
  ground: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.98, metalness: 0.0 }),
  cube: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, metalness: 0.0 }),
  cubeDark: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, metalness: 0.0 }),
  cubeLight: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, metalness: 0.0 }),
  wall: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.98, metalness: 0.01 }),
};

function applyLivePaperMaterialColors() {
  const base = new THREE.Color(resolvePaperColor(readLivePaperOptions(), "#d8d6ce"));
  const darker = base.clone().offsetHSL(0, 0, -0.08);
  const lighter = base.clone().offsetHSL(0, 0, 0.04);
  materials.ground.color.copy(base);
  materials.cube.color.copy(base);
  materials.cubeDark.color.copy(darker);
  materials.cubeLight.color.copy(lighter);
  materials.wall.color.copy(base);
}

const sceneObjects = [];
const cubeObjects = [];
const wallMeshes = [];
const wallOutlineMeshes = [];
let animationFrameId = 0;
let settledSeconds = 0;
let freezeFrame = false;
let physicsStartedAt = performance.now();
let simulationStartedAt = performance.now();
let freezeTimeoutId = 0;
const spawnTimeoutIds = [];
let spawnedCount = 0;
let spawnComplete = false;
let wallsDebugVisible = false;
const CUBE_COUNT = resolveCubeCount();
if (RELEASE_MODE) {
  Seed.setFeatures({
    "Cube Count": CUBE_COUNT,
  });
}
const CONTAINER_SIZE = 4.8;
const WALL_HEIGHT = 11;
const WALL_THICKNESS = 0.8;
const SPAWN_INSET = 2.05;
const SPAWN_BASE_Y = 3.2;
const SPAWN_Y_STEP = 0.2;
const DROP_DELAY_MS = 110;
// Release mode advances physics on a fixed step counter instead of wall-clock
// time, so the settled layout depends only on the hash and not on frame rate,
// timer jitter or how fast the device renders.
const RELEASE_FIXED_STEP = 1 / 60;
const RELEASE_SPAWN_INTERVAL_STEPS = Math.round(DROP_DELAY_MS / 1000 / RELEASE_FIXED_STEP);
const RELEASE_MAX_STEPS_PER_FRAME = 12;
const SIMULATION_TIME_LIMIT_SECONDS = 18;
let releaseStepCount = 0;
const VIEW_STORAGE_KEY = "camogli3d.defaultView";
const FALLBACK_VIEW = {
  camera: { x: 11, y: 9.5, z: 13 },
  target: { x: 0, y: 1.5, z: 0.2 },
};
const SHADOW_PLANE_Y = 0;
const FLOOR_HALF_SIZE = { x: 14, z: 14 };
const CUBE_LOCAL_VERTICES = [
  new THREE.Vector3(-0.5, -0.5, -0.5),
  new THREE.Vector3(0.5, -0.5, -0.5),
  new THREE.Vector3(0.5, 0.5, -0.5),
  new THREE.Vector3(-0.5, 0.5, -0.5),
  new THREE.Vector3(-0.5, -0.5, 0.5),
  new THREE.Vector3(0.5, -0.5, 0.5),
  new THREE.Vector3(0.5, 0.5, 0.5),
  new THREE.Vector3(-0.5, 0.5, 0.5),
];
const CUBE_FACE_DEFS = [
  { name: "front", indices: [4, 5, 6, 7], normal: new THREE.Vector3(0, 0, 1) },
  { name: "back", indices: [1, 0, 3, 2], normal: new THREE.Vector3(0, 0, -1) },
  { name: "right", indices: [5, 1, 2, 6], normal: new THREE.Vector3(1, 0, 0) },
  { name: "left", indices: [0, 4, 7, 3], normal: new THREE.Vector3(-1, 0, 0) },
  { name: "top", indices: [7, 6, 2, 3], normal: new THREE.Vector3(0, 1, 0) },
  { name: "bottom", indices: [0, 1, 5, 4], normal: new THREE.Vector3(0, -1, 0) },
];
const CUBE_EDGE_PAIRS = [
  [0, 1], [1, 2], [2, 3], [3, 0],
  [4, 5], [5, 6], [6, 7], [7, 4],
  [0, 4], [1, 5], [2, 6], [3, 7],
];

controls.addEventListener("change", () => {
  renderer.render(scene, camera);
});

function disposeObject(object) {
  scene.remove(object.mesh);
  world.removeBody(object.body);
  if (object.mesh.geometry) {
    object.mesh.geometry.dispose();
  }
}

function makeGround() {
  const groundShape = new CANNON.Box(new CANNON.Vec3(FLOOR_HALF_SIZE.x, 0.5, FLOOR_HALF_SIZE.z));
  const groundBody = new CANNON.Body({ mass: 0, material: new CANNON.Material("ground") });
  groundBody.addShape(groundShape);
  groundBody.position.set(0, -0.5, 0);
  world.addBody(groundBody);

  const groundMesh = new THREE.Mesh(new THREE.BoxGeometry(FLOOR_HALF_SIZE.x * 2, 1, FLOOR_HALF_SIZE.z * 2), materials.ground);
  groundMesh.receiveShadow = true;
  groundMesh.position.copy(groundBody.position);
  scene.add(groundMesh);
  sceneObjects.push({ body: groundBody, mesh: groundMesh });

  const grid = new THREE.GridHelper(28, 28, 0xffffff, 0xffffff);
  grid.position.y = 0.01;
  grid.material.opacity = 0.05;
  grid.material.transparent = true;
  scene.add(grid);
  sceneObjects.push({ body: null, mesh: grid });

  return { groundBody, groundMesh };
}

function addStaticBox(size, position, material) {
  const body = new CANNON.Body({ mass: 0, material: new CANNON.Material("wall") });
  body.addShape(new CANNON.Box(new CANNON.Vec3(size.x / 2, size.y / 2, size.z / 2)));
  body.position.set(position.x, position.y, position.z);
  world.addBody(body);

  const mesh = new THREE.Mesh(new THREE.BoxGeometry(size.x, size.y, size.z), material);
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  mesh.position.copy(body.position);
  mesh.visible = false;
  scene.add(mesh);
  sceneObjects.push({ body, mesh });
  wallMeshes.push(mesh);

  const edgeGeom = new THREE.EdgesGeometry(new THREE.BoxGeometry(size.x, size.y, size.z));
  const edgeMat = new THREE.LineBasicMaterial({ color: 0xf6d7a3, transparent: true, opacity: 0.65 });
  const outline = new THREE.LineSegments(edgeGeom, edgeMat);
  outline.position.copy(body.position);
  outline.visible = false;
  scene.add(outline);
  sceneObjects.push({ body: null, mesh: outline });
  wallOutlineMeshes.push(outline);
}

function setWallsVisible(visible) {
  for (const mesh of wallMeshes) {
    mesh.visible = visible;
  }
}

function setWallDebugVisible(visible) {
  wallsDebugVisible = visible;
  setWallsVisible(false);
  for (const outline of wallOutlineMeshes) {
    outline.visible = visible;
  }
  if (toggleWallsButton) {
    toggleWallsButton.textContent = visible ? "Hide outlines" : "Show outlines";
  }
  renderer.render(scene, camera);
}

function makeContainerWalls() {
  const half = CONTAINER_SIZE / 2;
  const y = WALL_HEIGHT / 2;

  addStaticBox(
    { x: CONTAINER_SIZE + WALL_THICKNESS * 2, y: WALL_HEIGHT, z: WALL_THICKNESS },
    { x: 0, y, z: half + WALL_THICKNESS / 2 },
    materials.wall
  );
  addStaticBox(
    { x: CONTAINER_SIZE + WALL_THICKNESS * 2, y: WALL_HEIGHT, z: WALL_THICKNESS },
    { x: 0, y, z: -half - WALL_THICKNESS / 2 },
    materials.wall
  );
  addStaticBox(
    { x: WALL_THICKNESS, y: WALL_HEIGHT, z: CONTAINER_SIZE },
    { x: half + WALL_THICKNESS / 2, y, z: 0 },
    materials.wall
  );
  addStaticBox(
    { x: WALL_THICKNESS, y: WALL_HEIGHT, z: CONTAINER_SIZE },
    { x: -half - WALL_THICKNESS / 2, y, z: 0 },
    materials.wall
  );
}

function makeCube(index) {
  const edge = 0.84 + ((index % 3) * 0.1);
  const spawnHalf = Math.max(0.34, (CONTAINER_SIZE / 2) - SPAWN_INSET);
  const ringAngle = index * 2.399963229728653;
  const ringRadius = ((index % 5) / 4) * spawnHalf;
  const body = new CANNON.Body({ mass: 1.4, material: new CANNON.Material("cube") });
  body.addShape(new CANNON.Box(new CANNON.Vec3(edge / 2, edge / 2, edge / 2)));
  body.position.set(
    Math.cos(ringAngle) * ringRadius,
    SPAWN_BASE_Y + index * SPAWN_Y_STEP,
    Math.sin(ringAngle) * ringRadius
  );
  body.quaternion.setFromEuler(
    (Math.random() - 0.5) * Math.PI * 0.05,
    Math.random() * Math.PI * 2,
    (Math.random() - 0.5) * Math.PI * 0.05
  );
  body.linearDamping = 0.34;
  body.angularDamping = 0.48;
  body.allowSleep = true;
  body.sleepSpeedLimit = 0.18;
  body.sleepTimeLimit = 0.55;
  body.sleep();
  body.wakeUp();
  world.addBody(body);

  const palette = [materials.cube, materials.cubeDark, materials.cubeLight];
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(edge, edge, edge),
    palette[index % palette.length]
  );
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  scene.add(mesh);

  cubeObjects.push({ body, mesh, edge });
  sceneObjects.push({ body, mesh });
}

function buildScene() {
  applyLivePaperMaterialColors();
  window.clearTimeout(freezeTimeoutId);
  while (spawnTimeoutIds.length > 0) {
    window.clearTimeout(spawnTimeoutIds.pop());
  }
  for (let i = 0; i < sceneObjects.length; i += 1) {
    const object = sceneObjects[i];
    scene.remove(object.mesh);
    if (object.body) {
      world.removeBody(object.body);
    }
    if (object.mesh.geometry) {
      object.mesh.geometry.dispose();
    }
  }
  sceneObjects.length = 0;
  cubeObjects.length = 0;
  wallMeshes.length = 0;
  wallOutlineMeshes.length = 0;
  spawnedCount = 0;
  spawnComplete = false;
  pendingLayoutRestore = false;
  finalArtRendered = false;

  makeGround();
  makeContainerWalls();
  setWallDebugVisible(false);

  releaseStepCount = 0;
  for (let i = 0; i < CUBE_COUNT && !RELEASE_MODE; i += 1) {
    const timeoutId = window.setTimeout(() => {
      makeCube(i);
      spawnedCount += 1;
      if (spawnedCount >= CUBE_COUNT) {
        spawnComplete = true;
      }
    }, i * DROP_DELAY_MS);
    spawnTimeoutIds.push(timeoutId);
  }

  settledSeconds = 0;
  freezeFrame = false;
  physicsStartedAt = performance.now();
  simulationStartedAt = performance.now();
  renderLivePaperOverlay();
  freezeTimeoutId = window.setTimeout(() => {
    if (!freezeFrame && !RELEASE_MODE) {
      freezeFrame = true;
      setWallsVisible(false);
      updateStatus("Frozen frame", "Time limit reached; composition locked.");
      renderer.render(scene, camera);
      finalizeReleaseArtwork("time limit");
    }
  }, SIMULATION_TIME_LIMIT_SECONDS * 1000);
  updateStatus("Running physics", `${CUBE_COUNT} cubes still moving.`);
}

function updateStatus(state, detail) {
  if (!statusNode) return;
  statusNode.innerHTML = `<strong>${state}</strong>${detail ? ` - ${detail}` : ""}`;
}

function syncBodies() {
  for (const object of cubeObjects) {
    object.mesh.position.copy(object.body.position);
    object.mesh.quaternion.copy(object.body.quaternion);
  }
}

function allCubesSleeping() {
  if (!spawnComplete || cubeObjects.length < CUBE_COUNT) {
    return false;
  }
  return cubeObjects.every((object) => {
    const body = object.body;
    const linearSpeed = body.velocity.lengthSquared();
    const angularSpeed = body.angularVelocity.lengthSquared();
    const lowMotion = linearSpeed < 0.025 && angularSpeed < 0.02;
    return body.sleepState === CANNON.Body.SLEEPING || lowMotion;
  });
}

function snapshotCurrentCubeLayout() {
  return cubeObjects.map((object, index) => ({
    index,
    edge: object.edge,
    position: {
      x: object.body.position.x,
      y: object.body.position.y,
      z: object.body.position.z,
    },
    quaternion: {
      x: object.body.quaternion.x,
      y: object.body.quaternion.y,
      z: object.body.quaternion.z,
      w: object.body.quaternion.w,
    },
  }));
}

function saveSettledLayout() {
  if (cubeObjects.length < CUBE_COUNT) {
    updateStatus("Save blocked", `Wait for full spawn (${cubeObjects.length}/${CUBE_COUNT}).`);
    return;
  }
  try {
    const payload = {
      savedAt: new Date().toISOString(),
      view: getCurrentView(),
      cubes: snapshotCurrentCubeLayout(),
    };
    window.localStorage.setItem(SCENE_LAYOUT_STORAGE_KEY, JSON.stringify(payload));
    updateStatus("Layout saved", `${payload.cubes.length} cubes stored for restore.`);
  } catch (_error) {
    updateStatus("Save failed", "Could not write layout to local storage.");
  }
}

function applySettledLayout(layoutPayload) {
  if (!layoutPayload?.cubes || cubeObjects.length < CUBE_COUNT) {
    return false;
  }
  const cubes = layoutPayload.cubes;
  if (!Array.isArray(cubes) || cubes.length !== cubeObjects.length) {
    return false;
  }
  for (let i = 0; i < cubeObjects.length; i += 1) {
    const object = cubeObjects[i];
    const saved = cubes[i];
    if (!saved?.position || !saved?.quaternion) {
      return false;
    }
    object.body.position.set(saved.position.x, saved.position.y, saved.position.z);
    object.body.quaternion.set(saved.quaternion.x, saved.quaternion.y, saved.quaternion.z, saved.quaternion.w);
    object.body.velocity.set(0, 0, 0);
    object.body.angularVelocity.set(0, 0, 0);
    object.body.sleep();
    object.mesh.position.copy(object.body.position);
    object.mesh.quaternion.copy(object.body.quaternion);
  }
  if (layoutPayload.view) {
    applyView(layoutPayload.view);
  }
  settledSeconds = 2;
  freezeFrame = true;
  setWallDebugVisible(false);
  renderer.render(scene, camera);
  return true;
}

function restoreSettledLayout() {
  let payload = null;
  try {
    const raw = window.localStorage.getItem(SCENE_LAYOUT_STORAGE_KEY);
    payload = raw ? JSON.parse(raw) : null;
  } catch (_error) {
    payload = null;
  }
  if (!payload) {
    updateStatus("No saved layout", "Save a settled layout first.");
    return;
  }
  if (cubeObjects.length < CUBE_COUNT || !spawnComplete) {
    pendingLayoutRestore = true;
    updateStatus("Restore queued", "Will apply layout once all cubes are spawned.");
    return;
  }
  const ok = applySettledLayout(payload);
  if (ok) {
    pendingLayoutRestore = false;
    updateStatus("Layout restored", "Scene frozen; tweak params and export variants.");
  } else {
    updateStatus("Restore failed", "Saved layout is incompatible with current scene.");
  }
}

function stepPhysics(deltaSeconds) {
  world.step(1 / 60, deltaSeconds, 3);
  syncBodies();
}

// One deterministic simulation tick: release the cubes that are due at this
// step, then advance the world by exactly one fixed step.
function stepReleasePhysics() {
  while (spawnedCount < CUBE_COUNT && releaseStepCount >= spawnedCount * RELEASE_SPAWN_INTERVAL_STEPS) {
    makeCube(spawnedCount);
    spawnedCount += 1;
  }
  spawnComplete = spawnedCount >= CUBE_COUNT;
  world.step(RELEASE_FIXED_STEP);
  syncBodies();
  releaseStepCount += 1;
}

function projectWorldToSvg(point, width, height) {
  const ndc = point.clone().project(camera);
  return {
    x: (ndc.x * 0.5 + 0.5) * width,
    y: (-ndc.y * 0.5 + 0.5) * height,
    z: ndc.z,
  };
}

function isFiniteScreenPoint(point) {
  return Number.isFinite(point?.x) && Number.isFinite(point?.y);
}

function sanitizeScreenPolygon(screenPoints) {
  if (!Array.isArray(screenPoints)) {
    return null;
  }

  const sanitized = [];
  for (const point of screenPoints) {
    if (!isFiniteScreenPoint(point)) {
      continue;
    }

    const previous = sanitized[sanitized.length - 1];
    if (previous && Math.abs(previous.x - point.x) < 0.001 && Math.abs(previous.y - point.y) < 0.001) {
      continue;
    }

    sanitized.push({ x: point.x, y: point.y });
  }

  while (sanitized.length >= 2) {
    const first = sanitized[0];
    const last = sanitized[sanitized.length - 1];
    if (Math.abs(first.x - last.x) >= 0.001 || Math.abs(first.y - last.y) >= 0.001) {
      break;
    }
    sanitized.pop();
  }

  if (sanitized.length < 3 || polygonArea(sanitized) < 0.5) {
    return null;
  }

  return sanitized;
}

function averagePoint(points) {
  const result = new THREE.Vector3();
  for (const point of points) {
    result.add(point);
  }
  return result.multiplyScalar(1 / points.length);
}

function hasClearSightToPoint(targetPoint, mesh, meshes) {
  const cameraPos = camera.position.clone();
  const direction = targetPoint.clone().sub(cameraPos);
  const distance = direction.length();
  if (distance < 0.0001) {
    return false;
  }
  const raycaster = new THREE.Raycaster(cameraPos, direction.normalize(), 0.001, Math.max(0.001, distance - 0.003));
  const hits = raycaster.intersectObjects(meshes, false);
  return hits.length === 0 || hits[0].object === mesh;
}

function buildFaceSamplePoints(worldFace, faceCenter) {
  const samples = [faceCenter.clone()];

  // Pull corner and edge samples slightly toward the center so rays do not fail on exact edges.
  for (let i = 0; i < worldFace.length; i += 1) {
    const a = worldFace[i];
    const b = worldFace[(i + 1) % worldFace.length];
    const cornerSample = a.clone().lerp(faceCenter, 0.16);
    const edgeMid = a.clone().add(b).multiplyScalar(0.5).lerp(faceCenter, 0.12);
    samples.push(cornerSample, edgeMid);
  }

  return samples;
}

function isFaceVisibleFromCamera(worldFace, faceCenter, mesh, meshes) {
  const samples = buildFaceSamplePoints(worldFace, faceCenter);
  for (const sample of samples) {
    if (hasClearSightToPoint(sample, mesh, meshes)) {
      return true;
    }
  }
  return false;
}

function sampleLightVisibility(point, lightPosition, mesh, meshes, normal) {
  const bias = normal.clone().multiplyScalar(0.012);
  const origin = point.clone().add(bias);
  const toLight = lightPosition.clone().sub(origin);
  const maxDistance = toLight.length();
  if (maxDistance < 0.0001) {
    return 1;
  }

  const raycaster = new THREE.Raycaster(origin, toLight.normalize(), 0.001, Math.max(0.001, maxDistance - 0.004));
  const hits = raycaster.intersectObjects(meshes, false);
  if (hits.length === 0) return 1;

  for (const hit of hits) {
    // Ignore near-self intersections caused by sampling from the receiver face itself.
    if (hit.object === mesh && hit.distance < 0.04) {
      continue;
    }
    if (hit.object === mesh) {
      return 1;
    }
    return 0;
  }

  return 1;
}

function faceLightVisibility(worldFace, faceCenter, worldNormal, mesh, meshes, lightPosition) {
  const samples = buildFaceSamplePoints(worldFace, faceCenter);
  let visibleCount = 0;
  for (const sample of samples) {
    visibleCount += sampleLightVisibility(sample, lightPosition, mesh, meshes, worldNormal);
  }
  return visibleCount / samples.length;
}

function computeFaceBrightness(worldNormal, faceCenter, lightVisibilities) {
  const n = worldNormal.clone().normalize();
  const keyDir = keyLight.position.clone().sub(faceCenter).normalize();
  const fillDir = fillLight.position.clone().sub(faceCenter).normalize();
  const rimDir = rimLight.position.clone().sub(faceCenter).normalize();
  const keyVisibility = lightVisibilities?.key ?? 1;
  const fillVisibility = lightVisibilities?.fill ?? 1;
  const rimVisibility = lightVisibilities?.rim ?? 1;

  const ambientTerm = 0.15 * ambient.intensity;
  const keyTerm = Math.max(0, n.dot(keyDir)) * keyLight.intensity * 0.62 * keyVisibility;
  const fillTerm = Math.max(0, n.dot(fillDir)) * fillLight.intensity * 0.72 * fillVisibility;
  const rimTerm = Math.max(0, n.dot(rimDir)) * rimLight.intensity * 0.56 * rimVisibility;

  return clamp01((ambientTerm + keyTerm + fillTerm + rimTerm) / 2.75);
}

function readExportBrightnessProfileFromStorage() {
  if (RELEASE_MODE || typeof window === "undefined" || !window.localStorage) {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(HATCH_BRIGHTNESS_PROFILE_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const payload = JSON.parse(raw);
    if (!payload || !Array.isArray(payload.bins)) {
      return null;
    }
    return payload;
  } catch (_error) {
    return null;
  }
}

function sanitizeStudioParamValue(value, fallback, min = null, max = null) {
  if (!Number.isFinite(value)) {
    return fallback;
  }
  if (min !== null && value < min) {
    return min;
  }
  if (max !== null && value > max) {
    return max;
  }
  return value;
}

function parseStudioGlobalsFromUrl(search) {
  const globals = { ...STANDARD_HATCHING };

  // Number(null) is 0, so a missing parameter must not reach Number().
  const readNumber = (key) => (search.get(key) === null ? Number.NaN : Number(search.get(key)));
  const direct = {
    hatchWidth: readNumber("hatchWidth"),
    hatchJitter: readNumber("hatchJitter"),
    hatchBend: readNumber("hatchBend"),
    hatchSeed: readNumber("hatchSeed"),
    hatchTrimRatio: readNumber("hatchTrimRatio"),
    hatchMinVisible: readNumber("hatchMinVisible"),
    circleRadius: readNumber("circleRadius"),
    circleJitter: readNumber("circleJitter"),
    hatchEdgeInset: search.get("hatchEdgeInset") === null ? null : readNumber("hatchEdgeInset"),
  };

  globals.hatchWidth = sanitizeStudioParamValue(direct.hatchWidth, globals.hatchWidth, 0.2, 3);
  globals.hatchJitter = sanitizeStudioParamValue(direct.hatchJitter, globals.hatchJitter, 0, 2);
  globals.hatchBend = sanitizeStudioParamValue(direct.hatchBend, globals.hatchBend, -0.4, 0.4);
  globals.hatchSeed = sanitizeIntegerSeed(direct.hatchSeed, globals.hatchSeed);
  globals.hatchTrimRatio = sanitizeStudioParamValue(direct.hatchTrimRatio, globals.hatchTrimRatio, 0, 0.9);
  globals.hatchMinVisible = sanitizeStudioParamValue(direct.hatchMinVisible, globals.hatchMinVisible, 0, 50);
  globals.circleRadius = sanitizeStudioParamValue(direct.circleRadius, globals.circleRadius, 0.1, 3);
  globals.circleJitter = sanitizeStudioParamValue(direct.circleJitter, globals.circleJitter, 0, 1);
  globals.hatchEdgeInset = direct.hatchEdgeInset === null
    ? globals.hatchEdgeInset
    : sanitizeStudioParamValue(direct.hatchEdgeInset, globals.hatchEdgeInset ?? 2, 0, 50);

  const studioPayload = search.get("studio");
  if (studioPayload) {
    try {
      const normalized = studioPayload.replaceAll("-", "+").replaceAll("_", "/");
      const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
      const decoded = atob(padded);
      const payload = JSON.parse(decoded);
      const version = Number(payload?.v);
      const group = Array.isArray(payload?.g) ? payload.g : null;

      if (group && version >= 4) {
        globals.hatchWidth = sanitizeStudioParamValue(Number(group[0]), globals.hatchWidth, 0.2, 3);
        globals.hatchJitter = sanitizeStudioParamValue(Number(group[1]), globals.hatchJitter, 0, 2);
        globals.hatchBend = sanitizeStudioParamValue(Number(group[2]), globals.hatchBend, -0.4, 0.4);
        globals.hatchEdgeInset = group[3] === null
          ? null
          : sanitizeStudioParamValue(Number(group[3]), globals.hatchEdgeInset ?? 2, 0, 50);
        globals.hatchTrimRatio = sanitizeStudioParamValue(Number(group[4]), globals.hatchTrimRatio, 0, 0.9);
        globals.hatchMinVisible = sanitizeStudioParamValue(Number(group[5]), globals.hatchMinVisible, 0, 50);
        globals.circleRadius = sanitizeStudioParamValue(Number(group[7]), globals.circleRadius, 0.1, 3);
        globals.circleJitter = sanitizeStudioParamValue(Number(group[8]), globals.circleJitter, 0, 1);
      } else if (group && version === 3) {
        globals.hatchWidth = sanitizeStudioParamValue(Number(group[0]), globals.hatchWidth, 0.2, 3);
        globals.hatchJitter = sanitizeStudioParamValue(Number(group[1]), globals.hatchJitter, 0, 2);
        globals.hatchBend = sanitizeStudioParamValue(Number(group[2]), globals.hatchBend, -0.4, 0.4);
        globals.hatchEdgeInset = group[3] === null
          ? null
          : sanitizeStudioParamValue(Number(group[3]), globals.hatchEdgeInset ?? 2, 0, 50);
        globals.hatchTrimRatio = sanitizeStudioParamValue(Number(group[4]), globals.hatchTrimRatio, 0, 0.9);
        globals.hatchMinVisible = sanitizeStudioParamValue(Number(group[5]), globals.hatchMinVisible, 0, 50);
        globals.circleRadius = sanitizeStudioParamValue(Number(group[6]), globals.circleRadius, 0.1, 3);
        globals.circleJitter = sanitizeStudioParamValue(Number(group[7]), globals.circleJitter, 0, 1);
      } else if (group && version === 2) {
        globals.hatchJitter = sanitizeStudioParamValue(Number(group[0]), globals.hatchJitter, 0, 2);
        globals.hatchBend = sanitizeStudioParamValue(Number(group[1]), globals.hatchBend, -0.4, 0.4);
        globals.hatchEdgeInset = group[2] === null
          ? null
          : sanitizeStudioParamValue(Number(group[2]), globals.hatchEdgeInset ?? 2, 0, 50);
        globals.hatchTrimRatio = sanitizeStudioParamValue(Number(group[3]), globals.hatchTrimRatio, 0, 0.9);
        globals.hatchMinVisible = sanitizeStudioParamValue(Number(group[4]), globals.hatchMinVisible, 0, 50);
        globals.circleRadius = sanitizeStudioParamValue(Number(group[6]), globals.circleRadius, 0.1, 3);
        globals.circleJitter = sanitizeStudioParamValue(Number(group[7]), globals.circleJitter, 0, 1);
      }
    } catch (error) {
      // Ignore malformed studio payload and keep current globals.
    }
  }

  return globals;
}

// The standard look plus any URL overrides, as they are when the page loads.
const DEFAULT_LOOK = {
  hatching: parseStudioGlobalsFromUrl(searchParams),
  paper: { ...STANDARD_PAPER, ...decodePaperPresetFromSearch(searchParams) },
  appearance: {
    frameColor: sanitizeHexColor(searchParams.get("frameColor"), EXPORT_FRAME_COLOR),
    backgroundColor: sanitizeHexColor(searchParams.get("bgColor"), EXPORT_BACKGROUND_COLOR),
    noiseEnabled: searchParams.get("noiseEnabled") === "1",
    noiseOpacity: readNumberParam("noiseOpacity", 0, 0, 0.6),
    noiseFrequency: readNumberParam("noiseFrequency", 0.05, 0.05, 3),
    noiseOctaves: Math.round(readNumberParam("noiseOctaves", 1, 1, 5)),
    noiseSeed: Math.round(readNumberParam("noiseSeed", 1, 1, 9999)),
  },
  shadowStyle: SHADOW_STYLES.includes(searchParams.get("shadowStyle")) ? searchParams.get("shadowStyle") : "dark",
};

// The studio's checkbox switches to the coloured shadows and back.
function selectedShadowStyle() {
  if (!shadowColorToggle) {
    return DEFAULT_LOOK.shadowStyle;
  }
  if (shadowColorToggle.checked) {
    return "color";
  }
  return DEFAULT_LOOK.shadowStyle === "color" ? "dark" : DEFAULT_LOOK.shadowStyle;
}

// Turns the visible sides into the drawing that Artwork expects: every visible
// piece of a side is a face of its own.
function buildLabSceneFromExportData(exportData) {
  if (!exportData || !Array.isArray(exportData.faces)) {
    return null;
  }
  const faces = [];
  for (const face of exportData.faces) {
    const polygons = Array.isArray(face.clippedScreenPolygons) ? face.clippedScreenPolygons : [];
    for (const polygon of polygons) {
      const sanitized = sanitizeScreenPolygon(polygon);
      if (!sanitized || sanitized.length < 3) {
        continue;
      }
      faces.push({
        brightness: Number(face.brightness || 0),
        shadowStrength: Number(face.shadowStrength || 0),
        cubeIndex: face.cubeIndex ?? "?",
        faceName: face.faceName || "face",
        polygon: sanitized,
      });
    }
  }
  return {
    faces,
    shadows: Array.isArray(exportData.shadows) ? exportData.shadows : [],
    width: Number(exportData.width || 1200),
    height: Number(exportData.height || 900),
  };
}

function buildLabStudioState(parsedScene) {
  const sides = [];
  parsedScene.faces.forEach((face, index) => {
    const id = faceSideId(face, index);
    const defaultBrightness = faceStudioBrightness(face);
    sides.push({
      id,
      target: "face",
      targetIndex: index,
      hatchMode: studioDefaultHatchMode(defaultBrightness),
      hatchSpacing: studioDefaultSpacingForBrightness(defaultBrightness),
      circleSpacing: studioDefaultSpacingForBrightness(defaultBrightness),
      hatchColor: null,
    });
  });

  (parsedScene.shadows || []).forEach((shadow, index) => {
    sides.push({
      id: shadowSideId(shadow, index),
      target: "shadow",
      targetIndex: index,
      ...defaultShadowHatching(shadow),
    });
  });
  return {
    sides,
    selectedFaceId: sides[0]?.id || null,
  };
}

function applyLabStudioFromSearch(studioState, search) {
  const encoded = search.get("studio");
  if (!encoded || !studioState) {
    return;
  }
  try {
    const payload = JSON.parse(decodeURIComponent(encoded));
    if (!payload || !Array.isArray(payload.d)) {
      return;
    }
    const byId = new Map(studioState.sides.map((side) => [side.id, side]));
    for (let i = 0; i < payload.d.length; i += 1) {
      const row = payload.d[i];
      const side = byId.get(row.id) || studioState.sides[i];
      if (!side) {
        continue;
      }
      if (row.mode === "none" || row.mode === "single" || row.mode === "cross") {
        side.hatchMode = row.mode;
      }
      if (Array.isArray(row.p) && row.p.length > 0) {
        const hatchSpacing = Number(row.p[0]);
        if (Number.isFinite(hatchSpacing)) {
          side.hatchSpacing = hatchSpacing;
        }
      }
      if (Array.isArray(row.p) && row.p.length > 1) {
        const circleSpacing = Number(row.p[1]);
        if (Number.isFinite(circleSpacing)) {
          side.circleSpacing = circleSpacing;
        }
      }
      if (typeof row.c === "string") {
        const normalized = row.c.trim();
        side.hatchColor = normalized ? sanitizeSvgColor(normalized, null) : null;
      }
    }
    if (typeof payload.s === "string") {
      studioState.selectedFaceId = payload.s;
    }
  } catch (_error) {
    // ignore malformed studio payload
  }
}

function encodePaperPresetForUrl(paperOptions) {
  try {
    return btoa(unescape(encodeURIComponent(JSON.stringify(paperOptions))));
  } catch (_error) {
    return null;
  }
}

function decodePaperPresetFromSearch(search) {
  const encoded = search.get("preset");
  if (!encoded) {
    return null;
  }
  try {
    return JSON.parse(decodeURIComponent(escape(atob(encoded))));
  } catch (_error) {
    return null;
  }
}

function decodeStudioPayloadFromSearch(search) {
  const encoded = search.get("studio");
  if (!encoded) {
    return null;
  }
  try {
    return JSON.parse(decodeURIComponent(encoded));
  } catch (_error) {
    return null;
  }
}

const BUILT_IN_PRESET_NAME = "Scott Default";
const LAB_PRESETS_STORAGE_KEY = "camogli3d.exportStudio.namedPresets.v1";

function initSvgHatchingLab(initialParsedScene = null, noShadows = false) {
  const hud = document.querySelector(".hud");
  if (hud) {
    hud.style.display = "none";
  }

  container.innerHTML = "";
  studioActive = true;
  studioGeneration += 1;
  const myGeneration = studioGeneration;
  // Hide the 3D sidebar while the studio is full-screen
  const mainHud = document.querySelector("aside.hud");
  if (mainHud) mainHud.style.display = "none";
  container.style.position = "fixed";
  container.style.inset = "0";
  container.style.height = "100vh";
  container.style.display = "grid";
  container.style.gridTemplateColumns = "minmax(0, 1fr) 340px";
  container.style.alignItems = "stretch";
  container.style.justifyItems = "stretch";
  container.style.alignContent = "stretch";
  container.style.justifyContent = "stretch";
  container.style.background = DEFAULT_LOOK.appearance.backgroundColor;
  container.style.overflow = "hidden";

  // --- Preview pane (left column) ---
  const previewPane = document.createElement("div");
  previewPane.style.cssText = "display:flex;flex-direction:column;min-height:0;overflow:hidden;box-sizing:border-box;";

  // Toggle bar above the preview
  const toggleBar = document.createElement("div");
  toggleBar.style.cssText = "display:flex;align-items:center;gap:0;flex-shrink:0;border-bottom:1px solid rgba(25,30,36,0.13);background:#1a1f28;";

  function makeTabBtn(label, active) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = label;
    btn.style.cssText = `flex:1;padding:9px 0;border:none;background:${active ? "rgba(214,166,95,0.18)" : "transparent"};color:${active ? "#d6a65f" : "#9aa7b7"};font-size:12px;font-weight:${active ? "700" : "400"};letter-spacing:0.04em;cursor:pointer;transition:background 0.15s,color 0.15s;`;
    return btn;
  }

  let currentView = "sketch"; // "sketch" | "3d"
  const tab3d = makeTabBtn("3D Scene", false);
  const tabSketch = makeTabBtn("Sketch", true);
  toggleBar.appendChild(tab3d);
  toggleBar.appendChild(tabSketch);
  previewPane.appendChild(toggleBar);

  // Shared view container — both views live here, one hidden at a time
  const viewContainer = document.createElement("div");
  viewContainer.style.cssText = "flex:1;min-height:0;position:relative;overflow:hidden;background:#000;";
  previewPane.appendChild(viewContainer);

  // SVG sketch node
  const svgNode = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svgNode.style.cssText = "display:block;position:absolute;inset:0;width:100%;height:100%;background:#f8f5ed;box-sizing:border-box;";
  viewContainer.appendChild(svgNode);

  // 3D canvas — move it from container into viewContainer
  const canvas3d = renderer.domElement;
  canvas3d.style.cssText = "display:none;position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);";
  viewContainer.appendChild(canvas3d);

  // Size helpers: keep canvas matching the view container
  function resizeCanvasToPane() {
    const w = viewContainer.clientWidth || 1;
    const h = viewContainer.clientHeight || 1;
    // Maintain CANVAS_ASPECT ratio, letterbox inside the pane
    let cw = w;
    let ch = Math.round(cw / CANVAS_ASPECT);
    if (ch > h) {
      ch = h;
      cw = Math.round(ch * CANVAS_ASPECT);
    }
    renderer.setSize(cw, ch);
    camera.aspect = CANVAS_ASPECT;
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
  }

  function switchToView(view) {
    currentView = view;
    const is3d = view === "3d";
    const isSketch = view === "sketch";
    canvas3d.style.display = is3d ? "block" : "none";
    svgNode.style.display = isSketch ? "block" : "none";

    tab3d.style.background = is3d ? "rgba(214,166,95,0.18)" : "transparent";
    tab3d.style.color = is3d ? "#d6a65f" : "#9aa7b7";
    tab3d.style.fontWeight = is3d ? "700" : "400";
    tabSketch.style.background = isSketch ? "rgba(214,166,95,0.18)" : "transparent";
    tabSketch.style.color = isSketch ? "#d6a65f" : "#9aa7b7";
    tabSketch.style.fontWeight = isSketch ? "700" : "400";

    if (is3d) {
      resizeCanvasToPane();
    }
  }

  tab3d.addEventListener("click", () => switchToView("3d"));
  tabSketch.addEventListener("click", () => switchToView("sketch"));

  // Sidebar (right column)
  const pane = document.createElement("aside");
  pane.style.padding = "16px";
  pane.style.borderLeft = "1px solid rgba(255,255,255,0.14)";
  pane.style.background = "rgba(9, 13, 20, 0.92)";
  pane.style.color = "#edf2f7";
  pane.style.fontFamily = "ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif";
  pane.style.overflowY = "auto";
  pane.style.minHeight = "0";
  pane.style.height = "100vh";
  pane.style.maxHeight = "100vh";
  pane.style.overscrollBehavior = "contain";
  pane.style.webkitOverflowScrolling = "touch";

  const title = document.createElement("h2");
  title.textContent = "3D Export Studio";
  title.style.margin = "0 0 8px";
  title.style.fontSize = "16px";
  title.style.letterSpacing = "0.04em";

  const hint = document.createElement("p");
  hint.textContent = "Tune paper, global hatch, and brightness categories. Click any face to edit the hatching category for that brightness range.";
  hint.style.margin = "0 0 14px";
  hint.style.color = "#9aa7b7";
  hint.style.fontSize = "12px";

  // 3D Scene controls
  const labGlobals = { ...DEFAULT_LOOK.hatching };
  let labParsedScene = null;
  const labState = {
    studioState: null,
    brightnessProfile: null,
    paperOptions: { ...DEFAULT_LOOK.paper },
    visualOptions: { ...DEFAULT_LOOK.appearance },
  };

  function currentArtwork() {
    return new Artwork({
      hatching: labGlobals,
      brightnessProfile: labState.brightnessProfile,
      paper: labState.paperOptions,
      appearance: labState.visualOptions,
      shadowStyle: selectedShadowStyle(),
      sides: labState.studioState?.sides,
    });
  }

  function redrawSketch() {
    if (!labParsedScene) {
      return;
    }
    currentArtwork().drawInto(svgNode, labParsedScene, {
      selectedId: labState.studioState?.selectedFaceId,
      onSelect: onSelectFace,
    });
  }

  function normalizeBrightnessProfile(profile) {
    const fallback = createDefaultBrightnessProfile();
    if (!profile || !Array.isArray(profile.bins)) {
      return fallback;
    }
    const byBin = new Map();
    for (const row of profile.bins) {
      const bin = Number(row?.bin);
      if (!Number.isFinite(bin) || bin < 0 || bin > 9) continue;
      byBin.set(bin, row);
    }
    const bins = [];
    for (let bin = 0; bin < 10; bin += 1) {
      const base = fallback.bins[bin];
      const row = byBin.get(bin) || {};
      bins.push({
        bin,
        hatchMode: row.hatchMode === "none" || row.hatchMode === "single" || row.hatchMode === "cross"
          ? row.hatchMode
          : base.hatchMode,
        hatchSpacing: Number.isFinite(Number(row.hatchSpacing))
          ? Math.max(0.2, Math.min(2, Number(row.hatchSpacing)))
          : base.hatchSpacing,
        circleSpacing: Number.isFinite(Number(row.circleSpacing))
          ? Math.max(0.2, Math.min(2, Number(row.circleSpacing)))
          : base.circleSpacing,
        hatchColor: typeof row.hatchColor === "string"
          ? (sanitizeSvgColor(row.hatchColor, null) || null)
          : null,
      });
    }
    return {
      version: 1,
      bins,
    };
  }

  function cloneBrightnessProfile(profile) {
    return normalizeBrightnessProfile(JSON.parse(JSON.stringify(profile || createDefaultBrightnessProfile())));
  }

  function saveBrightnessProfileToStorage(profile) {
    try {
      const payload = {
        version: 1,
        savedAt: new Date().toISOString(),
        bins: cloneBrightnessProfile(profile).bins,
      };
      window.localStorage.setItem(HATCH_BRIGHTNESS_PROFILE_STORAGE_KEY, JSON.stringify(payload));
      return true;
    } catch (_error) {
      return false;
    }
  }

  labState.brightnessProfile = normalizeBrightnessProfile(readExportBrightnessProfileFromStorage());
  const sceneSection = document.createElement("div");

  function applyLabBackgroundColor() {
    container.style.background = sanitizeHexColor(labState.visualOptions.backgroundColor, EXPORT_BACKGROUND_COLOR);
  }

  function createAccordion(titleText, open = false) {
    const details = document.createElement("details");
    details.open = open;
    details.style.cssText = "margin:10px 0;border:1px solid rgba(255,255,255,0.16);border-radius:8px;background:rgba(255,255,255,0.03);";
    const summary = document.createElement("summary");
    summary.textContent = titleText;
    summary.style.cssText = "cursor:pointer;list-style:none;padding:10px 12px;font-size:12px;letter-spacing:0.03em;text-transform:uppercase;color:#d2dbe7;";
    const content = document.createElement("div");
    content.style.cssText = "padding:0 12px 12px;";
    details.appendChild(summary);
    details.appendChild(content);
    return { details, content };
  }

  const sceneSlidersRoot = document.createElement("div");
  const sceneSliderRefs = new Map();

  function formatSliderValue(step, value) {
    const stepNum = Number(step);
    if (stepNum >= 1) return Number(value).toFixed(0);
    if (stepNum >= 0.1) return Number(value).toFixed(1);
    return Number(value).toFixed(2);
  }

  function createSceneSlider(labelText, key, min, max, step) {
    const initial = labGlobals[key] ?? min;
    const wrap = document.createElement("div");
    wrap.style.marginBottom = "10px";
    const lbl = document.createElement("label");
    lbl.style.cssText = "display:flex;justify-content:space-between;font-size:12px;color:#d2dbe7;";
    lbl.textContent = labelText;
    const valInput = document.createElement("input");
    valInput.type = "number";
    valInput.min = String(min);
    valInput.max = String(max);
    valInput.step = String(step);
    valInput.value = formatSliderValue(step, initial);
    valInput.style.cssText = "width:74px;background:#111822;color:#edf2f7;border:1px solid rgba(255,255,255,0.22);border-radius:6px;padding:2px 4px;";
    lbl.appendChild(valInput);
    const inp = document.createElement("input");
    inp.type = "range";
    inp.min = String(min);
    inp.max = String(max);
    inp.step = String(step);
    inp.value = String(initial);
    inp.style.width = "100%";
    const syncValue = (raw) => {
      const parsed = Number(raw);
      const base = Number.isFinite(parsed) ? parsed : Number(labGlobals[key] ?? initial);
      const v = Math.max(min, Math.min(max, base));
      labGlobals[key] = v;
      inp.value = String(v);
      valInput.value = formatSliderValue(step, v);
      redrawSketch();
    };
    inp.addEventListener("input", () => {
      syncValue(inp.value);
    });
    valInput.addEventListener("change", () => {
      syncValue(valInput.value);
    });
    valInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        syncValue(valInput.value);
      }
    });
    wrap.appendChild(lbl);
    wrap.appendChild(inp);
    sceneSliderRefs.set(key, { inp, valInput, step });
    return wrap;
  }

  // Edge inset: special — null (auto) or a number
  const edgeInsetRow = document.createElement("div");
  edgeInsetRow.style.marginBottom = "10px";
  const edgeInsetLbl = document.createElement("label");
  edgeInsetLbl.style.cssText = "display:flex;justify-content:space-between;font-size:12px;color:#d2dbe7;margin-bottom:4px;";
  edgeInsetLbl.textContent = "Edge Inset";
  const edgeInsetValSpan = document.createElement("span");
  edgeInsetValSpan.style.cssText = "font-size:11px;color:#9aa7b7;cursor:pointer;text-decoration:underline dotted;";
  edgeInsetValSpan.title = "Click to toggle auto / manual";
  edgeInsetValSpan.textContent = labGlobals.hatchEdgeInset === null ? "auto" : String(Number(labGlobals.hatchEdgeInset).toFixed(1));
  edgeInsetLbl.appendChild(edgeInsetValSpan);
  const edgeInsetValueInput = document.createElement("input");
  edgeInsetValueInput.type = "number";
  edgeInsetValueInput.min = "0";
  edgeInsetValueInput.max = "20";
  edgeInsetValueInput.step = "0.5";
  edgeInsetValueInput.value = String(Number(labGlobals.hatchEdgeInset ?? 3).toFixed(1));
  edgeInsetValueInput.disabled = labGlobals.hatchEdgeInset === null;
  edgeInsetValueInput.style.cssText = "width:74px;margin-bottom:6px;background:#111822;color:#edf2f7;border:1px solid rgba(255,255,255,0.22);border-radius:6px;padding:2px 4px;";
  const edgeInsetSlider = document.createElement("input");
  edgeInsetSlider.type = "range";
  edgeInsetSlider.min = "0";
  edgeInsetSlider.max = "20";
  edgeInsetSlider.step = "0.5";
  edgeInsetSlider.value = String(labGlobals.hatchEdgeInset ?? 3);
  edgeInsetSlider.style.width = "100%";
  edgeInsetSlider.disabled = labGlobals.hatchEdgeInset === null;
  edgeInsetValSpan.addEventListener("click", () => {
    if (labGlobals.hatchEdgeInset === null) {
      labGlobals.hatchEdgeInset = Number(edgeInsetSlider.value);
      edgeInsetSlider.disabled = false;
      edgeInsetValueInput.disabled = false;
      edgeInsetValueInput.value = Number(labGlobals.hatchEdgeInset).toFixed(1);
      edgeInsetValSpan.textContent = labGlobals.hatchEdgeInset.toFixed(1);
    } else {
      labGlobals.hatchEdgeInset = null;
      edgeInsetSlider.disabled = true;
      edgeInsetValueInput.disabled = true;
      edgeInsetValSpan.textContent = "auto";
    }
    redrawSketch();
  });

  const syncEdgeInset = (raw) => {
    const parsed = Number(raw);
    const base = Number.isFinite(parsed) ? parsed : Number(labGlobals.hatchEdgeInset ?? 3);
    const v = Math.max(0, Math.min(20, base));
    labGlobals.hatchEdgeInset = v;
    edgeInsetSlider.value = String(v);
    edgeInsetValueInput.value = v.toFixed(1);
    edgeInsetValSpan.textContent = v.toFixed(1);
    redrawSketch();
  };

  edgeInsetSlider.addEventListener("input", () => {
    syncEdgeInset(edgeInsetSlider.value);
  });
  edgeInsetValueInput.addEventListener("change", () => {
    syncEdgeInset(edgeInsetValueInput.value);
  });
  edgeInsetValueInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      syncEdgeInset(edgeInsetValueInput.value);
    }
  });
  edgeInsetRow.appendChild(edgeInsetLbl);
  edgeInsetRow.appendChild(edgeInsetValueInput);
  edgeInsetRow.appendChild(edgeInsetSlider);

  sceneSlidersRoot.appendChild(createSceneSlider("Hatch Width",    "hatchWidth",    0.2,  3,    0.05));
  sceneSlidersRoot.appendChild(createSceneSlider("Hatch Jitter",   "hatchJitter",   0,    2,    0.05));
  sceneSlidersRoot.appendChild(createSceneSlider("Hatch Bend",     "hatchBend",    -0.4,  0.4,  0.01));
  sceneSlidersRoot.appendChild(createSceneSlider("Trim Ratio",     "hatchTrimRatio",0,    0.9,  0.01));
  sceneSlidersRoot.appendChild(createSceneSlider("Min Visible",    "hatchMinVisible",0,   20,   0.5));
  sceneSlidersRoot.appendChild(createSceneSlider("Circle Radius",  "circleRadius",  0.1,  3,    0.05));
  sceneSlidersRoot.appendChild(createSceneSlider("Circle Jitter",  "circleJitter",  0,    1,    0.05));
  sceneSlidersRoot.appendChild(edgeInsetRow);

  const faceSection = document.createElement("div");
  faceSection.style.cssText = "margin-top:16px;padding-top:10px;border-top:1px dashed rgba(255,255,255,0.2);";
  const faceTitle = document.createElement("div");
  faceTitle.style.cssText = "font-size:12px;color:#9aa7b7;margin-bottom:8px;";
  faceTitle.textContent = "Selected face: none";
  const faceBrightnessInfo = document.createElement("div");
  faceBrightnessInfo.style.cssText = "font-size:11px;color:#aeb9c7;margin-bottom:8px;";
  faceBrightnessInfo.textContent = "Brightness: n/a";
  const faceBinInfo = document.createElement("div");
  faceBinInfo.style.cssText = "font-size:11px;color:#d6a65f;margin-bottom:2px;";
  faceBinInfo.textContent = "Brightness category: n/a";

  const faceModeLabel = document.createElement("label");
  faceModeLabel.textContent = "Hatch Mode";
  faceModeLabel.style.cssText = "display:block;font-size:12px;color:#d2dbe7;margin-bottom:4px;";
  const faceModeSelect = document.createElement("select");
  faceModeSelect.style.cssText = "width:100%;margin-bottom:10px;background:#111822;color:#edf2f7;border:1px solid rgba(255,255,255,0.22);border-radius:6px;padding:6px;";
  ["none", "single", "cross"].forEach((mode) => {
    const option = document.createElement("option");
    option.value = mode;
    option.textContent = mode;
    faceModeSelect.appendChild(option);
  });

  function createFaceSlider(labelText, min, max, step) {
    const wrap = document.createElement("div");
    wrap.style.marginBottom = "10px";
    const lbl = document.createElement("label");
    lbl.style.cssText = "display:flex;justify-content:space-between;font-size:12px;color:#d2dbe7;";
    lbl.textContent = labelText;
    const valInput = document.createElement("input");
    valInput.type = "number";
    valInput.min = String(min);
    valInput.max = String(max);
    valInput.step = String(step);
    valInput.value = formatSliderValue(step, 0.5);
    valInput.style.cssText = "width:74px;background:#111822;color:#edf2f7;border:1px solid rgba(255,255,255,0.22);border-radius:6px;padding:2px 4px;";
    lbl.appendChild(valInput);
    const inp = document.createElement("input");
    inp.type = "range";
    inp.min = String(min);
    inp.max = String(max);
    inp.step = String(step);
    inp.style.width = "100%";
    wrap.appendChild(lbl);
    wrap.appendChild(inp);
    return { wrap, inp, valInput, min, max };
  }

  const hatchSpacingSlider = createFaceSlider("Hatch Spacing", 0.2, 2.0, 0.05);
  const circleSpacingSlider = createFaceSlider("Circle Spacing", 0.2, 2.0, 0.05);
  const hatchColorLabel = document.createElement("label");
  hatchColorLabel.textContent = "Hatch Color (optional, supports rgba)";
  hatchColorLabel.style.cssText = "display:block;font-size:12px;color:#d2dbe7;margin-bottom:4px;";
  const hatchColorInput = document.createElement("input");
  hatchColorInput.type = "text";
  hatchColorInput.placeholder = "auto | rgba(40, 40, 40, 0.7)";
  hatchColorInput.style.cssText = "width:100%;margin-bottom:10px;background:#111822;color:#edf2f7;border:1px solid rgba(255,255,255,0.22);border-radius:6px;padding:6px;";

  const applyToBinBtn = document.createElement("button");
  applyToBinBtn.type = "button";
  applyToBinBtn.textContent = "Category-linked";
  applyToBinBtn.style.cssText = "padding:7px 10px;border-radius:999px;border:1px solid rgba(255,255,255,0.22);background:rgba(214,166,95,0.2);color:#f7ead6;font-size:12px;cursor:pointer;";
  applyToBinBtn.disabled = true;

  function selectedSide() {
    if (!labState.studioState?.selectedFaceId) {
      return null;
    }
    return labState.studioState.sides.find((side) => side.id === labState.studioState.selectedFaceId) || null;
  }

  function selectedSideBrightness(sideId) {
    if (!labParsedScene || !sideId) {
      return null;
    }
    if (sideId.startsWith("face:")) {
      const parts = sideId.split(":");
      const index = Number(parts[parts.length - 1]);
      const face = Number.isFinite(index) ? labParsedScene.faces[index] : null;
      return Number.isFinite(face?.brightness) ? face.brightness : null;
    }
    if (sideId.startsWith("floorShadow:")) {
      return SHADOW_LOOKS.floor.brightness;
    }
    if (sideId.startsWith("cubeShadow:")) {
      return SHADOW_LOOKS.cube.brightness;
    }
    return null;
  }

  function selectedFaceBin(side) {
    if (!side || side.target !== "face" || !labParsedScene?.faces) {
      return null;
    }
    const face = labParsedScene.faces[side.targetIndex];
    if (!face) {
      return null;
    }
    const normalization = buildFaceBrightnessNormalization(labParsedScene.faces);
    const normalizedBrightness = normalizeFaceBrightness(faceStudioBrightness(face), normalization);
    return profileBinIndexFromBrightness(normalizedBrightness);
  }

  function selectedFaceBinEntry(side) {
    const bin = selectedFaceBin(side);
    if (!Number.isInteger(bin)) {
      return { bin: null, row: null };
    }
    const row = labState?.brightnessProfile?.bins?.[bin] || null;
    return { bin, row };
  }

  function applyBrightnessBinsToFaceSides() {
    if (!labParsedScene?.faces || !labState?.studioState?.sides || !labState?.brightnessProfile?.bins) {
      return;
    }
    const normalization = buildFaceBrightnessNormalization(labParsedScene.faces);
    for (const side of labState.studioState.sides) {
      if (side.target !== "face") {
        continue;
      }
      const face = labParsedScene.faces[side.targetIndex];
      if (!face) {
        continue;
      }
      const normalizedBrightness = normalizeFaceBrightness(faceStudioBrightness(face), normalization);
      const bin = profileBinIndexFromBrightness(normalizedBrightness);
      const bucket = labState.brightnessProfile.bins.find((row) => Number(row?.bin) === bin);
      if (!bucket) {
        continue;
      }
      side.hatchMode = bucket.hatchMode;
      side.hatchSpacing = bucket.hatchSpacing;
      side.circleSpacing = bucket.circleSpacing;
      side.hatchColor = bucket.hatchColor || null;
    }
  }

  function refreshFaceControls() {
    const side = selectedSide();
    if (!side) {
      faceTitle.textContent = "Selected face: none";
      faceBrightnessInfo.textContent = "Brightness: n/a";
      faceBinInfo.textContent = "Brightness category: n/a";
      return;
    }
    faceTitle.textContent = `Selected face: ${side.id}`;
    const brightness = selectedSideBrightness(side.id);
    faceBrightnessInfo.textContent = Number.isFinite(brightness)
      ? `Brightness: ${brightness.toFixed(3)} (0=bright, 1=dark)`
      : "Brightness: n/a";
    const { bin, row } = selectedFaceBinEntry(side);
    const binLinked = side.target === "face" && Number.isInteger(bin) && !!row;
    if (!binLinked) {
      faceBinInfo.textContent = "Brightness category: n/a";
      return;
    }
    faceBinInfo.textContent = `Brightness category: ${bin * 10}-${(bin + 1) * 10}`;
  }

  faceModeSelect.addEventListener("change", () => {
    const side = selectedSide();
    const { bin } = selectedFaceBinEntry(side);
    if (!Number.isInteger(bin)) return;
    selectedBrightnessBin = bin;
    updateBrightnessBinPatch({ hatchMode: faceModeSelect.value });
  });

  hatchSpacingSlider.inp.addEventListener("input", () => {
    const side = selectedSide();
    const { bin } = selectedFaceBinEntry(side);
    if (!Number.isInteger(bin)) return;
    selectedBrightnessBin = bin;
    const value = Math.max(hatchSpacingSlider.min, Math.min(hatchSpacingSlider.max, Number(hatchSpacingSlider.inp.value)));
    hatchSpacingSlider.inp.value = value.toFixed(2);
    hatchSpacingSlider.valInput.value = value.toFixed(2);
    updateBrightnessBinPatch({ hatchSpacing: value });
  });

  hatchSpacingSlider.valInput.addEventListener("change", () => {
    const side = selectedSide();
    const { bin, row } = selectedFaceBinEntry(side);
    if (!Number.isInteger(bin) || !row) return;
    selectedBrightnessBin = bin;
    const parsed = Number(hatchSpacingSlider.valInput.value);
    const base = Number.isFinite(parsed) ? parsed : Number(row.hatchSpacing);
    const value = Math.max(hatchSpacingSlider.min, Math.min(hatchSpacingSlider.max, base));
    hatchSpacingSlider.inp.value = value.toFixed(2);
    hatchSpacingSlider.valInput.value = value.toFixed(2);
    updateBrightnessBinPatch({ hatchSpacing: value });
  });

  hatchSpacingSlider.valInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      hatchSpacingSlider.valInput.dispatchEvent(new Event("change"));
    }
  });

  circleSpacingSlider.inp.addEventListener("input", () => {
    const side = selectedSide();
    const { bin } = selectedFaceBinEntry(side);
    if (!Number.isInteger(bin)) return;
    selectedBrightnessBin = bin;
    const value = Math.max(circleSpacingSlider.min, Math.min(circleSpacingSlider.max, Number(circleSpacingSlider.inp.value)));
    circleSpacingSlider.inp.value = value.toFixed(2);
    circleSpacingSlider.valInput.value = value.toFixed(2);
    updateBrightnessBinPatch({ circleSpacing: value });
  });

  circleSpacingSlider.valInput.addEventListener("change", () => {
    const side = selectedSide();
    const { bin, row } = selectedFaceBinEntry(side);
    if (!Number.isInteger(bin) || !row) return;
    selectedBrightnessBin = bin;
    const parsed = Number(circleSpacingSlider.valInput.value);
    const base = Number.isFinite(parsed) ? parsed : Number(row.circleSpacing);
    const value = Math.max(circleSpacingSlider.min, Math.min(circleSpacingSlider.max, base));
    circleSpacingSlider.inp.value = value.toFixed(2);
    circleSpacingSlider.valInput.value = value.toFixed(2);
    updateBrightnessBinPatch({ circleSpacing: value });
  });

  circleSpacingSlider.valInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      circleSpacingSlider.valInput.dispatchEvent(new Event("change"));
    }
  });

  hatchColorInput.addEventListener("input", () => {
    const side = selectedSide();
    const { bin } = selectedFaceBinEntry(side);
    if (!Number.isInteger(bin)) return;
    selectedBrightnessBin = bin;
    const raw = hatchColorInput.value.trim();
    if (!raw) {
      updateBrightnessBinPatch({ hatchColor: null });
      hatchColorInput.setCustomValidity("");
      return;
    }
    const sanitized = sanitizeSvgColor(raw, "");
    if (!sanitized) {
      hatchColorInput.setCustomValidity("Use #RRGGBB, #RRGGBBAA, rgb(), or rgba().");
      hatchColorInput.reportValidity();
      return;
    }
    hatchColorInput.setCustomValidity("");
    updateBrightnessBinPatch({ hatchColor: sanitized });
  });

  applyToBinBtn.addEventListener("click", () => {
    updateStatus("Hatch lab", "Selected sides are always category-linked. Edit the category controls directly.");
  });

  faceSection.appendChild(faceTitle);
  faceSection.appendChild(faceBrightnessInfo);
  faceSection.appendChild(faceBinInfo);

  const brightnessBinsSection = document.createElement("div");
  const brightnessBinsInfo = document.createElement("div");
  brightnessBinsInfo.style.cssText = "font-size:11px;color:#9aa7b7;margin-bottom:8px;";
  brightnessBinsInfo.textContent = "Edit hatching per brightness category (0-10 ... 90-100).";

  const brightnessBinChips = document.createElement("div");
  brightnessBinChips.style.cssText = "display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:6px;margin-bottom:10px;";

  const brightnessBinModeLabel = document.createElement("label");
  brightnessBinModeLabel.textContent = "Bin Hatch Mode";
  brightnessBinModeLabel.style.cssText = "display:block;font-size:12px;color:#d2dbe7;margin-bottom:4px;";
  const brightnessBinModeSelect = document.createElement("select");
  brightnessBinModeSelect.style.cssText = "width:100%;margin-bottom:8px;background:#111822;color:#edf2f7;border:1px solid rgba(255,255,255,0.22);border-radius:6px;padding:6px;";
  ["none", "single", "cross"].forEach((mode) => {
    const option = document.createElement("option");
    option.value = mode;
    option.textContent = mode;
    brightnessBinModeSelect.appendChild(option);
  });

  const brightnessBinSpacing = createFaceSlider("Bin Hatch Spacing", 0.2, 2.0, 0.05);
  const brightnessBinCircleSpacing = createFaceSlider("Bin Circle Spacing", 0.2, 2.0, 0.05);

  const brightnessBinColorLabel = document.createElement("label");
  brightnessBinColorLabel.textContent = "Bin Hatch Color";
  brightnessBinColorLabel.style.cssText = "display:block;font-size:12px;color:#d2dbe7;margin-bottom:4px;";
  const brightnessBinColorControls = document.createElement("div");
  brightnessBinColorControls.style.cssText = "display:flex;align-items:center;gap:10px;margin-bottom:10px;";
  const brightnessBinColorInput = document.createElement("input");
  brightnessBinColorInput.type = "color";
  brightnessBinColorInput.value = "#111111";
  brightnessBinColorInput.style.cssText = "width:40px;height:28px;padding:0;border:none;background:transparent;cursor:pointer;";
  const brightnessBinAutoLabel = document.createElement("label");
  brightnessBinAutoLabel.style.cssText = "display:flex;align-items:center;gap:6px;font-size:12px;color:#d2dbe7;";
  const brightnessBinAutoToggle = document.createElement("input");
  brightnessBinAutoToggle.type = "checkbox";
  brightnessBinAutoToggle.checked = true;
  brightnessBinAutoLabel.appendChild(brightnessBinAutoToggle);
  brightnessBinAutoLabel.appendChild(document.createTextNode("Auto color"));
  brightnessBinColorControls.appendChild(brightnessBinColorInput);
  brightnessBinColorControls.appendChild(brightnessBinAutoLabel);

  const brightnessBinActions = document.createElement("div");
  brightnessBinActions.style.cssText = "display:flex;flex-wrap:wrap;gap:8px;margin-top:8px;";
  const saveBinsBtn = document.createElement("button");
  saveBinsBtn.type = "button";
  saveBinsBtn.textContent = "Save Brightness Bins";
  saveBinsBtn.style.cssText = "padding:7px 10px;border-radius:999px;border:1px solid rgba(255,255,255,0.22);background:rgba(255,255,255,0.08);color:#e6eef8;font-size:12px;cursor:pointer;";
  const loadBinsBtn = document.createElement("button");
  loadBinsBtn.type = "button";
  loadBinsBtn.textContent = "Load Brightness Bins";
  loadBinsBtn.style.cssText = "padding:7px 10px;border-radius:999px;border:1px solid rgba(255,255,255,0.22);background:rgba(255,255,255,0.08);color:#e6eef8;font-size:12px;cursor:pointer;";
  brightnessBinActions.appendChild(saveBinsBtn);
  brightnessBinActions.appendChild(loadBinsBtn);

  let selectedBrightnessBin = 0;
  const brightnessBinChipButtons = [];

  function currentBinEntry() {
    return labState.brightnessProfile.bins[selectedBrightnessBin];
  }

  function refreshBrightnessBinControls() {
    const row = currentBinEntry();
    if (!row) return;
    brightnessBinModeSelect.value = row.hatchMode;
    brightnessBinSpacing.inp.value = Number(row.hatchSpacing).toFixed(2);
    brightnessBinSpacing.valInput.value = Number(row.hatchSpacing).toFixed(2);
    brightnessBinCircleSpacing.inp.value = Number(row.circleSpacing).toFixed(2);
    brightnessBinCircleSpacing.valInput.value = Number(row.circleSpacing).toFixed(2);
    const hasCustomColor = typeof row.hatchColor === "string" && row.hatchColor.trim().length > 0;
    brightnessBinAutoToggle.checked = !hasCustomColor;
    brightnessBinColorInput.disabled = !hasCustomColor;
    brightnessBinColorInput.value = hasCustomColor
      ? sanitizeHexColor(row.hatchColor, "#111111")
      : "#111111";
    brightnessBinChipButtons.forEach((btn, idx) => {
      const active = idx === selectedBrightnessBin;
      btn.style.background = active ? "rgba(214,166,95,0.18)" : "rgba(255,255,255,0.06)";
      btn.style.color = active ? "#f7ead6" : "#d2dbe7";
      btn.style.borderColor = active ? "rgba(214,166,95,0.55)" : "rgba(255,255,255,0.22)";
    });
  }

  function updateBrightnessBinPatch(patch) {
    const row = currentBinEntry();
    if (!row) return;
    Object.assign(row, patch);
    applyBrightnessBinsToFaceSides();
    refreshBrightnessBinControls();
    refreshFaceControls();
    redrawSketch();
  }

  for (let bin = 0; bin < 10; bin += 1) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = `${bin * 10}-${(bin + 1) * 10}`;
    btn.style.cssText = "padding:6px 6px;border-radius:8px;border:1px solid rgba(255,255,255,0.22);background:rgba(255,255,255,0.06);color:#d2dbe7;font-size:11px;cursor:pointer;";
    btn.addEventListener("click", () => {
      selectedBrightnessBin = bin;
      refreshBrightnessBinControls();
    });
    brightnessBinChips.appendChild(btn);
    brightnessBinChipButtons.push(btn);
  }

  brightnessBinModeSelect.addEventListener("change", () => {
    updateBrightnessBinPatch({ hatchMode: brightnessBinModeSelect.value });
  });

  const bindBinSlider = (ui, key) => {
    const sync = (raw) => {
      const value = Math.max(ui.min, Math.min(ui.max, Number(raw)));
      ui.inp.value = value.toFixed(2);
      ui.valInput.value = value.toFixed(2);
      updateBrightnessBinPatch({ [key]: value });
    };
    ui.inp.addEventListener("input", () => sync(ui.inp.value));
    ui.valInput.addEventListener("change", () => sync(ui.valInput.value));
    ui.valInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter") sync(ui.valInput.value);
    });
  };
  bindBinSlider(brightnessBinSpacing, "hatchSpacing");
  bindBinSlider(brightnessBinCircleSpacing, "circleSpacing");

  brightnessBinAutoToggle.addEventListener("change", () => {
    if (brightnessBinAutoToggle.checked) {
      brightnessBinColorInput.disabled = true;
      updateBrightnessBinPatch({ hatchColor: null });
      return;
    }
    brightnessBinColorInput.disabled = false;
    updateBrightnessBinPatch({ hatchColor: brightnessBinColorInput.value });
  });

  brightnessBinColorInput.addEventListener("input", () => {
    if (brightnessBinAutoToggle.checked) {
      brightnessBinAutoToggle.checked = false;
      brightnessBinColorInput.disabled = false;
    }
    updateBrightnessBinPatch({ hatchColor: brightnessBinColorInput.value });
  });

  saveBinsBtn.addEventListener("click", () => {
    const ok = saveBrightnessProfileToStorage(labState.brightnessProfile);
    updateStatus("Hatch lab", ok ? "Brightness bins saved." : "Could not save brightness bins.");
  });

  loadBinsBtn.addEventListener("click", () => {
    labState.brightnessProfile = normalizeBrightnessProfile(readExportBrightnessProfileFromStorage());
    applyBrightnessBinsToFaceSides();
    refreshBrightnessBinControls();
    refreshFaceControls();
    redrawSketch();
    updateStatus("Hatch lab", "Brightness bins loaded.");
  });

  brightnessBinsSection.appendChild(brightnessBinsInfo);
  brightnessBinsSection.appendChild(brightnessBinChips);
  brightnessBinsSection.appendChild(brightnessBinModeLabel);
  brightnessBinsSection.appendChild(brightnessBinModeSelect);
  brightnessBinsSection.appendChild(brightnessBinSpacing.wrap);
  brightnessBinsSection.appendChild(brightnessBinCircleSpacing.wrap);
  brightnessBinsSection.appendChild(brightnessBinColorLabel);
  brightnessBinsSection.appendChild(brightnessBinColorControls);
  brightnessBinsSection.appendChild(brightnessBinActions);
  refreshBrightnessBinControls();
  const sceneActions = document.createElement("div");
  sceneActions.style.cssText = "display:flex;gap:8px;margin-top:14px;flex-wrap:wrap;";

  // Always built from the code and the URL, so that a copy saved in
  // localStorage cannot keep an outdated standard look alive.
  function buildBuiltInPreset() {
    return {
      name: BUILT_IN_PRESET_NAME,
      builtIn: true,
      globals: { ...DEFAULT_LOOK.hatching },
      paperOptions: { ...DEFAULT_LOOK.paper },
      visualOptions: { ...DEFAULT_LOOK.appearance },
      brightnessProfile: cloneBrightnessProfile(labState.brightnessProfile),
      studioPayload: decodeStudioPayloadFromSearch(searchParams),
    };
  }

  function readPresetStore() {
    let stored = null;
    try {
      stored = JSON.parse(window.localStorage.getItem(LAB_PRESETS_STORAGE_KEY));
    } catch (_error) {
      // Unreadable storage: start with the built-in preset only.
    }
    const presets = [];
    for (const preset of Array.isArray(stored?.presets) ? stored.presets : []) {
      if (preset.name !== BUILT_IN_PRESET_NAME) {
        presets.push(preset);
      } else if (!preset.builtIn) {
        // Saved before the built-in preset was protected: keep it under another name.
        presets.push({ ...preset, name: `${BUILT_IN_PRESET_NAME} (old)` });
      }
    }
    return {
      defaultPresetName: stored?.defaultPresetName || BUILT_IN_PRESET_NAME,
      presets: [buildBuiltInPreset(), ...presets],
    };
  }

  function writePresetStore(store) {
    try {
      window.localStorage.setItem(LAB_PRESETS_STORAGE_KEY, JSON.stringify(store));
      return true;
    } catch (_error) {
      return false;
    }
  }

  function buildCurrentStudioPayload() {
    if (!labState.studioState) {
      return null;
    }
    return {
      v: 3,
      s: labState.studioState.selectedFaceId,
      d: labState.studioState.sides.map((side) => ({
        id: side.id,
        mode: side.hatchMode,
        p: [
          Number(side.hatchSpacing.toFixed(2)),
          Number(side.circleSpacing.toFixed(2)),
        ],
        c: side.hatchColor || null,
      })),
    };
  }

  let frameColorInput = null;
  let backgroundColorInput = null;

  function applyPresetSnapshot(preset, rerender = true) {
    if (!preset) {
      return;
    }
    const globals = preset.globals || {};
    const globalKeys = [
      "hatchWidth",
      "hatchJitter",
      "hatchBend",
      "hatchEdgeInset",
      "hatchTrimRatio",
      "hatchMinVisible",
      "circleRadius",
      "circleJitter",
    ];
    for (const key of globalKeys) {
      if (Object.prototype.hasOwnProperty.call(globals, key)) {
        labGlobals[key] = globals[key];
      }
    }
    if (preset.paperOptions) {
      labState.paperOptions = {
        ...labState.paperOptions,
        ...preset.paperOptions,
      };
    }
    if (preset.brightnessProfile) {
      labState.brightnessProfile = normalizeBrightnessProfile(preset.brightnessProfile);
      applyBrightnessBinsToFaceSides();
      }
    if (preset.visualOptions) {
      labState.visualOptions = {
        ...labState.visualOptions,
        frameColor: sanitizeHexColor(preset.visualOptions.frameColor, labState.visualOptions.frameColor),
        backgroundColor: sanitizeHexColor(preset.visualOptions.backgroundColor, labState.visualOptions.backgroundColor),
        noiseEnabled: Boolean(preset.visualOptions.noiseEnabled),
        noiseOpacity: Math.min(0.6, Math.max(0, Number(preset.visualOptions.noiseOpacity ?? labState.visualOptions.noiseOpacity))),
        noiseFrequency: Math.min(3, Math.max(0.05, Number(preset.visualOptions.noiseFrequency ?? labState.visualOptions.noiseFrequency))),
        noiseOctaves: Math.min(5, Math.max(1, Math.round(Number(preset.visualOptions.noiseOctaves ?? labState.visualOptions.noiseOctaves)))),
        noiseSeed: Math.min(9999, Math.max(1, Math.round(Number(preset.visualOptions.noiseSeed ?? labState.visualOptions.noiseSeed)))),
      };
      applyLabBackgroundColor();
      if (frameColorInput) {
        frameColorInput.value = labState.visualOptions.frameColor;
      }
      if (backgroundColorInput) {
        backgroundColorInput.value = labState.visualOptions.backgroundColor;
      }
    }
    if (preset.studioPayload && labState.studioState) {
      const temp = new URLSearchParams();
      temp.set("studio", encodeURIComponent(JSON.stringify(preset.studioPayload)));
      applyLabStudioFromSearch(labState.studioState, temp);
    }
    refreshSceneSliderUi();
    if (rerender && labParsedScene) {
      refreshFaceControls();
      redrawSketch();
    }
  }

  const presetSection = document.createElement("div");
  presetSection.style.cssText = "margin-top:16px;padding-top:10px;border-top:1px dashed rgba(255,255,255,0.2);";
  const presetTitle = document.createElement("div");
  presetTitle.style.cssText = "font-size:12px;color:#9aa7b7;margin-bottom:8px;";
  presetTitle.textContent = "Named Presets";
  const presetNameInput = document.createElement("input");
  presetNameInput.type = "text";
  presetNameInput.placeholder = "Preset name";
  presetNameInput.style.cssText = "width:100%;margin-bottom:8px;background:#111822;color:#edf2f7;border:1px solid rgba(255,255,255,0.22);border-radius:6px;padding:6px;";
  const presetSelect = document.createElement("select");
  presetSelect.style.cssText = "width:100%;margin-bottom:8px;background:#111822;color:#edf2f7;border:1px solid rgba(255,255,255,0.22);border-radius:6px;padding:6px;";
  const presetButtons = document.createElement("div");
  presetButtons.style.cssText = "display:flex;gap:6px;flex-wrap:wrap;";

  const savePresetBtn = document.createElement("button");
  savePresetBtn.type = "button";
  savePresetBtn.textContent = "Save";
  savePresetBtn.style.cssText = "padding:7px 10px;border-radius:999px;border:1px solid rgba(255,255,255,0.22);background:rgba(255,255,255,0.08);color:#e6eef8;font-size:12px;cursor:pointer;";
  const loadPresetBtn = document.createElement("button");
  loadPresetBtn.type = "button";
  loadPresetBtn.textContent = "Load";
  loadPresetBtn.style.cssText = savePresetBtn.style.cssText;
  const setDefaultPresetBtn = document.createElement("button");
  setDefaultPresetBtn.type = "button";
  setDefaultPresetBtn.textContent = "Set Default";
  setDefaultPresetBtn.style.cssText = savePresetBtn.style.cssText;
  const deletePresetBtn = document.createElement("button");
  deletePresetBtn.type = "button";
  deletePresetBtn.textContent = "Delete";
  deletePresetBtn.style.cssText = "padding:7px 10px;border-radius:999px;border:1px solid rgba(255,255,255,0.22);background:rgba(180,60,60,0.22);color:#ffe5e5;font-size:12px;cursor:pointer;";

  let presetStore = readPresetStore();
  if (!writePresetStore(presetStore)) {
    updateStatus("Hatch lab", "Preset storage unavailable (localStorage write failed).");
  }

  function refreshSceneSliderUi() {
    for (const [key, ref] of sceneSliderRefs.entries()) {
      const value = Number(labGlobals[key]);
      if (!Number.isFinite(value)) continue;
      ref.inp.value = String(value);
      ref.valInput.value = formatSliderValue(ref.step, value);
    }
    if (labGlobals.hatchEdgeInset === null) {
      edgeInsetSlider.disabled = true;
      edgeInsetValueInput.disabled = true;
      edgeInsetValSpan.textContent = "auto";
      return;
    }
    const edge = Number(labGlobals.hatchEdgeInset);
    edgeInsetSlider.disabled = false;
    edgeInsetValueInput.disabled = false;
    edgeInsetSlider.value = String(edge);
    edgeInsetValueInput.value = edge.toFixed(1);
    edgeInsetValSpan.textContent = edge.toFixed(1);
  }

  function refreshPresetSelect() {
    const current = presetSelect.value;
    presetSelect.innerHTML = "";
    for (const preset of presetStore.presets) {
      const option = document.createElement("option");
      option.value = preset.name;
      option.textContent = preset.name === presetStore.defaultPresetName
        ? `${preset.name} (default)`
        : preset.name;
      presetSelect.appendChild(option);
    }
    if (presetStore.presets.some((preset) => preset.name === current)) {
      presetSelect.value = current;
    } else if (presetStore.defaultPresetName && presetStore.presets.some((preset) => preset.name === presetStore.defaultPresetName)) {
      presetSelect.value = presetStore.defaultPresetName;
    }
  }

  savePresetBtn.addEventListener("click", () => {
    const typedName = (presetNameInput.value || "").trim();
    const name = typedName || (presetSelect.value || "").trim();
    if (!name) {
      updateStatus("Hatch lab", "Enter a preset name first.");
      return;
    }
    if (name === BUILT_IN_PRESET_NAME) {
      updateStatus("Hatch lab", `'${BUILT_IN_PRESET_NAME}' is protected. Enter another preset name.`);
      return;
    }
    const nextPreset = {
      name,
      globals: { ...labGlobals },
      paperOptions: { ...labState.paperOptions },
      visualOptions: { ...labState.visualOptions },
      brightnessProfile: cloneBrightnessProfile(labState.brightnessProfile),
      studioPayload: buildCurrentStudioPayload(),
    };
    const existingIndex = presetStore.presets.findIndex((preset) => preset.name === name);
    if (existingIndex >= 0) {
      presetStore.presets[existingIndex] = nextPreset;
    } else {
      presetStore.presets.push(nextPreset);
    }
    if (!writePresetStore(presetStore)) {
      updateStatus("Hatch lab", "Could not save preset to localStorage.");
      return;
    }
    refreshPresetSelect();
    presetSelect.value = name;
    presetNameInput.value = name;
    updateStatus("Hatch lab", `Preset '${name}' saved.`);
  });

  loadPresetBtn.addEventListener("click", () => {
    const name = presetSelect.value;
    const preset = presetStore.presets.find((entry) => entry.name === name);
    if (!preset) {
      updateStatus("Hatch lab", "Select a preset to load.");
      return;
    }
    applyPresetSnapshot(preset, true);
    updateStatus("Hatch lab", `Preset '${name}' loaded.`);
  });

  setDefaultPresetBtn.addEventListener("click", () => {
    const name = presetSelect.value;
    if (!name) {
      return;
    }
    presetStore.defaultPresetName = name;
    if (!writePresetStore(presetStore)) {
      updateStatus("Hatch lab", "Could not persist default preset.");
      return;
    }
    refreshPresetSelect();
    presetSelect.value = name;
    updateStatus("Hatch lab", `Preset '${name}' set as default.`);
  });

  deletePresetBtn.addEventListener("click", () => {
    const name = presetSelect.value;
    if (!name) {
      return;
    }
    if (name === BUILT_IN_PRESET_NAME) {
      updateStatus("Hatch lab", `'${BUILT_IN_PRESET_NAME}' is protected.`);
      return;
    }
    presetStore.presets = presetStore.presets.filter((preset) => preset.name !== name);
    if (presetStore.defaultPresetName === name) {
      presetStore.defaultPresetName = BUILT_IN_PRESET_NAME;
    }
    if (!writePresetStore(presetStore)) {
      updateStatus("Hatch lab", "Could not persist preset deletion.");
      return;
    }
    refreshPresetSelect();
    updateStatus("Hatch lab", `Preset '${name}' deleted.`);
  });

  presetButtons.appendChild(savePresetBtn);
  presetButtons.appendChild(loadPresetBtn);
  presetButtons.appendChild(setDefaultPresetBtn);
  presetButtons.appendChild(deletePresetBtn);
  presetSection.appendChild(presetTitle);
  presetSection.appendChild(presetNameInput);
  presetSection.appendChild(presetSelect);
  presetSection.appendChild(presetButtons);

  const rerollSceneBtn = document.createElement("button");
  rerollSceneBtn.type = "button";
  rerollSceneBtn.textContent = "Re-roll Randomness";
  rerollSceneBtn.style.cssText = "padding:8px 10px;border-radius:999px;border:1px solid rgba(255,255,255,0.22);background:rgba(255,255,255,0.08);color:#e6eef8;font-size:12px;cursor:pointer;";
  rerollSceneBtn.addEventListener("click", () => {
    labGlobals.hatchSeed = sanitizeIntegerSeed(labGlobals.hatchSeed + 1);
    redrawSketch();
  });

  const copyParamsBtn = document.createElement("button");
  copyParamsBtn.type = "button";
  copyParamsBtn.textContent = "Copy Studio + Paper Params";
  copyParamsBtn.style.cssText = "padding:8px 10px;border-radius:999px;border:1px solid rgba(255,255,255,0.22);background:rgba(214,166,95,0.2);color:#f7ead6;font-size:12px;cursor:pointer;";
  copyParamsBtn.addEventListener("click", async () => {
    const gv = labGlobals;
    const parts = [
      `hatchWidth=${gv.hatchWidth.toFixed(2)}`,
      `hatchJitter=${gv.hatchJitter.toFixed(2)}`,
      `hatchBend=${gv.hatchBend.toFixed(2)}`,
      `hatchSeed=${Math.round(gv.hatchSeed)}`,
      `hatchTrimRatio=${gv.hatchTrimRatio.toFixed(2)}`,
      `hatchMinVisible=${gv.hatchMinVisible.toFixed(1)}`,
      `circleRadius=${gv.circleRadius.toFixed(2)}`,
      `circleJitter=${gv.circleJitter.toFixed(2)}`,
      `frameColor=${encodeURIComponent(labState.visualOptions.frameColor)}`,
      `bgColor=${encodeURIComponent(labState.visualOptions.backgroundColor)}`,
      `noiseEnabled=${labState.visualOptions.noiseEnabled ? "1" : "0"}`,
      `noiseOpacity=${Number(labState.visualOptions.noiseOpacity).toFixed(3)}`,
      `noiseFrequency=${Number(labState.visualOptions.noiseFrequency).toFixed(3)}`,
      `noiseOctaves=${Math.round(Number(labState.visualOptions.noiseOctaves))}`,
      `noiseSeed=${Math.round(Number(labState.visualOptions.noiseSeed))}`,
    ];
    if (labState.studioState) {
      const payload = {
        v: 3,
        s: labState.studioState.selectedFaceId,
        d: labState.studioState.sides.map((side) => ({
          id: side.id,
          mode: side.hatchMode,
          p: [
            Number(side.hatchSpacing.toFixed(2)),
            Number(side.circleSpacing.toFixed(2)),
          ],
          c: side.hatchColor || null,
        })),
      };
      parts.push(`studio=${encodeURIComponent(JSON.stringify(payload))}`);
    }
    const encodedPreset = encodePaperPresetForUrl(labState.paperOptions);
    if (encodedPreset) {
      parts.push(`preset=${encodeURIComponent(encodedPreset)}`);
    }
    if (gv.hatchEdgeInset !== null) parts.push(`hatchEdgeInset=${gv.hatchEdgeInset.toFixed(1)}`);
    const paramStr = "?" + parts.join("&");
    window.lastLabGlobals = { ...gv };
    try {
      await navigator.clipboard.writeText(paramStr);
      updateStatus("Hatch lab", `Copied: ${paramStr}`);
    } catch (_e) {
      updateStatus("Hatch lab", `Params stored in window.lastLabGlobals — clipboard blocked.`);
    }
  });

  sceneActions.appendChild(rerollSceneBtn);
  sceneActions.appendChild(copyParamsBtn);

  const BTN_STYLE_DOWNLOAD = "padding:8px 10px;border-radius:999px;border:1px solid rgba(255,255,255,0.22);background:rgba(255,255,255,0.08);color:#e6eef8;font-size:12px;cursor:pointer;";

  // The sketch as a file, without the outline of the selected side.
  function currentSketchSvg(drawing = labParsedScene) {
    return currentArtwork().toSvg(drawing);
  }

  const downloadLabSvgBtn = document.createElement("button");
  downloadLabSvgBtn.type = "button";
  downloadLabSvgBtn.textContent = "Download SVG";
  downloadLabSvgBtn.style.cssText = BTN_STYLE_DOWNLOAD;
  downloadLabSvgBtn.addEventListener("click", () => {
    if (!labParsedScene) return;
    const svg = currentSketchSvg();
    const timestamp = new Date().toISOString().replaceAll(":", "-");
    downloadTextAsFile(svg, `camogli-studio-${timestamp}.svg`, "image/svg+xml;charset=utf-8");
    updateStatus("Studio SVG downloaded", "Full export including shadows.");
  });

  const downloadLabSvgNoShadowBtn = document.createElement("button");
  downloadLabSvgNoShadowBtn.type = "button";
  downloadLabSvgNoShadowBtn.textContent = "Download SVG (no shadows)";
  downloadLabSvgNoShadowBtn.style.cssText = BTN_STYLE_DOWNLOAD;
  downloadLabSvgNoShadowBtn.addEventListener("click", () => {
    if (!labParsedScene) return;
    const svg = currentSketchSvg({ ...labParsedScene, shadows: [] });
    const timestamp = new Date().toISOString().replaceAll(":", "-");
    downloadTextAsFile(svg, `camogli-studio-noshadows-${timestamp}.svg`, "image/svg+xml;charset=utf-8");
    updateStatus("Studio SVG downloaded", "Export with drop shadows omitted.");
  });

  sceneActions.appendChild(downloadLabSvgBtn);
  sceneActions.appendChild(downloadLabSvgNoShadowBtn);

  const resetStudioStateBtn = document.createElement("button");
  resetStudioStateBtn.type = "button";
  resetStudioStateBtn.textContent = "Reset Saved State";
  resetStudioStateBtn.style.cssText = BTN_STYLE_DOWNLOAD;
  resetStudioStateBtn.addEventListener("click", resetSavedState);
  sceneActions.appendChild(resetStudioStateBtn);

  const paperSection = document.createElement("div");
  paperSection.style.cssText = "margin-top:16px;padding-top:10px;border-top:1px dashed rgba(255,255,255,0.2);";
  const paperTitle = document.createElement("div");
  paperTitle.style.cssText = "font-size:12px;color:#9aa7b7;margin-bottom:8px;";
  paperTitle.textContent = "Paper Texture";
  paperSection.appendChild(paperTitle);

  function createPaperSlider(labelText, key, min, max, step, digits = 2) {
    const wrap = document.createElement("div");
    wrap.style.marginBottom = "10px";
    const lbl = document.createElement("label");
    lbl.style.cssText = "display:flex;justify-content:space-between;font-size:12px;color:#d2dbe7;";
    lbl.textContent = labelText;
    const valSpan = document.createElement("span");
    valSpan.textContent = Number(labState.paperOptions[key]).toFixed(digits);
    lbl.appendChild(valSpan);
    const inp = document.createElement("input");
    inp.type = "range";
    inp.min = String(min);
    inp.max = String(max);
    inp.step = String(step);
    inp.value = String(labState.paperOptions[key]);
    inp.style.width = "100%";
    inp.addEventListener("input", () => {
      const v = Number(inp.value);
      labState.paperOptions[key] = v;
      valSpan.textContent = v.toFixed(digits);
      redrawSketch();
    });
    wrap.appendChild(lbl);
    wrap.appendChild(inp);
    return wrap;
  }

  function createPaperColor(labelText, key) {
    const wrap = document.createElement("div");
    wrap.style.marginBottom = "10px";
    const lbl = document.createElement("label");
    lbl.style.cssText = "display:block;font-size:12px;color:#d2dbe7;margin-bottom:4px;";
    lbl.textContent = labelText;
    const inp = document.createElement("input");
    inp.type = "color";
    inp.value = String(labState.paperOptions[key]);
    inp.style.width = "100%";
    inp.addEventListener("input", () => {
      labState.paperOptions[key] = inp.value;
      redrawSketch();
    });
    wrap.appendChild(lbl);
    wrap.appendChild(inp);
    return wrap;
  }

  function createPaperSelect(labelText, key, options) {
    const wrap = document.createElement("div");
    wrap.style.marginBottom = "10px";
    const lbl = document.createElement("label");
    lbl.style.cssText = "display:block;font-size:12px;color:#d2dbe7;margin-bottom:4px;";
    lbl.textContent = labelText;
    const select = document.createElement("select");
    select.style.cssText = "width:100%;background:#111822;color:#edf2f7;border:1px solid rgba(255,255,255,0.22);border-radius:6px;padding:6px;";
    options.forEach((entry) => {
      const option = document.createElement("option");
      option.value = entry;
      option.textContent = entry;
      select.appendChild(option);
    });
    select.value = String(labState.paperOptions[key] || options[0]);
    select.addEventListener("change", () => {
      labState.paperOptions[key] = select.value;
      redrawSketch();
    });
    wrap.appendChild(lbl);
    wrap.appendChild(select);
    return wrap;
  }

  paperSection.appendChild(createPaperSlider("Seed A", "seedA", 1, 9999, 1, 0));
  paperSection.appendChild(createPaperSlider("Seed B", "seedB", 1, 9999, 1, 0));
  paperSection.appendChild(createPaperColor("Paper Color", "paperColor"));
  paperSection.appendChild(createPaperSlider("Fine Grain Frequency", "grainFreq", 0.2, 2.2, 0.01, 2));
  paperSection.appendChild(createPaperSlider("Fine Grain Opacity", "grainOpacity", 0, 0.8, 0.01, 2));
  paperSection.appendChild(createPaperSlider("Stain Frequency", "stainFreq", 0.005, 0.12, 0.001, 3));
  paperSection.appendChild(createPaperSlider("Stain Opacity", "stainOpacity", 0, 0.8, 0.01, 2));
  paperSection.appendChild(createPaperSlider("Blob Stain Frequency", "stainBlobFreq", 0.001, 0.03, 0.001, 3));
  paperSection.appendChild(createPaperSlider("Blob Stain Opacity", "stainBlobOpacity", 0, 0.9, 0.01, 2));
  paperSection.appendChild(createPaperSlider("Blob Stain Blur", "stainBlobBlur", 0, 10, 0.1, 1));
  paperSection.appendChild(createPaperSlider("Soft Blur", "softBlur", 0, 3, 0.05, 2));
  paperSection.appendChild(createPaperSlider("Contrast Slope", "contrast", 0.35, 1.4, 0.01, 2));
  paperSection.appendChild(createPaperSelect("Stain Mix Mode", "stainMixMode", ["multiply", "darken", "overlay", "soft-light", "hard-light", "screen"]));

  const appearanceSection = document.createElement("div");
  appearanceSection.style.cssText = "margin-top:16px;padding-top:10px;border-top:1px dashed rgba(255,255,255,0.2);";
  const appearanceTitle = document.createElement("div");
  appearanceTitle.style.cssText = "font-size:12px;color:#9aa7b7;margin-bottom:8px;";
  appearanceTitle.textContent = "Frame & Background";
  appearanceSection.appendChild(appearanceTitle);

  const frameColorWrap = document.createElement("div");
  frameColorWrap.style.marginBottom = "10px";
  const frameColorLabel = document.createElement("label");
  frameColorLabel.style.cssText = "display:block;font-size:12px;color:#d2dbe7;margin-bottom:4px;";
  frameColorLabel.textContent = "Margin Color";
  frameColorInput = document.createElement("input");
  frameColorInput.type = "color";
  frameColorInput.value = sanitizeHexColor(labState.visualOptions.frameColor, EXPORT_FRAME_COLOR);
  frameColorInput.style.width = "100%";
  frameColorInput.addEventListener("input", () => {
    labState.visualOptions.frameColor = sanitizeHexColor(frameColorInput.value, labState.visualOptions.frameColor);
    redrawSketch();
  });
  frameColorWrap.appendChild(frameColorLabel);
  frameColorWrap.appendChild(frameColorInput);

  const backgroundColorWrap = document.createElement("div");
  backgroundColorWrap.style.marginBottom = "10px";
  const backgroundColorLabel = document.createElement("label");
  backgroundColorLabel.style.cssText = "display:block;font-size:12px;color:#d2dbe7;margin-bottom:4px;";
  backgroundColorLabel.textContent = "Background Color";
  backgroundColorInput = document.createElement("input");
  backgroundColorInput.type = "color";
  backgroundColorInput.value = sanitizeHexColor(labState.visualOptions.backgroundColor, EXPORT_BACKGROUND_COLOR);
  backgroundColorInput.style.width = "100%";
  backgroundColorInput.addEventListener("input", () => {
    labState.visualOptions.backgroundColor = sanitizeHexColor(backgroundColorInput.value, labState.visualOptions.backgroundColor);
    applyLabBackgroundColor();
    redrawSketch();
  });
  backgroundColorWrap.appendChild(backgroundColorLabel);
  backgroundColorWrap.appendChild(backgroundColorInput);

  appearanceSection.appendChild(frameColorWrap);
  appearanceSection.appendChild(backgroundColorWrap);

  function createAppearanceSlider(labelText, key, min, max, step, digits = 2) {
    const wrap = document.createElement("div");
    wrap.style.marginBottom = "10px";
    const lbl = document.createElement("label");
    lbl.style.cssText = "display:flex;justify-content:space-between;font-size:12px;color:#d2dbe7;";
    lbl.textContent = labelText;
    const valSpan = document.createElement("span");
    valSpan.textContent = Number(labState.visualOptions[key]).toFixed(digits);
    lbl.appendChild(valSpan);
    const inp = document.createElement("input");
    inp.type = "range";
    inp.min = String(min);
    inp.max = String(max);
    inp.step = String(step);
    inp.value = String(labState.visualOptions[key]);
    inp.style.width = "100%";
    inp.addEventListener("input", () => {
      const value = Number(inp.value);
      labState.visualOptions[key] = value;
      valSpan.textContent = value.toFixed(digits);
      redrawSketch();
    });
    wrap.appendChild(lbl);
    wrap.appendChild(inp);
    return wrap;
  }

  function onSelectFace(faceId) {
    if (!labState.studioState) {
      return;
    }
    labState.studioState.selectedFaceId = faceId;
    refreshFaceControls();
    redrawSketch();
  }

  function loadParsedScene(parsedScene) {
    labParsedScene = parsedScene;
    if (!labParsedScene) {
      return;
    }
    labState.paperOptions.width = labParsedScene.width;
    labState.paperOptions.height = labParsedScene.height;
    labState.studioState = buildLabStudioState(labParsedScene);
    const defaultPreset = presetStore.presets.find((preset) => preset.name === presetStore.defaultPresetName)
      || presetStore.presets.find((preset) => preset.name === BUILT_IN_PRESET_NAME)
      || null;
    if (defaultPreset) {
      applyPresetSnapshot(defaultPreset, false);
    }
    applyLabStudioFromSearch(labState.studioState, searchParams);
    applyBrightnessBinsToFaceSides();
    refreshPresetSelect();
    refreshFaceControls();
    redrawSketch();
  }

  const globalAccordion = createAccordion("Global Hatch", true);
  globalAccordion.content.appendChild(sceneSlidersRoot);

  const sideAccordion = createAccordion("Selected Side", true);
  sideAccordion.content.appendChild(faceSection);

  const brightnessBinsAccordion = createAccordion("Brightness Bins", true);
  brightnessBinsAccordion.content.appendChild(brightnessBinsSection);

  const paperAccordion = createAccordion("Paper", false);
  paperAccordion.content.appendChild(paperSection);

  const appearanceAccordion = createAccordion("Appearance", false);
  appearanceAccordion.content.appendChild(appearanceSection);

  const presetAccordion = createAccordion("Presets", false);
  presetAccordion.content.appendChild(presetSection);

  const actionsAccordion = createAccordion("Actions", true);
  actionsAccordion.content.appendChild(sceneActions);

  sceneSection.appendChild(globalAccordion.details);
  sceneSection.appendChild(sideAccordion.details);
  sceneSection.appendChild(brightnessBinsAccordion.details);
  sceneSection.appendChild(paperAccordion.details);
  sceneSection.appendChild(appearanceAccordion.details);
  sceneSection.appendChild(presetAccordion.details);
  sceneSection.appendChild(actionsAccordion.details);
  // Brightness Bins is the primary hatch-authoring surface.
  // Keep the embedded Hatching Debug tab available for preview only.

  pane.appendChild(title);
  pane.appendChild(hint);
  pane.appendChild(sceneSection);

  container.appendChild(previewPane);
  container.appendChild(pane);

  // Restore canvas to container and fire global resize handler when studio closes
  function teardown() {
    window.removeEventListener("resize", onResize);
    studioActive = false;
    // Restore #app to its grid position
    container.style.position = "";
    container.style.inset = "";
    container.style.height = "";
    container.style.display = "";
    container.style.gridTemplateColumns = "";
    container.style.alignItems = "";
    container.style.justifyItems = "";
    container.style.alignContent = "";
    container.style.justifyContent = "";
    container.style.background = "";
    container.style.overflow = "";
    // Return canvas to #app
    container.appendChild(canvas3d);
    canvas3d.style.cssText = "";
    // Restore 3D sidebar
    const mainHud = document.querySelector("aside.hud");
    if (mainHud) mainHud.style.display = "";
    applyCanvasFrame();
  }

  function onResize() {
    if (studioGeneration !== myGeneration) return;
    if (currentView === "3d") {
      resizeCanvasToPane();
    }
    redrawSketch();
  }

  applyLabBackgroundColor();
  window.addEventListener("resize", onResize);

  if (initialParsedScene && initialParsedScene.faces?.length) {
    const sceneToLoad = noShadows ? { ...initialParsedScene, shadows: [] } : initialParsedScene;
    loadParsedScene(sceneToLoad);
    const shadowNote = noShadows ? " — shadows hidden" : "";
    updateStatus("Hatch lab", `Loaded ${initialParsedScene.faces.length} faces from latest export${shadowNote}.`);
  } else {
    const fallbackScene = window.lastCamogliSvgExport
      ? buildLabSceneFromExportData(window.lastCamogliSvgExport)
      : null;
    if (fallbackScene?.faces?.length) {
      const sceneToLoad = noShadows ? { ...fallbackScene, shadows: [] } : fallbackScene;
      loadParsedScene(sceneToLoad);
      const shadowNote = noShadows ? " — shadows hidden" : "";
      updateStatus("Hatch lab", `Loaded ${fallbackScene.faces.length} faces from last export${shadowNote}.`);
    } else {
      updateStatus("Hatch lab", "Export from 3D first, then studio opens with that scene.");
    }
  }

  // Start in sketch view; 3D renders on first switch
  switchToView("sketch");

  return { toSvg: () => currentSketchSvg() };
}

function getPolygonClipping() {
  return window.polygonClipping || null;
}

function screenPointsToPcPolygon(screenPoints) {
  const sanitized = sanitizeScreenPolygon(screenPoints);
  if (!sanitized) {
    return null;
  }
  return [
    [
      sanitized.map((point) => [point.x, point.y]),
    ],
  ];
}

function pcRingToScreenPoints(ring) {
  return ring.map((point) => ({ x: point[0], y: point[1] }));
}

function polygonArea(points) {
  let sum = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) * 0.5;
}

function multiPolygonToScreenPolygons(multiPolygon) {
  const polygons = [];
  if (!Array.isArray(multiPolygon)) {
    return polygons;
  }

  for (const polygon of multiPolygon) {
    if (!Array.isArray(polygon) || polygon.length === 0) {
      continue;
    }
    const outer = polygon[0];
    if (!Array.isArray(outer) || outer.length < 3) {
      continue;
    }
    const screenPoly = sanitizeScreenPolygon(pcRingToScreenPoints(outer));
    if (!screenPoly || polygonArea(screenPoly) < 4) {
      continue;
    }
    polygons.push(screenPoly);
  }

  return polygons;
}

function safePolygonOp(polygonClipping, operation, ...args) {
  try {
    return polygonClipping[operation](...args);
  } catch {
    return null;
  }
}

function clipFacesByScreenOcclusion(faces) {
  const polygonClipping = getPolygonClipping();
  if (!polygonClipping || faces.length === 0) {
    return faces
      .map((face) => {
        const polygon = sanitizeScreenPolygon(face.screenPoints);
        return polygon ? { ...face, clippedScreenPolygons: [polygon] } : null;
      })
      .filter(Boolean);
  }

  const nearToFar = faces.slice().sort((a, b) => a.depth - b.depth);
  const clippedFaces = [];
  let occlusion = null;

  for (const face of nearToFar) {
    const facePolygon = screenPointsToPcPolygon(face.screenPoints);
    if (!facePolygon) {
      continue;
    }
    let visiblePart = facePolygon;
    if (occlusion) {
      visiblePart = safePolygonOp(polygonClipping, "difference", facePolygon, occlusion);
      if (!visiblePart) {
        clippedFaces.push({
          ...face,
          clippedScreenPolygons: [sanitizeScreenPolygon(face.screenPoints)].filter(Boolean),
        });
        occlusion = safePolygonOp(polygonClipping, "union", occlusion, facePolygon) || occlusion;
        continue;
      }
    }

    const clippedScreenPolygons = multiPolygonToScreenPolygons(visiblePart);
    if (clippedScreenPolygons.length > 0) {
      clippedFaces.push({
        ...face,
        clippedScreenPolygons,
      });
    }

    occlusion = occlusion ? (safePolygonOp(polygonClipping, "union", occlusion, facePolygon) || occlusion) : facePolygon;
  }

  clippedFaces.sort((a, b) => b.depth - a.depth);
  const minimumExpected = Math.max(6, Math.floor(faces.length * 0.4));
  if (clippedFaces.length < minimumExpected) {
    return faces.map((face) => ({ ...face, clippedScreenPolygons: [face.screenPoints] }));
  }
  return clippedFaces;
}

// --- Drop shadows from the scene light ---
//
// A drop shadow is the part of a receiving surface (the floor or one side of a
// cube) that other cubes hide from the key light. It is computed exactly:
// every casting cube is projected along the light onto the plane of the
// receiver. A cube is convex, so its shadow is the convex hull of the projected
// corners. The rest is polygon clipping, first in the 2D coordinates of the
// receiver's plane, then on the drawing.

// Heights above a receiver plane below this count as contact, in world units.
const SHADOW_CONTACT_EPSILON = 1e-3;
// Surfaces that the light only grazes (sine of the angle) count as shaded.
const SHADOW_GRAZING_LIMIT = 1e-3;
const SHADOW_MIN_AREA_PX = 4;

function keyLightDirection() {
  // The key light is directional: all its rays run parallel to this vector.
  const lightPosition = keyLight.getWorldPosition(new THREE.Vector3());
  return keyLight.target.getWorldPosition(new THREE.Vector3()).sub(lightPosition).normalize();
}

// Convex hull of 2D points (monotone chain).
function convexHull2D(points) {
  const sorted = points.slice().sort((a, b) => (a.x === b.x ? a.y - b.y : a.x - b.x));
  const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const halfHull = (ordered) => {
    const half = [];
    for (const point of ordered) {
      while (half.length >= 2 && cross(half[half.length - 2], half[half.length - 1], point) <= 0) {
        half.pop();
      }
      half.push(point);
    }
    half.pop();
    return half;
  };
  return halfHull(sorted).concat(halfHull(sorted.reverse()));
}

// A receiver is a flat convex surface with its own 2D coordinate system.
function buildShadowReceiver(target, worldPoints, normal) {
  const origin = worldPoints[0];
  const axisU = worldPoints[1].clone().sub(origin).normalize();
  const axisV = normal.clone().cross(axisU);
  const toPlane = (point) => {
    const offset = point.clone().sub(origin);
    return { x: offset.dot(axisU), y: offset.dot(axisV) };
  };
  return {
    target,
    normal,
    heightOf: (point) => point.clone().sub(origin).dot(normal),
    toPlane,
    toWorld: ([u, v]) => origin.clone().addScaledVector(axisU, u).addScaledVector(axisV, v),
    outline: worldPoints.map(toPlane),
  };
}

function buildFloorShadowReceiver() {
  const { x, z } = FLOOR_HALF_SIZE;
  const corners = [[-x, -z], [-x, z], [x, z], [x, -z]].map(([cornerX, cornerZ]) => new THREE.Vector3(cornerX, SHADOW_PLANE_Y, cornerZ));
  return buildShadowReceiver({ kind: "floor" }, corners, new THREE.Vector3(0, 1, 0));
}

function buildFaceShadowReceiver(face) {
  const [a, b, c, d] = face.worldPoints.map((point) => new THREE.Vector3(point.x, point.y, point.z));
  const normal = b.clone().sub(a).cross(d.clone().sub(a)).normalize();
  return buildShadowReceiver({ kind: "cube", cubeIndex: face.cubeIndex, faceName: face.faceName }, [a, b, c, d], normal);
}

// Shadow of one cube on the receiver's infinite plane, or null if the cube does
// not rise above that plane. Only the part of the cube on the lit side casts a
// shadow, so edges that pass through the plane are cut there.
function projectCubeShadow(vertices, receiver, lightDirection) {
  const heights = vertices.map((vertex) => receiver.heightOf(vertex));
  if (Math.max(...heights) < SHADOW_CONTACT_EPSILON) {
    return null;
  }

  const descent = -lightDirection.dot(receiver.normal);
  const points = [];
  vertices.forEach((vertex, index) => {
    if (heights[index] >= 0) {
      points.push(vertex.clone().addScaledVector(lightDirection, heights[index] / descent));
    }
  });
  for (const [a, b] of CUBE_EDGE_PAIRS) {
    if ((heights[a] < 0) !== (heights[b] < 0)) {
      points.push(vertices[a].clone().lerp(vertices[b], heights[a] / (heights[a] - heights[b])));
    }
  }

  const hull = convexHull2D(points.map(receiver.toPlane));
  return hull.length >= 3 ? hull : null;
}

// polygon-clipping throws on corners that almost coincide, which touching cubes
// produce often. Snapping the corners to a grid resolves that; a coarser grid is
// tried only if a finer one fails.
const CLIP_GRID_SIZES = [1e-6, 1e-5, 1e-4, 1e-3, 1e-2];

function clipPolygons(operation, ...multiPolygons) {
  let lastError = null;
  for (const grid of CLIP_GRID_SIZES) {
    const snapped = multiPolygons.map((multiPolygon) => multiPolygon.map((polygon) => polygon.map((ring) => (
      ring.map(([x, y]) => [Math.round(x / grid) * grid, Math.round(y / grid) * grid])
    ))));
    try {
      return getPolygonClipping()[operation](...snapped);
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(`Drop shadow ${operation} failed: ${lastError.message}`);
}

function pointsToPcPolygon(points) {
  return [[points.map((point) => [point.x, point.y])]];
}

// All shadows on one receiver, merged and clipped to its outline, in plane
// coordinates. Merging keeps overlapping shadows from being hatched twice.
function buildReceiverShadow(receiver, cubes, lightDirection) {
  if (-lightDirection.dot(receiver.normal) < SHADOW_GRAZING_LIMIT) {
    return [];
  }
  const hulls = [];
  for (const cube of cubes) {
    // A cube is convex and never casts a shadow on its own lit sides.
    if (cube.cubeIndex === receiver.target.cubeIndex) {
      continue;
    }
    const hull = projectCubeShadow(cube.vertices, receiver, lightDirection);
    if (hull) {
      hulls.push(pointsToPcPolygon(hull));
    }
  }
  if (hulls.length === 0) {
    return [];
  }
  return clipPolygons("intersection", pointsToPcPolygon(receiver.outline), clipPolygons("union", ...hulls));
}

// Drops slivers and returns plain areas: { target, polygon, holes }.
function multiPolygonToShadowAreas(multiPolygon, target) {
  const areas = [];
  for (const [outer, ...inner] of multiPolygon) {
    const polygon = sanitizeScreenPolygon(pcRingToScreenPoints(outer));
    if (!polygon || polygonArea(polygon) < SHADOW_MIN_AREA_PX) {
      continue;
    }
    const holes = inner.map((ring) => sanitizeScreenPolygon(pcRingToScreenPoints(ring))).filter(Boolean);
    areas.push({ target, polygon, holes });
  }
  return areas;
}

// Visible drop shadows of the current scene in drawing coordinates. `faces` are
// the visible cube sides from clipFacesByScreenOcclusion.
function buildSceneShadows(width, height, faces) {
  if (!getPolygonClipping()) {
    throw new Error("Drop shadows need polygon-clipping.umd.min.js, which is not loaded.");
  }
  const lightDirection = keyLightDirection();
  const cubes = cubeObjects.map((cube, cubeIndex) => ({ cubeIndex, vertices: cubeWorldVertices(cube) }));
  // Straight lines stay straight in the camera projection, so corners suffice.
  const toDrawing = (receiver, multiPolygon) => multiPolygon.map((polygon) => polygon.map((ring) => ring.map((point) => {
    const { x, y } = projectWorldToSvg(receiver.toWorld(point), width, height);
    return [x, y];
  })));

  const shadows = [];
  const floor = buildFloorShadowReceiver();
  const floorShadow = buildReceiverShadow(floor, cubes, lightDirection);
  if (floorShadow.length > 0) {
    const silhouettes = cubes.map(({ vertices }) => pointsToPcPolygon(convexHull2D(vertices.map((vertex) => projectWorldToSvg(vertex, width, height)))));
    const visible = clipPolygons("difference", toDrawing(floor, floorShadow), ...silhouettes);
    shadows.push(...multiPolygonToShadowAreas(visible, floor.target));
  }

  for (const face of faces) {
    const receiver = buildFaceShadowReceiver(face);
    const faceShadow = buildReceiverShadow(receiver, cubes, lightDirection);
    if (faceShadow.length === 0) {
      continue;
    }
    const drawnShadow = toDrawing(receiver, faceShadow);
    for (const polygon of face.clippedScreenPolygons) {
      const visible = clipPolygons("intersection", drawnShadow, pointsToPcPolygon(polygon));
      shadows.push(...multiPolygonToShadowAreas(visible, receiver.target));
    }
  }
  return shadows;
}

function cubeWorldVertices(cube) {
  const { mesh, edge } = cube;
  return CUBE_LOCAL_VERTICES.map((vertex) => (
    vertex.clone().multiplyScalar(edge).applyQuaternion(mesh.quaternion).add(mesh.position)
  ));
}

function buildVisibleFaceData(width, height) {
  const meshes = cubeObjects.map((cube) => cube.mesh);
  const faces = [];

  for (let cubeIndex = 0; cubeIndex < cubeObjects.length; cubeIndex += 1) {
    const cube = cubeObjects[cubeIndex];
    const vertices = cubeWorldVertices(cube);

    for (const faceDef of CUBE_FACE_DEFS) {
      const worldFace = faceDef.indices.map((index) => vertices[index]);
      const faceCenter = averagePoint(worldFace);
      const worldNormal = faceDef.normal.clone().applyQuaternion(cube.mesh.quaternion).normalize();
      const cameraVector = camera.position.clone().sub(faceCenter);

      if (worldNormal.dot(cameraVector) <= 0) {
        continue;
      }

      if (!isFaceVisibleFromCamera(worldFace, faceCenter, cube.mesh, meshes)) {
        continue;
      }

      const screenPoints = worldFace.map((point) => projectWorldToSvg(point, width, height));
      const facePolygon = sanitizeScreenPolygon(screenPoints);
      if (!facePolygon) {
        continue;
      }
      const lightVisibilities = {
        key: faceLightVisibility(worldFace, faceCenter, worldNormal, cube.mesh, meshes, keyLight.position),
        fill: faceLightVisibility(worldFace, faceCenter, worldNormal, cube.mesh, meshes, fillLight.position),
        rim: faceLightVisibility(worldFace, faceCenter, worldNormal, cube.mesh, meshes, rimLight.position),
      };
      const brightness = computeFaceBrightness(worldNormal, faceCenter, lightVisibilities);
      const shadowStrength = clamp01(1 - (lightVisibilities.key * 0.82 + lightVisibilities.fill * 0.12 + lightVisibilities.rim * 0.06));

      faces.push({
        cubeIndex,
        faceName: faceDef.name,
        brightness,
        shadowStrength,
        lightVisibilities,
        worldPoints: worldFace.map((point) => ({ x: point.x, y: point.y, z: point.z })),
        screenPoints: facePolygon,
        depth: faceCenter.distanceToSquared(camera.position),
      });
    }
  }

  faces.sort((a, b) => b.depth - a.depth);
  return faces;
}

const PAPER_BG_PRESET_STORAGE_KEY = "paperBackgroundDebugPreset.v1";

// Paper of the live 3D view: the standard, or the preset saved in the paper lab.
function readLivePaperOptions() {
  return { ...STANDARD_PAPER, ...readPaperBackgroundPresetFromStorage() };
}

function readPaperBackgroundPresetFromStorage() {
  if (RELEASE_MODE) {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(PAPER_BG_PRESET_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch (_error) {
    return null;
  }
}

// The current view as data: visible sides and drop shadows in drawing coordinates.
function captureSceneData() {
  const { width, height } = getExportFrameSize();
  renderer.render(scene, camera);
  const rawFaces = buildVisibleFaceData(width, height);
  const faces = clipFacesByScreenOcclusion(rawFaces);
  const shadows = buildSceneShadows(width, height, faces);
  return { camera: getCurrentView(), width, height, rawFaces, faces, shadows };
}

function downloadTextAsFile(text, filename, mimeType) {
  const blob = new Blob([text], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1200);
}

let finalArtRendered = false;

function finalizeReleaseArtwork(reason = "settled") {
  if (!RELEASE_AUTO_FINALIZE || finalArtRendered) {
    return;
  }
  try {
    const data = captureSceneData();
    const svg = new Artwork(DEFAULT_LOOK).toSvg(buildLabSceneFromExportData(data));
    window.lastCamogliSvgMarkup = svg;
    window.lastCamogliSvgExport = data;

    if (container) {
      const host = document.createElement("div");
      host.style.position = "fixed";
      host.style.inset = "0";
      host.style.display = "grid";
      host.style.placeItems = "center";
      host.style.background = "#ffffff";
      host.innerHTML = svg;
      const svgEl = host.querySelector("svg");
      if (svgEl) {
        svgEl.style.width = "100%";
        svgEl.style.height = "100%";
        svgEl.style.display = "block";
        svgEl.setAttribute("preserveAspectRatio", "xMidYMid meet");
      }
      container.innerHTML = "";
      container.appendChild(host);
    }

    if (statusNode) {
      statusNode.innerHTML = `<strong>Final artwork ready</strong> - ${reason}; ${data.faces.length} faces, ${data.shadows.length} shadows.`;
    }

    Seed.renderPreview();

    finalArtRendered = true;
  } catch (error) {
    console.error("Final artwork render failed", error);
    const detail = error instanceof Error ? error.message : String(error);
    updateStatus("Finalize failed", detail);
  }
}

// Runs an export of the current view and reports a failure in the status line.
function runSceneExport(exportData) {
  try {
    if (cubeObjects.length < CUBE_COUNT) {
      updateStatus("Export blocked", `Wait for full spawn (${cubeObjects.length}/${CUBE_COUNT}).`);
      return;
    }
    exportData(captureSceneData());
  } catch (error) {
    console.error("SVG export failed", error);
    const detail = error instanceof Error ? error.message : String(error);
    updateStatus("Export failed", `Could not build SVG from current camera view. ${detail}`);
  }
}

// Draws the captured scene and, in the studio, opens it in the "Sketch" tab.
// The returned SVG is the same as from "Download SVG" there.
function drawSceneData(data, noShadows = false) {
  const drawing = buildLabSceneFromExportData(data);
  window.lastCamogliSvgExport = data;
  const svg = RELEASE_MODE
    ? new Artwork(DEFAULT_LOOK).toSvg(noShadows ? { ...drawing, shadows: [] } : drawing)
    : initSvgHatchingLab(drawing, noShadows).toSvg();
  window.lastCamogliSvgMarkup = svg;
  return svg;
}

function exportFilename(prefix) {
  return `${prefix}-${new Date().toISOString().replaceAll(":", "-")}.svg`;
}

function exportSceneToSvg() {
  runSceneExport((data) => {
    downloadTextAsFile(drawSceneData(data), exportFilename("camogli-cubes"), "image/svg+xml;charset=utf-8");
    updateStatus("SVG exported", `${data.faces.length} visible faces and ${data.shadows.length} drop shadows.`);
  });
}

function exportSceneToSvgNoShadows() {
  runSceneExport((data) => {
    drawSceneData(data, true);
    updateStatus("Studio opened (no shadows)", `${data.faces.length} visible faces, shadows hidden.`);
  });
}

function exportGrayscaleSceneToSvg() {
  runSceneExport((data) => {
    const artwork = new Artwork({ ...DEFAULT_LOOK, faceStyle: "flat", shadowStyle: selectedShadowStyle() });
    downloadTextAsFile(artwork.toSvg(buildLabSceneFromExportData(data)), exportFilename("camogli-cubes-grayscale"), "image/svg+xml;charset=utf-8");
    updateStatus("SVG exported", `${data.faces.length} visible faces and ${data.shadows.length} drop shadows.`);
  });
}

function applyView(view) {
  camera.position.set(view.camera.x, view.camera.y, view.camera.z);
  controls.target.set(view.target.x, view.target.y, view.target.z);
  controls.update();
}

function getCurrentView() {
  return {
    camera: {
      x: camera.position.x,
      y: camera.position.y,
      z: camera.position.z,
    },
    target: {
      x: controls.target.x,
      y: controls.target.y,
      z: controls.target.z,
    },
  };
}

function loadDefaultView() {
  if (RELEASE_MODE) {
    // Studio-saved views would make tokens differ between browsers.
    return FALLBACK_VIEW;
  }
  try {
    const saved = window.localStorage.getItem(VIEW_STORAGE_KEY);
    if (!saved) {
      return FALLBACK_VIEW;
    }
    const parsed = JSON.parse(saved);
    if (!parsed?.camera || !parsed?.target) {
      return FALLBACK_VIEW;
    }
    return parsed;
  } catch (error) {
    return FALLBACK_VIEW;
  }
}

function saveCurrentViewAsDefault() {
  try {
    const view = getCurrentView();
    window.localStorage.setItem(VIEW_STORAGE_KEY, JSON.stringify(view));
    updateStatus("View saved", "Current camera is now the default.");
  } catch (error) {
    updateStatus("Save failed", "Could not persist default view.");
  }
}

// Freezes the release composition and renders the final SVG.
function freezeRelease(statusDetail, reason) {
  freezeFrame = true;
  setWallDebugVisible(false);
  updateStatus("Frozen frame", statusDetail);
  renderer.render(scene, camera);
  finalizeReleaseArtwork(reason);
}

// Release mode: run as many fixed steps as real time calls for (at least one,
// at most RELEASE_MAX_STEPS_PER_FRAME), then draw one frame. Slow software
// renderers, such as headless capture workers, skip drawn frames instead of
// slowing the simulation down. The step sequence, and so the result, is the
// same however the steps are spread over frames.
function animateRelease(now) {
  const elapsedMs = Math.max(0, now - physicsStartedAt);
  const stepsDue = Math.min(RELEASE_MAX_STEPS_PER_FRAME, Math.max(1, Math.floor(elapsedMs / 1000 / RELEASE_FIXED_STEP)));
  physicsStartedAt = stepsDue === RELEASE_MAX_STEPS_PER_FRAME ? now : physicsStartedAt + stepsDue * RELEASE_FIXED_STEP * 1000;

  for (let i = 0; i < stepsDue; i += 1) {
    stepReleasePhysics();
    settledSeconds = allCubesSleeping() ? settledSeconds + RELEASE_FIXED_STEP : 0;
    if (settledSeconds > 1.1) {
      freezeRelease("All cubes have settled.", "settled");
      return;
    }
    if (releaseStepCount * RELEASE_FIXED_STEP > SIMULATION_TIME_LIMIT_SECONDS) {
      freezeRelease("Time limit reached; composition locked.", "time limit");
      return;
    }
  }

  renderer.render(scene, camera);
  updateStatus(spawnComplete ? "Running physics" : "Spawning", `${spawnedCount}/${CUBE_COUNT} cubes released.`);
  animationFrameId = window.requestAnimationFrame(animate);
}

function animate(now) {
  if (freezeFrame) {
    renderer.render(scene, camera);
    return;
  }
  if (RELEASE_MODE) {
    animateRelease(now);
    return;
  }

  const deltaSeconds = Math.min((now - physicsStartedAt) / 1000, 1 / 30);
  physicsStartedAt = now;
  stepPhysics(deltaSeconds);
  controls.update();
  renderer.render(scene, camera);

  if (pendingLayoutRestore && spawnComplete && cubeObjects.length >= CUBE_COUNT) {
    let payload = null;
    try {
      const raw = window.localStorage.getItem(SCENE_LAYOUT_STORAGE_KEY);
      payload = raw ? JSON.parse(raw) : null;
    } catch (_error) {
      payload = null;
    }
    if (payload && applySettledLayout(payload)) {
      pendingLayoutRestore = false;
      updateStatus("Layout restored", "Scene frozen; tweak params and export variants.");
      return;
    }
    pendingLayoutRestore = false;
    updateStatus("Restore failed", "Saved layout is missing or incompatible.");
  }

  if (allCubesSleeping()) {
    settledSeconds += deltaSeconds;
  } else {
    settledSeconds = 0;
  }

  if (settledSeconds > 1.1) {
    freezeFrame = true;
    setWallDebugVisible(false);
    updateStatus("Frozen frame", "All cubes have settled.");
    renderer.render(scene, camera);
    finalizeReleaseArtwork("settled");
    return;
  }

  const elapsedSeconds = (now - simulationStartedAt) / 1000;
  if (elapsedSeconds > SIMULATION_TIME_LIMIT_SECONDS) {
    freezeFrame = true;
    setWallDebugVisible(false);
    updateStatus("Frozen frame", "Time limit reached; composition locked.");
    renderer.render(scene, camera);
    finalizeReleaseArtwork("time limit");
    return;
  }

  if (!spawnComplete) {
    updateStatus("Spawning", `${spawnedCount}/${CUBE_COUNT} cubes released.`);
    animationFrameId = window.requestAnimationFrame(animate);
    return;
  }

  const activeCount = cubeObjects.filter((object) => {
    const body = object.body;
    return body.sleepState !== CANNON.Body.SLEEPING && (body.velocity.lengthSquared() >= 0.025 || body.angularVelocity.lengthSquared() >= 0.02);
  }).length;
  updateStatus("Running physics", `${activeCount} cubes still moving.`);
  animationFrameId = window.requestAnimationFrame(animate);
}

function focusCamera() {
  applyView(loadDefaultView());
  renderer.render(scene, camera);
}

function resetScene() {
  window.location.reload();
}

function clearPersistedAppState() {
  if (!window.localStorage) {
    return;
  }
  for (const key of RESET_STATE_STORAGE_KEYS) {
    try {
      window.localStorage.removeItem(key);
    } catch (_error) {
      // continue clearing remaining keys
    }
  }
}

function resetSavedState() {
  clearPersistedAppState();
  const cleanPath = `${window.location.origin}${window.location.pathname}`;
  window.location.href = cleanPath;
}

window.addEventListener("resize", applyCanvasFrame);

resetButton?.addEventListener("click", resetScene);
resetStateButton?.addEventListener("click", resetSavedState);
focusButton?.addEventListener("click", focusCamera);
saveViewButton?.addEventListener("click", saveCurrentViewAsDefault);
saveLayoutButton?.addEventListener("click", saveSettledLayout);
restoreLayoutButton?.addEventListener("click", restoreSettledLayout);
toggleWallsButton?.addEventListener("click", () => {
  setWallDebugVisible(!wallsDebugVisible);
});
exportSvgButton?.addEventListener("click", exportSceneToSvg);
exportGrayscaleSvgButton?.addEventListener("click", exportGrayscaleSceneToSvg);
exportNoShadowSvgButton?.addEventListener("click", exportSceneToSvgNoShadows);

if (shadowColorToggle) {
  shadowColorToggle.checked = DEFAULT_LOOK.shadowStyle === "color";
}

// Expose camera state for debugging/persistence
window.getCameraState = () => getCurrentView();
window.exportCamogliSvg = exportSceneToSvg;
window.exportCamogliSvgNoShadows = exportSceneToSvgNoShadows;

if (DEBUG_SVG_HATCHING_LAB) {
  initSvgHatchingLab();
} else {
  buildScene();
  focusCamera();
  animationFrameId = window.requestAnimationFrame(animate);
}
