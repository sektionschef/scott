import "./seed.js";
import * as THREE from "./vendor/three/three.module.js";
import { OrbitControls } from "./vendor/three/examples/jsm/controls/OrbitControls.js";
import {
  Artwork,
  EXPORT_BACKGROUND_COLOR,
  EXPORT_FRAME_COLOR,
  SHADOW_STYLES,
} from "./artwork.js";
import { Background, STANDARD_PAPER } from "./background.js";
import {
  buildFaceBrightnessNormalization,
  createDefaultBrightnessProfile,
  defaultShadowHatching,
  faceStudioBrightness,
  normalizeFaceBrightness,
  profileBinIndexFromBrightness,
  STANDARD_HATCHING,
  studioDefaultHatchMode,
  studioDefaultSpacingForBrightness,
} from "./hatchingRules.js";
import { createMulberry32, sanitizeHexColor, sanitizeIntegerSeed, sanitizeSvgColor } from "./drawingUtils.js";
import { FRAMINGS, STANDARD_FRAMING } from "./framing.js";
import { DROP_DELAY_MS, FIXED_STEP_SECONDS, Scene, START_VIEW } from "./scene.js";
import { measure, readDurations } from "./timings.js";

// The cubes have Seed.rand to themselves. Everything else that asks for random
// numbers, such as Three.js for the ids of its objects, gets a generator of its
// own, which also depends only on the hash.
Math.random = createMulberry32(parseInt(Seed.hash.slice(2, 10), 16));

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

const CANVAS_ASPECT = 16 / 9;
// Release mode renders and exports at this fixed size, whatever the window or
// device pixel ratio, so a hash gives the same artwork on every screen. The
// page only scales the result for display.
const RELEASE_RENDER_WIDTH = 1600;
const RELEASE_RENDER_HEIGHT = 900;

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

const CUBE_COUNT = resolveCubeCount();
const scene = new Scene({ cubeCount: CUBE_COUNT, aspect: CANVAS_ASPECT, random: Seed.rand });

// The live 3D view shows how the cubes fall. The drawing does not need it, so
// release mode goes without where it would only cost time or cannot work at all.
const liveCanvas = document.createElement("canvas");
liveCanvas.style.display = "block";
const HAS_LIVE_VIEW = !RELEASE_AUTO_FINALIZE || (searchParams.get("liveView") !== "0" && hasGraphicsCard());
const renderer = HAS_LIVE_VIEW ? new THREE.WebGLRenderer({ canvas: liveCanvas, antialias: true, alpha: false }) : null;
if (renderer) {
  setUpLiveView();
}

// False if WebGL is missing or computed by the processor, as on the ABX render
// service and other servers without a graphics card.
function hasGraphicsCard() {
  const gl = document.createElement("canvas").getContext("webgl2", { failIfMajorPerformanceCaveat: true });
  if (!gl) {
    return false;
  }
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  return !/swiftshader|llvmpipe|softpipe|software|basic render/i.test(name);
}

function setUpLiveView() {
  renderer.setPixelRatio(RELEASE_MODE ? 1 : Math.min(window.devicePixelRatio || 1, 2));
  setRendererSize(computeCanvasFrame());
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  liveCanvas.style.position = "relative";
  liveCanvas.style.zIndex = "1";
  container.appendChild(liveCanvas);
}
container.style.position = "relative";

function renderScene() {
  renderer?.render(scene.scene, scene.camera);
}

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
  if (!renderer) return;
  if (studioActive) {
    livePaperOverlaySvg.style.display = "none";
    return;
  }
  ensureLivePaperOverlayAttached();
  const nextFrame = frame || computeCanvasFrame();
  const { defs, texture } = readLiveBackground().toSvgParts(nextFrame.width, nextFrame.height);
  livePaperOverlaySvg.style.display = texture ? "block" : "none";
  livePaperOverlaySvg.setAttribute("viewBox", `0 0 ${nextFrame.width} ${nextFrame.height}`);
  livePaperOverlaySvg.setAttribute("width", String(nextFrame.width));
  livePaperOverlaySvg.setAttribute("height", String(nextFrame.height));
  livePaperOverlaySvg.innerHTML = `<defs>${defs}</defs>${texture}`;
}

function applyCanvasFrame() {
  if (studioActive || finalArtRendered || !renderer) return;
  const frame = computeCanvasFrame();
  scene.camera.aspect = CANVAS_ASPECT;
  scene.camera.updateProjectionMatrix();
  setRendererSize(frame);
  renderLivePaperOverlay(frame);
  renderScene();
}

