// Debug view for the brightness of the cube sides. It shows the collector view of
// a hash, the tone level of every side, and how dark sides and shadows really are
// in the finished drawing.
//
// The drawing comes from index.html in a frame, so it is exactly what a collector
// gets. All URL parameters are passed on, such as ?hash= and ?shadowStyle=.

import { Area } from "./area.js";
import { Artwork } from "./artwork.js";
import { warpRing } from "./warp.js";
import { assignToneLevels, MIN_TONE_STEP, TONE_LEVELS } from "./hatchingRules.js";

const LEVEL_COLORS = ["#fdeebb", "#f6bd60", "#e07a3f", "#a83a4b", "#4b1f5e"];
const SHADOW_COLOR = "#2f7fb5";
const SHADOW_GROUP = TONE_LEVELS.length;
const GROUP_NAMES = [...TONE_LEVELS.map(({ name }, index) => `${index + 1} ${name}`), "Drop shadow"];
const FRAME_MARGIN_PX = 40;
// The tone of smaller pieces depends on where single strokes happen to lie.
const MIN_MEASURED_PX = 300;

const stage = document.getElementById("stage");
const details = document.getElementById("details");
const params = new URLSearchParams(window.location.search);

function randomHash() {
  const bytes = window.crypto.getRandomValues(new Uint8Array(32));
  return `0x${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

function openHash(hash) {
  params.set("hash", hash);
  window.location.search = params.toString();
}

// Runs the collector view and resolves with its result once it has finished.
function runCollectorView() {
  const frame = document.createElement("iframe");
  frame.title = "Collector view";
  // Without the live view of the falling cubes, the drawing is ready sooner.
  frame.src = `index.html?${new URLSearchParams([...params, ["liveView", "0"]])}`;
  stage.replaceChildren(frame);
  return new Promise((resolve) => {
    const timer = window.setInterval(() => {
      const view = frame.contentWindow;
      if (view?.lastCamogliSvgMarkup) {
        window.clearInterval(timer);
        resolve({ svg: view.lastCamogliSvgMarkup, drawing: view.lastCamogliDrawing, look: view.lastCamogliLook });
      }
    }, 200);
  });
}

async function rasterize(svg, width, height) {
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const context = new OffscreenCanvas(width, height).getContext("2d");
    context.drawImage(image, 0, 0, width, height);
    return context.getImageData(0, 0, width, height).data;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function areaPath({ polygon, holes }) {
  return new Path2D([polygon, ...holes].map((ring) => `M${ring.map(({ x, y }) => `${x},${y}`).join("L")}Z`).join(""));
}

// The areas where the finished drawing shows them, if its look bends the picture.
function bendAreas(drawing, look) {
  const { warp } = new Artwork(look);
  if (!warp) {
    return drawing;
  }
  const bend = (area) => ({ ...area, polygon: warpRing(area.polygon, warp), holes: area.holes.map((hole) => warpRing(hole, warp)) });
  return { ...drawing, faces: drawing.faces.map(bend), shadows: drawing.shadows.map(bend) };
}

// Mean darkness of every area in the finished drawing, relative to the paper, as
// a list of { area, darkness, pixels }. A side counts without its drop shadows.
async function measureTones(svg, { width, height, faces, shadows }) {
  const pixels = await rasterize(svg, width, height);
  const areas = [...faces, ...shadows];
  const owner = new Int32Array(width * height).fill(-1);
  const context = new OffscreenCanvas(1, 1).getContext("2d");
  areas.forEach((area, index) => {
    const path = areaPath(area);
    const xs = area.polygon.map(({ x }) => x);
    const ys = area.polygon.map(({ y }) => y);
    for (let y = Math.max(0, Math.floor(Math.min(...ys))); y < Math.min(height, Math.max(...ys)); y += 1) {
      for (let x = Math.max(0, Math.floor(Math.min(...xs))); x < Math.min(width, Math.max(...xs)); x += 1) {
        if (context.isPointInPath(path, x + 0.5, y + 0.5, "evenodd")) {
          owner[y * width + x] = index;
        }
      }
    }
  });

  const sums = areas.map(() => ({ light: 0, pixels: 0 }));
  const paper = { light: 0, pixels: 0 };
  owner.forEach((index, position) => {
    const x = position % width;
    const y = Math.floor(position / width);
    const isFrame = Math.min(x, y, width - 1 - x, height - 1 - y) < FRAME_MARGIN_PX;
    if (isFrame) {
      return;
    }
    const sum = index < 0 ? paper : sums[index];
    const [red, green, blue] = pixels.subarray(position * 4, position * 4 + 3);
    sum.light += 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    sum.pixels += 1;
  });
  const paperLight = paper.light / paper.pixels;
  return areas.map((area, index) => ({
    area,
    pixels: sums[index].pixels,
    darkness: sums[index].pixels > 0 ? 1 - sums[index].light / sums[index].pixels / paperLight : null,
  }));
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

// A drawing with one square per level and a drop shadow, to show the pure scale.
const SWATCH_PX = 56;
const SWATCH_STEP_PX = 80;

function buildScaleSvg(look) {
  const square = (index) => {
    const left = FRAME_MARGIN_PX + 10;
    const top = FRAME_MARGIN_PX + 10 + index * SWATCH_STEP_PX;
    return [[0, 0], [1, 0], [1, 1], [0, 1]].map(([x, y]) => ({ x: left + x * SWATCH_PX, y: top + y * SWATCH_PX }));
  };
  const faces = TONE_LEVELS.map(({ minBrightness }, index) => (
    Area.side({ cubeIndex: index, faceName: "top", polygon: square(index), brightness: minBrightness }, index)
  ));
  const shadows = [Area.shadow({ target: { kind: "floor" }, polygon: square(SHADOW_GROUP), holes: [] }, 0)];
  return new Artwork(look).toSvg({ width: 400, height: 600, faces, shadows });
}

function formatPercent(darkness) {
  return `${Math.round(darkness * 100)} %`;
}

function describeRow(row) {
  const { area, group, darkness, pixels } = row;
  const place = area.target.kind === "floor" ? "the floor" : `cube ${area.target.cubeIndex}, side "${area.target.faceName}"`;
  const light = area.brightness === null ? "" : `, turned to the light ${area.brightness.toFixed(2)}`;
  const tone = darkness === null ? "outside the picture" : `measured darkness ${formatPercent(darkness)}`;
  return `${GROUP_NAMES[group]} on ${place}: ${tone}${light}, ${pixels} pixels.`;
}

function groupColor(group) {
  return LEVEL_COLORS[group] || SHADOW_COLOR;
}

// All areas in flat colours, with the number of the level on every larger side.
function buildAreaMapSvg({ width, height }, rows, colorOf, labelOf) {
  const shapes = rows.map((row, index) => {
    const d = [row.area.polygon, ...row.area.holes].map((ring) => `M${ring.map(({ x, y }) => `${x},${y}`).join("L")}Z`).join("");
    return `<path data-row="${index}" d="${d}" fill="${colorOf(row)}" fill-rule="evenodd" stroke="#ffffff" stroke-width="0.8" />`;
  });
  const labels = rows.filter((row) => row.pixels > MIN_MEASURED_PX && row.group !== SHADOW_GROUP).map((row) => {
    const { polygon } = row.area;
    const x = polygon.reduce((sum, point) => sum + point.x, 0) / polygon.length;
    const y = polygon.reduce((sum, point) => sum + point.y, 0) / polygon.length;
    return `<text x="${x}" y="${y}" dy="0.35em">${labelOf(row)}</text>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}">`
    + `<rect width="${width}" height="${height}" fill="#efefef" />${shapes.join("")}`
    + `<g text-anchor="middle" font-family="sans-serif" font-size="13" font-weight="600" fill="#ffffff" stroke="#222222" stroke-width="3" paint-order="stroke" pointer-events="none">${labels.join("")}</g></svg>`;
}

