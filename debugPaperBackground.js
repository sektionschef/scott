// The paper lab: tune the background and look at its layers one by one. It draws
// with Artwork and Background, the classes of the collector view, and passes its
// settings on in the URL parameter `preset`, so nothing here can look different there.

import { Artwork } from "./artwork.js";
import { Background, decodePaperPreset, encodePaperPreset, PAPER_CONTROLS, STANDARD_PAPER } from "./background.js";

const WIDTH = 1600;
const HEIGHT = 900;
// Grain is too fine to be seen on a scaled image, so its layers show a detail.
const DETAIL = { width: 400, height: 225 };
// Papers to start from. Values that are missing here are those of the standard.
const VARIANTS = {
  startFibres: {
    grainAmount: 0, toothAmount: 0.14, cloudAmount: 0.025, cloudSize: 260, feltAmount: 0.12, feltSize: 4,
    unevenness: 0.4, fibreAmount: 0.25, fibreCount: 12000, fibreLength: 5, speckCount: 150,
  },
  startFelt: {
    grainAmount: 0, toothAmount: 0.14, cloudAmount: 0.035, cloudSize: 260, feltAmount: 0.13, feltSize: 5.5,
    unevenness: 0.5, fibreAmount: 0.1, fibreCount: 3000, fibreLength: 7, speckCount: 30,
  },
};
const EMPTY_DRAWING = { width: WIDTH, height: HEIGHT, faces: [], shadows: [] };
const SAMPLE_HASH = "0x680f6a3126a1e6994f73c2d5849aeaf8d5d2a56eeebc3203571a52106258e3e5";

const byId = (id) => document.getElementById(id);
const searchParams = new URLSearchParams(window.location.search);
const hash = searchParams.get("hash") || SAMPLE_HASH;
let options = new Background(decodePaperPreset(searchParams) || {}).options;
let layersShown = false;
let cubesShown = false;
// The collector view in a frame; it is loaded when cubes are first shown.
let cubesFrame = null;
let cubesReady = false;
let renderQueued = false;
let measureTimer = 0;
let measureCount = 0;

function setStatus(text) {
  byId("labStatus").textContent = text;
}

function requestRender() {
  if (renderQueued) {
    return;
  }
  renderQueued = true;
  window.requestAnimationFrame(() => {
    renderQueued = false;
    render();
  });
}

function render() {
  if (layersShown) {
    renderLayers();
  } else {
    byId("finishedView").innerHTML = cubesShown && cubesReady
      ? cubesFrame.contentWindow.redrawCamogliOnPaper(options)
      : new Artwork({ paper: options }).toSvg(EMPTY_DRAWING);
  }
  // Browsers stop the animation of hidden frames, so the falling cubes are shown.
  const waitingForCubes = Boolean(cubesFrame) && !cubesReady;
  byId("cubesView").hidden = !waitingForCubes;
  byId("finishedView").hidden = layersShown || waitingForCubes;
  byId("layersView").hidden = !layersShown;
  byId("exaggerationRow").hidden = !layersShown;
  byId("exaggerationValue").textContent = `x ${byId("exaggeration").value}`;
  byId("showFinished").setAttribute("aria-pressed", String(!layersShown));
  byId("showLayers").setAttribute("aria-pressed", String(layersShown));
  byId("toggleCubes").setAttribute("aria-pressed", String(cubesShown));
  updateLinks();
  window.clearTimeout(measureTimer);
  measureTimer = window.setTimeout(measurePaper, 200);
}

// The background as a file of its own, without frame. Each one is shown as an
// image, because filters with the same id in one page would replace each other.
function buildBackgroundSvg(paperOptions, view = { width: WIDTH, height: HEIGHT }, sheetColor = null) {
  const background = new Background(paperOptions);
  const { defs, paper, texture } = background.toSvgParts(WIDTH, HEIGHT);
  const sheet = sheetColor ? `<rect width="${WIDTH}" height="${HEIGHT}" fill="${sheetColor}" />` : paper;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${view.width} ${view.height}" width="${view.width}" height="${view.height}"><defs>${defs}</defs>${sheet}${texture}</svg>`;
}