const controls = new OrbitControls(scene.camera, liveCanvas);
controls.enableDamping = true;
controls.target.set(0, 1.9, 0);
controls.minDistance = 5;
controls.maxDistance = 26;
controls.maxPolarAngle = Math.PI * 0.495;
// A collector dragging the live view must not change the composition.
controls.enabled = !RELEASE_MODE;
controls.update();

let animationFrameId = 0;
let settledSeconds = 0;
let freezeFrame = false;
let physicsStartedAt = performance.now();
let simulationStartedAt = performance.now();
let freezeTimeoutId = 0;
const spawnTimeoutIds = [];
if (RELEASE_MODE) {
  Seed.setFeatures({
    "Cube Count": CUBE_COUNT,
  });
}
const RELEASE_MAX_STEPS_PER_FRAME = 12;
const SIMULATION_SLICE_MS = 50;
const SIMULATION_TIME_LIMIT_SECONDS = 18;
const VIEW_STORAGE_KEY = "camogli3d.defaultView";
const PICTURE_FILL = FRAMINGS[searchParams.get("framing")] ?? FRAMINGS[STANDARD_FRAMING];
// In the studio, a view that the user has chosen must not be replaced.
let viewChosenByUser = false;
controls.addEventListener("start", () => {
  viewChosenByUser = true;
});

controls.addEventListener("change", () => {
  renderScene();
});

// Shows or hides the outlines of the box that catches the cubes.
function setWallOutlinesVisible(visible) {
  scene.setOutlinesVisible(visible);
  if (toggleWallsButton) {
    toggleWallsButton.textContent = visible ? "Hide outlines" : "Show outlines";
  }
  renderScene();
}

function buildScene() {
  scene.setPaperColor(readLiveBackground().color);
  window.clearTimeout(freezeTimeoutId);
  while (spawnTimeoutIds.length > 0) {
    window.clearTimeout(spawnTimeoutIds.pop());
  }
  pendingLayoutRestore = false;
  finalArtRendered = false;

  scene.build();
  setWallOutlinesVisible(false);

  // Release mode adds the cubes in Scene.stepFixed().
  for (let i = 0; i < CUBE_COUNT && !RELEASE_MODE; i += 1) {
    spawnTimeoutIds.push(window.setTimeout(() => scene.addNextCube(), i * DROP_DELAY_MS));
  }

  settledSeconds = 0;
  freezeFrame = false;
  physicsStartedAt = performance.now();
  simulationStartedAt = performance.now();
  renderLivePaperOverlay();
  freezeTimeoutId = window.setTimeout(() => {
    if (!freezeFrame && !RELEASE_MODE) {
      freezeScene("Time limit reached; composition locked.", "time limit");
    }
  }, SIMULATION_TIME_LIMIT_SECONDS * 1000);
  updateStatus("Running physics", `${CUBE_COUNT} cubes still moving.`);
}

function updateStatus(state, detail) {
  if (!statusNode) return;
  statusNode.innerHTML = `<strong>${state}</strong>${detail ? ` - ${detail}` : ""}`;
}

function saveSettledLayout() {
  if (!scene.isComplete) {
    updateStatus("Save blocked", `Wait for full spawn (${scene.cubes.length}/${CUBE_COUNT}).`);
    return;
  }
  try {
    const payload = {
      savedAt: new Date().toISOString(),
      view: getCurrentView(),
      cubes: scene.cubeLayout(),
    };
    window.localStorage.setItem(SCENE_LAYOUT_STORAGE_KEY, JSON.stringify(payload));
    updateStatus("Layout saved", `${payload.cubes.length} cubes stored for restore.`);
  } catch (_error) {
    updateStatus("Save failed", "Could not write layout to local storage.");
  }
}

