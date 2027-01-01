// The stroke studio: tune the strokes and the hatching and see the result at once, as
// single strokes, on the five brightness levels and on a real pile. It draws with
// Stroke and Artwork, the classes of the collector view, and keeps its settings in the
// URL parameters that the collector view reads, so both always show the same.

import { Area } from "./area.js";
import { Artwork } from "./artwork.js";
import { Background, decodePaperPreset } from "./background.js";
import { sanitizeIntegerSeed, withSeededMathRandom } from "./drawingUtils.js";
import {
  createDefaultBrightnessProfile,
  decodeLevels,
  encodeLevels,
  HATCH_MODES,
  HATCHING_CONTROLS,
  hatchingSettings,
  hatchingToParams,
  INK_COLOR,
  MAX_SPACING_PX,
  MIN_SPACING_PX,
  MIN_TONE_STEP,
  readHatchingParams,
  STANDARD_HATCHING,
  TONE_LEVELS,
} from "./hatchingRules.js";
import {
  CLASSIC_LOOK,
  createInkValues,
  INK_CONTROLS,
  INK_CROSS_LIMITS,
  INK_LAYER_LIMITS,
  INK_LOOKS,
  INK_SPACING_LIMITS,
  INK_WIDTH_LIMITS,
  inkSideSettings,
  inkToParams,
  readInkParams,
  readLookName,
  STANDARD_LOOK,
} from "./inkRules.js";
import { InkStroke } from "./inkStroke.js";
import { Stroke } from "./stroke.js";

const SAMPLE_HASH = "0x680f6a3126a1e6994f73c2d5849aeaf8d5d2a56eeebc3203571a52106258e3e5";
const LOAD_TIMEOUT_MS = 30000;
// The pile follows a slider directly while drawing it takes at most this long. On
// slower computers it waits until the slider rests, so that dragging stays fluid.
const FLUID_MS = 60;
const REST_MS = 150;

const byId = (id) => document.getElementById(id);
const params = new URLSearchParams(window.location.search);
if (!params.get("hash")) {
  params.set("hash", SAMPLE_HASH);
}
const paper = new Background(decodePaperPreset(params) || {}).options;

let hatching = readHatchingParams(params);
let profile = decodeLevels(params) || createDefaultBrightnessProfile();
// The look that is tuned: its name, and its ink values or null for the classic hatching.
let ink = readInkParams(params);
let lookName = readLookName(params);
let shadowStyle = ["dark", "strokes"].includes(params.get("shadowStyle")) ? params.get("shadowStyle") : defaultShadowStyle();
let comparing = false;

function defaultShadowStyle() {
  return ink ? "strokes" : "dark";
}

function setStatus(text) {
  byId("status").textContent = text;
}

// What the views show: the tuned values, or the standard while comparing.
function shownLook() {
  return comparing
    ? { hatching: STANDARD_HATCHING, brightnessProfile: createDefaultBrightnessProfile(), paper, ink: createInkValues(STANDARD_LOOK) }
    : { hatching, brightnessProfile: profile, paper, ink, shadowStyle };
}