function buildScaleChart(measured, swatchSvg) {
  const rowHeight = 62;
  const left = 196;
  const plotWidth = 330;
  const height = rowHeight * GROUP_NAMES.length + 30;
  const xOf = (darkness) => left + Math.max(0, Math.min(1, darkness)) * plotWidth;
  const swatchUrl = URL.createObjectURL(new Blob([swatchSvg], { type: "image/svg+xml" }));
  const grid = [0, 0.25, 0.5, 0.75, 1].map((value) => (
    `<line x1="${xOf(value)}" x2="${xOf(value)}" y1="0" y2="${height - 24}" stroke="#ded5c4" />`
    + `<text x="${xOf(value)}" y="${height - 6}" text-anchor="middle" fill="#6f655a">${formatPercent(value)}</text>`
  ));
  const lines = GROUP_NAMES.map((name, group) => {
    const top = group * rowHeight;
    const middle = top + rowHeight / 2;
    const rows = measured.filter((row) => row.group === group);
    const swatchTop = FRAME_MARGIN_PX + 10 + group * SWATCH_STEP_PX;
    const swatch = `<svg x="0" y="${top + 5}" width="52" height="52" viewBox="${FRAME_MARGIN_PX + 10} ${swatchTop} ${SWATCH_PX} ${SWATCH_PX}"><image href="${swatchUrl}" width="400" height="600" /></svg>`;
    // Spread the dots a little so that equal tones stay visible.
    const dots = rows.map((row, index) => (
      `<circle data-row="${row.index}" cx="${xOf(row.darkness)}" cy="${middle - 10 + (index % 5) * 5}" r="4" fill="${groupColor(group)}" stroke="#2f2924" stroke-width="0.8" />`
    ));
    const center = rows.length > 0 ? median(rows.map((row) => row.darkness)) : null;
    const marker = center === null ? "" : `<line x1="${xOf(center)}" x2="${xOf(center)}" y1="${top + 8}" y2="${top + rowHeight - 8}" stroke="#2f2924" stroke-width="2" />`;
    const summary = center === null ? "none in this drawing" : `${formatPercent(center)}, ${rows.length} pieces`;
    return `${swatch}<text x="62" y="${middle - 4}" font-weight="600">${name}</text><text x="62" y="${middle + 14}" fill="#6f655a">${summary}</text>${marker}${dots.join("")}`;
  });
  return { viewBox: `0 0 ${left + plotWidth + 20} ${height}`, content: `<g font-family="sans-serif" font-size="13" fill="#2f2924">${grid.join("")}${lines.join("")}</g>` };
}