function applySettledLayout(layoutPayload) {
  if (!scene.applyCubeLayout(layoutPayload?.cubes)) {
    return false;
  }
  if (layoutPayload.view) {
    applyView(layoutPayload.view);
  }
  settledSeconds = 2;
  freezeFrame = true;
  setWallOutlinesVisible(false);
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
  if (!scene.isComplete) {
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

function buildLabStudioState(parsedScene) {
  const sides = [];
  parsedScene.faces.forEach((face, index) => {
    const defaultBrightness = faceStudioBrightness(face);
    sides.push({
      id: face.id,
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
      id: shadow.id,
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
    scene.camera.aspect = CANVAS_ASPECT;
    scene.camera.updateProjectionMatrix();
    renderScene();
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
    const area = [...labParsedScene.faces, ...labParsedScene.shadows].find(({ id }) => id === sideId);
    return area ? area.brightness : null;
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
    const fallbackScene = window.lastCamogliDrawing;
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

const PAPER_BG_PRESET_STORAGE_KEY = "paperBackgroundDebugPreset.v1";

// Paper of the live 3D view: the standard, or the preset saved in the paper lab.
function readLiveBackground() {
  return new Background(readPaperBackgroundPresetFromStorage() || {});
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

function captureDrawing() {
  const { width, height } = getExportFrameSize();
  return scene.capture(width, height);
}

function describeDrawing({ faces, shadows }) {
  return `${faces.length} visible pieces of cube sides and ${shadows.length} drop shadows`;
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
    const drawing = captureDrawing();
    const svg = new Artwork(DEFAULT_LOOK).toSvg(drawing);
    window.lastCamogliSvgMarkup = svg;
    window.lastCamogliDrawing = drawing;
    window.camogliTimings = { steps: readDurations(), readyAfter: performance.now(), hasLiveView: HAS_LIVE_VIEW, reason };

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
    // Browsers allow only a few WebGL contexts at a time, and a gallery page can
    // show many tokens.
    renderer?.dispose();
    renderer?.forceContextLoss();

    if (statusNode) {
      statusNode.innerHTML = `<strong>Final artwork ready</strong> - ${reason}; ${describeDrawing(drawing)}.`;
    }

    Seed.renderPreview();

    finalArtRendered = true;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    updateStatus("Finalize failed", detail);
    // ABX stores no image if the page reports an uncaught error. If the error
    // ended here, ABX would store a picture of the unfinished page.
    throw error;
  }
}

// Runs an export of the current view and reports a failure in the status line.
function runSceneExport(exportDrawing) {
  try {
    if (!scene.isComplete) {
      updateStatus("Export blocked", `Wait for full spawn (${scene.cubes.length}/${CUBE_COUNT}).`);
      return;
    }
    exportDrawing(captureDrawing());
  } catch (error) {
    console.error("SVG export failed", error);
    const detail = error instanceof Error ? error.message : String(error);
    updateStatus("Export failed", `Could not build SVG from current camera view. ${detail}`);
  }
}

// Draws the captured view and, in the studio, opens it in the "Sketch" tab.
// The returned SVG is the same as from "Download SVG" there.
function drawAndOpen(drawing, noShadows = false) {
  window.lastCamogliDrawing = drawing;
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
  runSceneExport((drawing) => {
    downloadTextAsFile(drawAndOpen(drawing), exportFilename("camogli-cubes"), "image/svg+xml;charset=utf-8");
    updateStatus("SVG exported", `${describeDrawing(drawing)}.`);
  });
}

function exportSceneToSvgNoShadows() {
  runSceneExport((drawing) => {
    drawAndOpen(drawing, true);
    updateStatus("Studio opened (no shadows)", `${drawing.faces.length} visible pieces of cube sides, shadows hidden.`);
  });
}

function exportGrayscaleSceneToSvg() {
  runSceneExport((drawing) => {
    const artwork = new Artwork({ ...DEFAULT_LOOK, faceStyle: "flat", shadowStyle: selectedShadowStyle() });
    downloadTextAsFile(artwork.toSvg(drawing), exportFilename("camogli-cubes-grayscale"), "image/svg+xml;charset=utf-8");
    updateStatus("SVG exported", `${describeDrawing(drawing)}.`);
  });
}

function applyView(view) {
  // Use up the momentum of an earlier drag, which would turn the new view.
  controls.enableDamping = false;
  controls.update();
  controls.enableDamping = true;
  scene.camera.position.set(view.camera.x, view.camera.y, view.camera.z);
  controls.target.set(view.target.x, view.target.y, view.target.z);
  controls.update();
}

function getCurrentView() {
  return {
    camera: {
      x: scene.camera.position.x,
      y: scene.camera.position.y,
      z: scene.camera.position.z,
    },
    target: {
      x: controls.target.x,
      y: controls.target.y,
      z: controls.target.z,
    },
  };
}

// View saved in the studio, or null.
function readSavedView() {
  if (RELEASE_MODE) {
    // Studio-saved views would make tokens differ between browsers.
    return null;
  }
  try {
    const saved = window.localStorage.getItem(VIEW_STORAGE_KEY);
    const parsed = saved ? JSON.parse(saved) : null;
    return parsed?.camera && parsed?.target ? parsed : null;
  } catch (error) {
    return null;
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

// Locks the composition. In release mode this renders the final SVG.
function freezeScene(statusDetail, reason) {
  freezeFrame = true;
  setWallOutlinesVisible(false);
  if (!viewChosenByUser) {
    focusCamera();
  }
  updateStatus("Frozen frame", statusDetail);
  finalizeReleaseArtwork(reason);
}

// Release mode with a live view: run as many fixed steps as real time calls for (at least one,
// at most RELEASE_MAX_STEPS_PER_FRAME), then draw one frame. Slow software
// renderers, such as headless capture workers, skip drawn frames instead of
// slowing the simulation down. The step sequence, and so the result, is the
// same however the steps are spread over frames.
function animateRelease(now) {
  const elapsedMs = Math.max(0, now - physicsStartedAt);
  const stepsDue = Math.min(RELEASE_MAX_STEPS_PER_FRAME, Math.max(1, Math.floor(elapsedMs / 1000 / FIXED_STEP_SECONDS)));
  physicsStartedAt = stepsDue === RELEASE_MAX_STEPS_PER_FRAME ? now : physicsStartedAt + stepsDue * FIXED_STEP_SECONDS * 1000;

  for (let i = 0; i < stepsDue; i += 1) {
    if (stepRelease()) {
      return;
    }
  }

  renderScene();
  updateStatus(scene.isComplete ? "Running physics" : "Spawning", `${scene.cubes.length}/${CUBE_COUNT} cubes released.`);
  animationFrameId = window.requestAnimationFrame(animate);
}

// Release mode without a live view: nothing to watch, so all steps run at once.
// Short pauses let the page finish loading and stay responsive.
function simulateRelease() {
  const pauseAt = performance.now() + SIMULATION_SLICE_MS;
  while (performance.now() < pauseAt) {
    if (stepRelease()) {
      return;
    }
  }
  window.setTimeout(simulateRelease, 0);
}

// Advances the pile by one step. Returns true once it is final and drawn.
function stepRelease() {
  measure("physics", () => scene.stepFixed());
  settledSeconds = scene.isSettled ? settledSeconds + FIXED_STEP_SECONDS : 0;
  if (settledSeconds > 1.1) {
    freezeScene("All cubes have settled.", "settled");
    return true;
  }
  if (scene.elapsedSeconds > SIMULATION_TIME_LIMIT_SECONDS) {
    freezeScene("Time limit reached; composition locked.", "time limit");
    return true;
  }
  return false;
}

function animate(now) {
  if (freezeFrame) {
    renderScene();
    return;
  }
  if (RELEASE_MODE) {
    animateRelease(now);
    return;
  }

  const deltaSeconds = Math.min((now - physicsStartedAt) / 1000, 1 / 30);
  physicsStartedAt = now;
  scene.step(deltaSeconds);
  controls.update();
  renderScene();

  if (pendingLayoutRestore && scene.isComplete) {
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

  settledSeconds = scene.isSettled ? settledSeconds + deltaSeconds : 0;

  if (settledSeconds > 1.1) {
    freezeScene("All cubes have settled.", "settled");
    return;
  }

  const elapsedSeconds = (now - simulationStartedAt) / 1000;
  if (elapsedSeconds > SIMULATION_TIME_LIMIT_SECONDS) {
    freezeScene("Time limit reached; composition locked.", "time limit");
    return;
  }

  if (!scene.isComplete) {
    updateStatus("Spawning", `${scene.cubes.length}/${CUBE_COUNT} cubes released.`);
    animationFrameId = window.requestAnimationFrame(animate);
    return;
  }

  updateStatus("Running physics", `${scene.movingCubeCount} cubes still moving.`);
  animationFrameId = window.requestAnimationFrame(animate);
}

// The saved view, else the settled pile fills the picture. While cubes still
// fall, the camera stays back.
function focusCamera() {
  viewChosenByUser = false;
  applyView(readSavedView() || (freezeFrame ? scene.frameCubes(PICTURE_FILL) : START_VIEW));
  renderScene();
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
  setWallOutlinesVisible(!scene.outlinesVisible);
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
  if (renderer) {
    animationFrameId = window.requestAnimationFrame(animate);
  } else {
    window.setTimeout(simulateRelease, 0);
  }
}