// Resolves with an image of the SVG that is ready to be painted.
async function loadSvgImage(svg) {
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Returns a function that asks for a redraw. Requests that arrive while `draw` is
// running are merged into one, so that slow drawing never piles up.
function createRedraw(draw, waitBefore = () => Promise.resolve()) {
  let requested = false;
  let running = false;
  return async () => {
    requested = true;
    if (running) {
      return;
    }
    running = true;
    try {
      while (requested) {
        await waitBefore();
        await new Promise((resolve) => window.requestAnimationFrame(resolve));
        requested = false;
        await draw();
      }
    } catch (error) {
      console.error(error);
      setStatus(`Drawing failed: ${error.message}`);
    } finally {
      running = false;
    }
  };
}

// ---------------------------------------------------------------- single strokes

const STROKE_COUNT = 3;
const STROKE_DISTANCE_PX = 9;
const STROKE_MARGIN_PX = 10;

function drawStrokes() {
  const length = Number(byId("viewLength").value);
  const degrees = Number(byId("viewAngle").value);
  const angle = (degrees * Math.PI) / 180;
  const along = { x: Math.cos(angle), y: Math.sin(angle) };
  const aims = Array.from({ length: STROKE_COUNT }, (_, index) => {
    const shift = (index - (STROKE_COUNT - 1) / 2) * STROKE_DISTANCE_PX;
    const point = (distance) => ({ x: along.x * distance - along.y * shift, y: along.y * distance + along.x * shift });
    return [point(-length / 2), point(length / 2)];
  });
  const strokesSvg = (look, color) => {
    if (look.ink) {
      const settings = inkSideSettings(look.ink, look.ink.levels[2]);
      // A level can consist of its crossing layer alone.
      const width = settings.width || settings.cross;
      return withSeededMathRandom(look.hatching.hatchSeed, () => aims.map(([start, end]) => (
        `<path d="${new InkStroke(start, end, width, width, settings).toPath()}" fill="${color || settings.color}" />`
      )).join(""));
    }
    const { stroke } = hatchingSettings(look.brightnessProfile.bins[2], look.hatching);
    // Stroke moves its end points, so it gets copies.
    return withSeededMathRandom(look.hatching.hatchSeed, () => aims
      .map(([start, end]) => new Stroke({ ...start }, { ...end }, { ...stroke, color: color || stroke.color }).toSvg())
      .join(""));
  };
  const look = shownLook();
  // The ghost uses the same random numbers, so only the values make a difference.
  const standard = { hatching: { ...STANDARD_HATCHING, hatchSeed: look.hatching.hatchSeed }, brightnessProfile: profile, ink: createInkValues(lookName) };
  const ghosts = byId("showStandard").checked && !comparing ? `<g opacity="0.45">${strokesSvg(standard, "#d0341c")}</g>` : "";
  const aimLines = aims.map(([start, end]) => (
    `<line x1="${start.x}" y1="${start.y}" x2="${end.x}" y2="${end.y}" stroke="#4a78a8" stroke-width="1" stroke-dasharray="4 4" vector-effect="non-scaling-stroke" />`
  )).join("");

  const node = byId("strokeView");
  const spread = (STROKE_COUNT - 1) * STROKE_DISTANCE_PX;
  const width = Math.abs(along.x) * length + Math.abs(along.y) * spread + 2 * STROKE_MARGIN_PX;
  const height = Math.abs(along.y) * length + Math.abs(along.x) * spread + 2 * STROKE_MARGIN_PX;
  node.setAttribute("viewBox", `${-width / 2} ${-height / 2} ${width} ${height}`);
  node.style.background = paper.paperColor;
  node.innerHTML = `${strokesSvg(look)}${ghosts}${aimLines}`;
  byId("strokeZoom").textContent = Math.min(node.clientWidth / width, node.clientHeight / height).toFixed(1);
  byId("viewLengthValue").textContent = `${length} px`;
  byId("viewAngleValue").textContent = `${degrees}°`;
}

// ------------------------------------------------------------- brightness levels

// The part of the drawing that the canvas shows; the white frame lies outside.
const LEVELS_VIEW = { left: 40, top: 40, width: 1050, height: 160 };
const LEVEL_STEP_PX = 175;
// A tilted rectangle of about the size that sides have in the picture. At this tilt
// its tones match the medians that debugBrightness.html measures on real piles.
const SIDE_SHAPE = [[45, 12], [157, 52], [123, 148], [11, 108]];
const SHADOW_INDEX = TONE_LEVELS.length;

function buildLevelsDrawing() {
  const polygon = (index) => SIDE_SHAPE.map(([x, y]) => ({ x: LEVELS_VIEW.left + index * LEVEL_STEP_PX + x, y: LEVELS_VIEW.top + y }));
  return {
    width: LEVELS_VIEW.width + 2 * LEVELS_VIEW.left,
    height: LEVELS_VIEW.height + 2 * LEVELS_VIEW.top,
    faces: TONE_LEVELS.map(({ minBrightness }, index) => (
      Area.side({ cubeIndex: index, faceName: "top", polygon: polygon(index), brightness: minBrightness }, index)
    )),
    shadows: [Area.shadow({ target: { kind: "floor" }, polygon: polygon(SHADOW_INDEX), holes: [] }, 0)],
  };
}

const levelsDrawing = buildLevelsDrawing();
const levelMasks = [...levelsDrawing.faces, ...levelsDrawing.shadows].map((area) => buildMask(area.polygon));
const paperMask = buildMask([[163, 0], [175, 0], [175, 160], [163, 160]].map(([x, y]) => ({ x: x + LEVELS_VIEW.left, y: y + LEVELS_VIEW.top })));

// Positions in the pixel data of LEVELS_VIEW that lie inside the polygon.
function buildMask(polygon) {
  const path = new Path2D(`M${polygon.map(({ x, y }) => `${x - LEVELS_VIEW.left},${y - LEVELS_VIEW.top}`).join("L")}Z`);
  const context = new OffscreenCanvas(1, 1).getContext("2d");
  const positions = [];
  for (let y = 0; y < LEVELS_VIEW.height; y += 1) {
    for (let x = 0; x < LEVELS_VIEW.width; x += 1) {
      if (context.isPointInPath(path, x + 0.5, y + 0.5)) {
        positions.push((y * LEVELS_VIEW.width + x) * 4);
      }
    }
  }
  return positions;
}

function meanLight(data, positions) {
  const sum = positions.reduce((total, at) => total + 0.2126 * data[at] + 0.7152 * data[at + 1] + 0.0722 * data[at + 2], 0);
  return sum / positions.length;
}

function paintLevels(context, image, scale) {
  const { left, top, width, height } = LEVELS_VIEW;
  context.canvas.width = Math.round(width * scale);
  context.canvas.height = Math.round(height * scale);
  context.setTransform(scale, 0, 0, scale, -left * scale, -top * scale);
  context.drawImage(image, 0, 0, levelsDrawing.width, levelsDrawing.height);
}

const measureContext = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true });