function runChecks(rows, measured) {
  const checks = [];
  const present = GROUP_NAMES.map((name, group) => ({ name, values: measured.filter((row) => row.group === group).map((row) => row.darkness) }))
    .filter(({ values }) => values.length > 0)
    .map(({ name, values }) => ({ name, center: median(values) }));
  present.slice(1).forEach((group, index) => {
    const previous = present[index];
    const step = group.center - previous.center;
    checks.push({
      ok: step >= MIN_TONE_STEP,
      text: `"${group.name}" is ${Math.round(step * 100)} points darker than "${previous.name}".`,
    });
  });

  const levelsByCube = new Map();
  rows.filter((row) => row.group !== SHADOW_GROUP).forEach(({ area, group }) => {
    const byFace = levelsByCube.get(area.target.cubeIndex) || new Map();
    levelsByCube.set(area.target.cubeIndex, byFace.set(area.target.faceName, group));
  });
  const flatCubes = [...levelsByCube].filter(([, byFace]) => new Set(byFace.values()).size < byFace.size).map(([cubeIndex]) => cubeIndex);
  checks.push({
    ok: flatCubes.length === 0,
    text: flatCubes.length === 0
      ? "All visible sides of a cube have different levels."
      : `Two sides have the same level on cube ${flatCubes.join(", ")}.`,
  });

  const blank = measured.filter((row) => row.darkness < 0.01).length;
  checks.push({ ok: blank === 0, text: `${blank} pieces are as light as the paper.` });
  return checks;
}

function showChecks(checks) {
  document.getElementById("checks").replaceChildren(...checks.map(({ ok, text }) => {
    const item = document.createElement("li");
    item.className = ok ? "ok" : "fail";
    item.textContent = text;
    return item;
  }));
}

function grayFromDarkness({ darkness }) {
  const value = Math.round(255 * (1 - Math.max(0, darkness ?? 0)));
  return `rgb(${value}, ${value}, ${value})`;
}

async function main() {
  if (!params.has("hash")) {
    params.set("hash", randomHash());
    window.history.replaceState(null, "", `?${params}`);
  }
  document.getElementById("hashInput").value = params.get("hash");
  document.getElementById("hashForm").addEventListener("submit", (event) => {
    event.preventDefault();
    openHash(document.getElementById("hashInput").value.trim());
  });
  document.getElementById("randomButton").addEventListener("click", () => openHash(randomHash()));

  details.textContent = "Computing the drawing. This takes a few seconds.";
  const { svg, drawing: straightDrawing, look } = await runCollectorView();
  const drawing = bendAreas(straightDrawing, look);
  const levelBySide = assignToneLevels(drawing.faces);
  const rows = (await measureTones(svg, drawing)).map((row, index) => (
    { ...row, index, group: row.area.layer === "shadow" ? SHADOW_GROUP : levelBySide.get(row.area) }
  ));
  const measured = rows.filter((row) => row.pixels >= MIN_MEASURED_PX);

  const views = {
    drawing: svg,
    levels: buildAreaMapSvg(drawing, rows, (row) => groupColor(row.group), (row) => row.group + 1),
    measured: buildAreaMapSvg(drawing, rows, grayFromDarkness, (row) => Math.round(row.darkness * 100)),
  };
  const showMode = (mode) => {
    stage.innerHTML = views[mode];
    document.querySelectorAll("#modes button").forEach((button) => {
      button.setAttribute("aria-pressed", String(button.dataset.mode === mode));
    });
  };
  document.querySelectorAll("#modes button").forEach((button) => {
    button.addEventListener("click", () => showMode(button.dataset.mode));
  });
  showMode("drawing");

  const chart = buildScaleChart(measured, buildScaleSvg(look));
  const scale = document.getElementById("scale");
  scale.setAttribute("viewBox", chart.viewBox);
  scale.innerHTML = chart.content;
  showChecks(runChecks(rows, measured));

  // Hovering a dot or a side in the maps tells what it is.
  document.addEventListener("pointerover", (event) => {
    const index = event.target.closest?.("[data-row]")?.dataset.row;
    if (index !== undefined) {
      details.textContent = describeRow(rows[Number(index)]);
      document.querySelectorAll("#stage [data-row], #scale [data-row]").forEach((node) => {
        node.setAttribute("opacity", node.dataset.row === index ? "1" : "0.35");
      });
    }
  });
  document.addEventListener("pointerout", () => {
    document.querySelectorAll("[data-row]").forEach((node) => node.removeAttribute("opacity"));
  });
  details.textContent = "Point at a dot, or at a side in \"Levels\" and \"Measured tones\", to see its values.";
}

main().catch((error) => {
  console.error(error);
  details.textContent = `The measurement failed: ${error.message}. Reload the page to try again.`;
});