function toImageUrl(svg) {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function renderLayers() {
  const factor = Number(byId("exaggeration").value);
  const off = { grainAmount: 0, toothAmount: 0, cloudAmount: 0, feltAmount: 0, fibreAmount: 0 };
  const layers = [
    ["Paper colour", buildBackgroundSvg({ ...options, ...off })],
    [`Clouds, x ${factor}`, buildBackgroundSvg({ ...options, ...off, cloudAmount: options.cloudAmount * factor })],
    [`Grain, x ${factor}, detail`, buildBackgroundSvg({ ...options, ...off, grainAmount: options.grainAmount * factor }, DETAIL)],
    [`Paper showing through strokes, x ${factor}, detail on black`, buildBackgroundSvg({ ...options, ...off, toothAmount: options.toothAmount * factor }, DETAIL, "#151515")],
    [`Felt, x ${factor}, detail`, buildBackgroundSvg({ ...options, ...off, feltAmount: options.feltAmount * factor }, DETAIL)],
    [`Fibres, x ${factor}, detail`, buildBackgroundSvg({ ...options, ...off, fibreAmount: options.fibreAmount * factor }, DETAIL)],
  ];
  byId("layersView").innerHTML = layers
    .map(([caption, svg]) => `<figure><img alt="" src="${toImageUrl(svg)}" /><figcaption>${caption}</figcaption></figure>`)
    .join("");
}

// Average colour of the drawn paper and the standard deviation of its brightness.
async function measurePaper() {
  measureCount += 1;
  const count = measureCount;
  const image = new Image();
  image.src = toImageUrl(buildBackgroundSvg(options));
  await image.decode();
  if (count !== measureCount) {
    return;
  }
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.drawImage(image, 0, 0);
  const { data } = context.getImageData(0, 0, WIDTH, HEIGHT);
  const sums = [0, 0, 0];
  let brightnessSum = 0;
  let squareSum = 0;
  for (let i = 0; i < data.length; i += 4) {
    const brightness = (data[i] + data[i + 1] + data[i + 2]) / 3;
    sums[0] += data[i];
    sums[1] += data[i + 1];
    sums[2] += data[i + 2];
    brightnessSum += brightness;
    squareSum += brightness * brightness;
  }
  const pixels = data.length / 4;
  const mean = brightnessSum / pixels;
  byId("colorSet").textContent = options.paperColor;
  byId("colorDrawn").textContent = `#${sums.map((sum) => Math.round(sum / pixels).toString(16).padStart(2, "0")).join("")}`;
  byId("noiseDrawn").textContent = Math.sqrt(Math.max(0, squareSum / pixels - mean * mean)).toFixed(1);
}

function updateLinks() {
  const query = new URLSearchParams({ hash, preset: encodePaperPreset(options) });
  byId("collectorLink").href = `./index.html?${query}`;
  byId("studioLink").href = `./camogli-3d.html?${query}`;
  window.history.replaceState({}, "", `?${query}`);
}

function setOptions(nextOptions) {
  options = new Background(nextOptions).options;
  for (const control of PAPER_CONTROLS) {
    byId(control.key).value = String(options[control.key]);
    updateValueLabel(control);
  }
  requestRender();
}

function updateValueLabel({ key, type, digits }) {
  byId(`${key}Value`).textContent = type === "color" ? options[key] : options[key].toFixed(digits);
}

function buildControls() {
  for (const control of PAPER_CONTROLS) {
    const { key, label, type = "range", min, max, step } = control;
    const row = document.createElement("div");
    const limits = type === "range" ? `min="${min}" max="${max}" step="${step}"` : "";
    row.innerHTML = `<div class="row"><label for="${key}">${label}</label><span id="${key}Value" class="value"></span></div><input id="${key}" type="${type}" ${limits} />`;
    byId("parameters").appendChild(row);
    byId(key).addEventListener("input", (event) => {
      options[key] = type === "color" ? event.target.value : Number(event.target.value);
      updateValueLabel(control);
      requestRender();
    });
  }
}

// The cubes come from the collector view itself, which needs some seconds until
// they have settled. After that only the paper changes.
function loadCubes() {
  setStatus("The cubes are falling, this takes about 10 seconds.");
  cubesFrame = document.createElement("iframe");
  cubesFrame.id = "cubesFrame";
  cubesFrame.src = `./index.html?hash=${encodeURIComponent(hash)}`;
  byId("cubesView").appendChild(cubesFrame);
  const timer = window.setInterval(() => {
    if (cubesFrame.contentWindow?.lastCamogliDrawing) {
      window.clearInterval(timer);
      cubesReady = true;
      setStatus("");
      requestRender();
    }
  }, 250);
}

byId("showFinished").addEventListener("click", () => {
  layersShown = false;
  requestRender();
});
byId("showLayers").addEventListener("click", () => {
  layersShown = true;
  requestRender();
});
byId("toggleCubes").addEventListener("click", () => {
  cubesShown = !cubesShown;
  layersShown = false;
  if (cubesShown && !cubesFrame) {
    loadCubes();
  }
  requestRender();
});
byId("exaggeration").addEventListener("input", requestRender);
byId("resetValues").addEventListener("click", () => setOptions(STANDARD_PAPER));
for (const [id, values] of Object.entries(VARIANTS)) {
  byId(id).addEventListener("click", () => setOptions({ ...STANDARD_PAPER, paperColor: options.paperColor, ...values }));
}
byId("copyValues").addEventListener("click", async () => {
  const lines = Object.entries(options).map(([key, value]) => `  ${key}: ${JSON.stringify(value)},`);
  const text = `{\n${lines.join("\n")}\n}`;
  try {
    await navigator.clipboard.writeText(text);
    setStatus("Values copied.");
  } catch (_error) {
    setStatus(`The browser blocked the clipboard. Copy the values here: ${text}`);
  }
});

buildControls();
setOptions(options);