async function drawLevels() {
  // The samples show the tones of the levels, so they must not depend on a focal point.
  const look = shownLook();
  const ink = look.ink && { ...look.ink, inkFocus: 0 };
  const image = await loadSvgImage(new Artwork({ ...look, ink }).toSvg(levelsDrawing));
  paintLevels(byId("levelsCanvas").getContext("2d"), image, window.devicePixelRatio || 1);
  // Tones are measured at the resolution of the drawing, like in debugBrightness.html.
  paintLevels(measureContext, image, 1);
  const { data } = measureContext.getImageData(0, 0, LEVELS_VIEW.width, LEVELS_VIEW.height);
  const paperLight = meanLight(data, paperMask);
  showTones(levelMasks.map((mask) => 1 - meanLight(data, mask) / paperLight));
}

function showTones(darkness) {
  darkness.forEach((value, index) => {
    const output = byId(`tone${index}`);
    const step = index === 0 ? null : value - darkness[index - 1];
    const isTooClose = step !== null && step < MIN_TONE_STEP;
    const percent = `${Math.round(value * 100)} % dark`;
    output.className = isTooClose ? "alert" : "";
    if (!isTooClose) {
      output.textContent = percent;
    } else {
      output.textContent = `${percent}, ${step < 0 ? "lighter than" : "too close to"} ${index}`;
    }
  });
}

// -------------------------------------------------------------------------- pile

let zoom = "fit";
let pileMs = 0;
let lastChangeAt = 0;
// The computed piles of the present hash by the distortion of their cubes, because cubes
// of another shape fall into another pile.
const piles = new Map();

const shownDistortion = () => shownLook().ink?.inkSkew || 0;

// The collector view computes the pile. Its page is needed only for that; afterwards
// the drawing is redrawn here. Resolves with null if another pile is wanted meanwhile.
async function computePile(distortion) {
  const hash = params.get("hash");
  const isWanted = () => params.get("hash") === hash && shownDistortion() === distortion;
  const frame = document.createElement("iframe");
  frame.style.cssText = "position:fixed;left:-2000px;top:0;width:800px;height:450px;border:0;visibility:hidden;";
  const query = new URLSearchParams(params);
  query.set("liveView", "0");
  query.set("look", comparing ? STANDARD_LOOK : lookName);
  query.set("inkSkew", String(distortion));
  frame.src = `./index.html?${query}`;
  document.body.appendChild(frame);
  try {
    const giveUpAt = performance.now() + LOAD_TIMEOUT_MS;
    while (!frame.contentWindow?.lastCamogliSvgMarkup) {
      if (!isWanted()) {
        return null;
      }
      if (performance.now() > giveUpAt) {
        throw new Error("no drawing after 30 seconds. Try another pile.");
      }
      await new Promise((resolve) => window.setTimeout(resolve, 50));
    }
    const { lastCamogliDrawing: drawing, lastCamogliLook: look } = frame.contentWindow;
    // Areas of the frame would use the random numbers of the frame, so they are
    // built again with the class of this page.
    const rebuild = (area) => new Area(JSON.parse(JSON.stringify(area)));
    const pile = {
      look,
      drawing: { width: drawing.width, height: drawing.height, faces: drawing.faces.map(rebuild), shadows: drawing.shadows.map(rebuild) },
    };
    return isWanted() ? pile : null;
  } finally {
    frame.remove();
  }
}

function buildPileSvg({ look, drawing }) {
  return new Artwork({ ...look, ...shownLook() }).toSvg(drawing);
}

async function drawPile() {
  const distortion = shownDistortion();
  if (!piles.has(distortion)) {
    byId("pileStatus").textContent = "Computing the pile.";
    try {
      const computed = await computePile(distortion);
      if (!computed) {
        // The change that made it useless has asked for a redraw.
        return;
      }
      piles.set(distortion, computed);
    } catch (error) {
      byId("pileStatus").textContent = `The pile could not be computed: ${error.message}`;
      return;
    }
    byId("pileStatus").textContent = "Click into the picture to look closer.";
  }
  const pile = piles.get(distortion);
  const startedAt = performance.now();
  const image = await loadSvgImage(buildPileSvg(pile));
  image.alt = "The pile with the current values";
  setPileWidth(image, pile.drawing.width);
  byId("pileView").replaceChildren(image);
  // Two frames later the picture has been painted.
  await new Promise((resolve) => window.requestAnimationFrame(() => window.requestAnimationFrame(resolve)));
  pileMs = performance.now() - startedAt;
}

async function waitForRest() {
  while (pileMs > FLUID_MS && performance.now() - lastChangeAt < REST_MS) {
    await new Promise((resolve) => window.setTimeout(resolve, REST_MS - (performance.now() - lastChangeAt)));
  }
}

function setPileWidth(image, width = image.naturalWidth) {
  image.style.width = zoom === "fit" ? "100%" : `${width * Number(zoom)}px`;
}

// `focus` is the point that moves to the middle, as shares of width and height.
function setZoom(nextZoom, focus = { x: 0.5, y: 0.5 }) {
  zoom = nextZoom;
  document.querySelectorAll("#zoomButtons button").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.zoom === zoom));
  });
  const view = byId("pileView");
  const image = view.querySelector("img");
  if (!image) {
    return;
  }
  setPileWidth(image);
  image.style.cursor = zoom === "2.5" ? "zoom-out" : "zoom-in";
  view.scrollLeft = image.clientWidth * focus.x - view.clientWidth / 2;
  view.scrollTop = image.clientHeight * focus.y - view.clientHeight / 2;
}

// ---------------------------------------------------------------------- controls

const redrawStrokes = createRedraw(async () => drawStrokes());
const redrawLevels = createRedraw(drawLevels);
const redrawPile = createRedraw(drawPile, waitForRest);

function redrawAll() {
  lastChangeAt = performance.now();
  redrawStrokes();
  redrawLevels();
  redrawPile();
}

function onChange() {
  // A change should be seen, so it ends the comparison.
  setComparing(false);
  updateAddress();
  redrawAll();
}

let addressTimer = 0;

function updateAddress() {
  hatchingToParams(hatching).forEach(([key, value]) => params.set(key, value));
  if (hatching.hatchEdgeInset === null) {
    params.delete("hatchEdgeInset");
  }
  params.set("levels", encodeLevels(profile));
  params.set("look", lookName);
  if (ink) {
    inkToParams(ink).forEach(([key, value]) => params.set(key, value));
  } else {
    [...params.keys()].filter((key) => key.startsWith("ink")).forEach((key) => params.delete(key));
  }
  params.set("shadowStyle", shadowStyle);
  // An old per-face list would override the hatching.
  params.delete("studio");
  byId("collectorLink").href = `./index.html?${params}`;
  byId("brightnessLink").href = `./debugBrightness.html?${params}`;
  // Browsers limit how often the address may change, so it follows with a delay.
  window.clearTimeout(addressTimer);
  addressTimer = window.setTimeout(() => window.history.replaceState(null, "", `?${params}`), 300);
}

function setComparing(value) {
  comparing = value;
  byId("compare").setAttribute("aria-pressed", String(value));
  byId("compare").textContent = value ? "Back to your values" : "Show the standard";
}

// Every entry brings its controls up to date with `hatching` and `profile`.
const refreshers = [];

function refreshControls() {
  document.body.dataset.ink = ink ? "1" : "0";
  byId("lookSelect").value = lookName;
  byId("shadowSelect").value = shadowStyle;
  refreshers.forEach((refresh) => refresh());
}

// A slider with a number field. `read` returns the value, or null for "auto".
function addSlider(parent, { label, min, max, step, digits, read, write, autoValue = null }) {
  const row = document.createElement("div");
  row.className = "control";
  row.innerHTML = `<span></span><input type="number" /><input type="range" />`;
  const [name, number, range] = row.children;
  name.textContent = label;
  for (const input of [number, range]) {
    Object.assign(input, { min, max, step });
    input.setAttribute("aria-label", label);
  }
  let auto = null;
  if (autoValue) {
    const autoRow = document.createElement("label");
    autoRow.className = "check";
    autoRow.innerHTML = `<input type="checkbox" /> automatic, from pen width and stray`;
    autoRow.style.gridColumn = "1 / -1";
    auto = autoRow.firstElementChild;
    auto.addEventListener("change", () => {
      write(auto.checked ? null : Number(range.value));
      refreshControls();
      onChange();
    });
    row.appendChild(autoRow);
  }
  range.addEventListener("input", () => {
    write(Number(range.value));
    refreshControls();
    onChange();
  });
  number.addEventListener("change", () => {
    const value = Number(number.value);
    if (number.value !== "" && Number.isFinite(value)) {
      write(Math.min(max, Math.max(min, value)));
    }
    refreshControls();
    onChange();
  });
  refreshers.push(() => {
    const value = read();
    const isAuto = value === null;
    range.value = isAuto ? autoValue() : value;
    number.value = Number(isAuto ? autoValue() : value).toFixed(digits);
    range.disabled = isAuto;
    number.disabled = isAuto;
    if (auto) {
      auto.checked = isAuto;
    }
  });
  parent.appendChild(row);
}

function inkParts() {
  const color = ink ? ink.inkColor : profile.bins[0].hatchColor || INK_COLOR;
  return { rgb: color.slice(0, 7), opacity: color.length > 7 ? parseInt(color.slice(7, 9), 16) / 255 : 1 };
}

// All levels share one ink.
function setInk({ rgb, opacity }) {
  const alpha = Math.round(opacity * 255);
  const color = `${rgb}${alpha === 255 ? "" : alpha.toString(16).padStart(2, "0")}`;
  if (ink) {
    ink.inkColor = color;
    return;
  }
  profile.bins.forEach((bin) => {
    bin.hatchColor = color === INK_COLOR ? null : color;
  });
}

function buildControls() {
  for (const { key, group, auto, ...control } of HATCHING_CONTROLS) {
    addSlider(byId(`${group}Controls`), {
      ...control,
      read: () => hatching[key],
      write: (value) => {
        hatching[key] = value;
      },
      autoValue: auto ? () => hatchingSettings(profile.bins[0], hatching)[key.replace("hatchE", "e")] : null,
    });
  }

  const ink = document.createElement("label");
  ink.className = "control";
  ink.innerHTML = `<span>Ink colour</span><input type="color" />`;
  ink.lastElementChild.addEventListener("input", (event) => {
    setInk({ ...inkParts(), rgb: event.target.value });
    onChange();
  });
  refreshers.push(() => {
    ink.lastElementChild.value = inkParts().rgb;
  });
  byId("strokeControls").appendChild(ink);
  addSlider(byId("strokeControls"), {
    label: "Ink opacity",
    min: 0.1,
    max: 1,
    step: 0.05,
    digits: 2,
    read: () => inkParts().opacity,
    write: (opacity) => setInk({ ...inkParts(), opacity }),
  });

  const seedRow = document.createElement("div");
  seedRow.className = "row";
  seedRow.innerHTML = `<button type="button">Other random numbers</button><span></span>`;
  seedRow.firstElementChild.addEventListener("click", () => {
    hatching.hatchSeed = sanitizeIntegerSeed(hatching.hatchSeed + 1);
    refreshControls();
    onChange();
  });
  refreshers.push(() => {
    seedRow.lastElementChild.textContent = `seed ${hatching.hatchSeed}`;
  });
  byId("linesControls").appendChild(seedRow);
}

// With the classic hatching, its controls are hidden and show the values of the first one.
const shownInk = () => ink || Object.values(INK_LOOKS)[0].values;

function buildInkControls() {
  byId("lookSelect").innerHTML = [...Object.entries(INK_LOOKS), [CLASSIC_LOOK, { title: "Classic" }]]
    .map(([name, { title }]) => `<option value="${name}">${title}${name === STANDARD_LOOK ? " (standard)" : ""}</option>`)
    .join("");
  byId("lookSelect").addEventListener("change", (event) => {
    lookName = event.target.value;
    ink = createInkValues(lookName);
    shadowStyle = defaultShadowStyle();
    refreshControls();
    onChange();
  });
  byId("shadowSelect").addEventListener("change", (event) => {
    shadowStyle = event.target.value;
    onChange();
  });
  for (const { key, ...control } of INK_CONTROLS) {
    addSlider(byId("inkControls"), {
      ...control,
      read: () => shownInk()[key],
      write: (value) => {
        ink[key] = value;
      },
    });
  }
  addSlider(byId("inkControls"), {
    label: "Ink opacity",
    min: 0.1,
    max: 1,
    step: 0.05,
    digits: 2,
    read: () => inkParts().opacity,
    write: (opacity) => setInk({ ...inkParts(), opacity }),
  });
  const second = document.createElement("label");
  second.className = "control";
  second.innerHTML = `<span>Colour of the second ink</span><input type="color" />`;
  second.lastElementChild.addEventListener("input", (event) => {
    // The opacity stays as it is.
    ink.inkSecondColor = event.target.value + ink.inkSecondColor.slice(7);
    onChange();
  });
  refreshers.push(() => {
    second.lastElementChild.value = shownInk().inkSecondColor.slice(0, 7);
  });
  byId("inkControls").appendChild(second);
}

// Fields for the strokes of one level, or of the drop shadow. `rowOf` finds them in the
// values of a look.
function addInkRow(column, rowOf, hasOutline) {
  const fields = [["Width", "width", INK_WIDTH_LIMITS], ["Spacing", "spacing", INK_SPACING_LIMITS], ["Crossing", "cross", INK_CROSS_LIMITS], ["Layers", "layers", INK_LAYER_LIMITS, 1]];
  const part = document.createElement("div");
  part.className = "ink-only";
  part.innerHTML = fields.map(([label, , { min, max }, step = 0.1]) => (
    `<label>${label} <input type="number" min="${min}" max="${max}" step="${step}" /></label>`
  )).join("") + (hasOutline ? `<label>Outline <input type="checkbox" /></label>` : "");
  part.querySelectorAll('input[type="number"]').forEach((input, index) => {
    const [, key, { min, max }, step] = fields[index];
    // Looks without layers of their own leave the number out.
    const read = () => rowOf(shownInk())[key] ?? min;
    input.addEventListener("input", () => {
      const value = Number(input.value);
      if (input.value !== "" && value >= min && value <= max && (step !== 1 || Number.isInteger(value))) {
        rowOf(ink)[key] = value;
        onChange();
      }
    });
    // Puts back a number that was out of range.
    input.addEventListener("change", refreshControls);
    refreshers.push(() => {
      // While typing, "2." must not turn into "2".
      if (Number(input.value) !== read() || input.value === "") {
        input.value = read();
      }
    });
  });
  const outline = part.querySelector('input[type="checkbox"]');
  if (outline) {
    outline.addEventListener("change", () => {
      rowOf(ink).outline = outline.checked;
      onChange();
    });
    refreshers.push(() => {
      outline.checked = rowOf(shownInk()).outline;
    });
  }
  column.appendChild(part);
}

function buildLevelControls() {
  TONE_LEVELS.forEach(({ name }, index) => {
    const column = document.createElement("div");
    column.className = "level";
    column.innerHTML = `<strong>${index + 1} ${name}</strong><output id="tone${index}"></output><div class="classic-only">`
      + `<label>Lines <select>${HATCH_MODES.map((mode) => `<option>${mode}</option>`).join("")}</select></label>`
      + `<label>Spacing <input type="number" min="${MIN_SPACING_PX}" max="${MAX_SPACING_PX}" step="0.1" /></label>`
      + `<label>Circles <input type="number" min="0" max="${MAX_SPACING_PX}" step="0.5" title="Spacing of the small circles, 0 for none" /></label></div>`;
    const mode = column.querySelector("select");
    const [spacing, circles] = column.querySelectorAll("input");
    mode.addEventListener("change", () => {
      profile.bins[index].hatchMode = mode.value;
      onChange();
    });
    for (const [input, key] of [[spacing, "hatchSpacing"], [circles, "circleSpacing"]]) {
      input.addEventListener("input", () => {
        const value = Number(input.value);
        if (input.value !== "" && value >= Number(input.min) && value <= Number(input.max)) {
          profile.bins[index][key] = value;
          onChange();
        }
      });
      // Puts back a number that was out of range.
      input.addEventListener("change", refreshControls);
    }
    refreshers.push(() => {
      const bin = profile.bins[index];
      mode.value = bin.hatchMode;
      spacing.value = bin.hatchSpacing;
      circles.value = bin.circleSpacing;
    });
    addInkRow(column, ({ levels }) => levels[index], true);
    byId("levels").appendChild(column);
  });
  const shadow = document.createElement("div");
  shadow.className = "level";
  shadow.innerHTML = `<strong>Drop shadow</strong><output id="tone${SHADOW_INDEX}"></output>`;
  addInkRow(shadow, (values) => values.shadow, false);
  byId("levels").appendChild(shadow);
}

async function copyText(text, message) {
  try {
    await navigator.clipboard.writeText(text);
    setStatus(message);
  } catch (_error) {
    setStatus(`The browser blocked the clipboard. Copy this:\n${text}`);
  }
}

function openHash(hash) {
  params.set("hash", hash);
  byId("hashInput").value = hash;
  piles.clear();
  updateAddress();
  redrawPile();
}

buildControls();
buildInkControls();
buildLevelControls();
refreshControls();
setComparing(false);

byId("controls").addEventListener("submit", (event) => event.preventDefault());
byId("compare").addEventListener("click", () => {
  setComparing(!comparing);
  redrawAll();
});
byId("reset").addEventListener("click", () => {
  if (ink) {
    ink = createInkValues(lookName);
    refreshControls();
    onChange();
    return;
  }
  hatching = { ...STANDARD_HATCHING };
  profile = createDefaultBrightnessProfile();
  refreshControls();
  onChange();
});
byId("copyValues").addEventListener("click", () => {
  const values = ink
    ? { look: lookName, shadowStyle, ...ink }
    : { look: lookName, shadowStyle, hatching, levels: profile.bins.map(({ bin, ...level }) => level) };
  copyText(JSON.stringify(values, null, 2), "Values copied. Paste them into the chat to make them the standard.");
});
byId("copyLink").addEventListener("click", () => {
  copyText(new URL(`?${params}`, window.location.href).href, "Link copied.");
});
for (const id of ["viewLength", "viewAngle", "showStandard"]) {
  byId(id).addEventListener("input", redrawStrokes);
}
window.addEventListener("resize", () => {
  redrawStrokes();
  redrawLevels();
});
byId("zoomButtons").addEventListener("click", (event) => {
  if (event.target.dataset.zoom) {
    setZoom(event.target.dataset.zoom);
  }
});
byId("pileView").addEventListener("click", (event) => {
  if (event.target.tagName === "IMG") {
    const bounds = event.target.getBoundingClientRect();
    const focus = { x: (event.clientX - bounds.left) / bounds.width, y: (event.clientY - bounds.top) / bounds.height };
    setZoom(zoom === "2.5" ? "fit" : "2.5", focus);
  }
});
byId("drawHash").addEventListener("click", () => openHash(byId("hashInput").value.trim() || SAMPLE_HASH));
byId("hashInput").addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    byId("drawHash").click();
  }
});
byId("randomHash").addEventListener("click", () => {
  const bytes = window.crypto.getRandomValues(new Uint8Array(32));
  openHash(`0x${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`);
});

redrawStrokes();
redrawLevels();
openHash(params.get("hash"));

// For checks: the pile as it is shown, to compare it with the collector view.
window.strokeStudioPileSvg = () => (piles.has(shownDistortion()) ? buildPileSvg(piles.get(shownDistortion())) : null);
