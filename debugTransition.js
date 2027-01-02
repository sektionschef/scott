// Debug page for the way from the model to the drawing: plays every order of the strokes
// on the same pile, with sliders for its timing. Nothing here changes the drawing.
//
// URL parameters: hash and pile, as in the collector view, and fall=0 to skip the fall.

import "./seed.js";
import * as THREE from "./vendor/three/three.module.js";
import { Artwork, buildSvgFrameParts } from "./artwork.js";
import { Background } from "./background.js";
import { DrawingTransition, STANDARD_TRANSITION } from "./drawingTransition.js";
import { FallRecording } from "./fallRecording.js";
import { FRAMINGS, STANDARD_FRAMING } from "./framing.js";
import { createInkSeed } from "./inkEffects.js";
import { createInkValues, STANDARD_LOOK } from "./inkRules.js";
import { PILES, readPileName } from "./pileRules.js";
import { FIXED_STEP_SECONDS, LIVE_EXPOSURE, Scene } from "./scene.js";

const SLICE_MS = 50;
const MAX_STEPS_PER_FRAME = 12;
const ORDERS = [
  { order: "cubes", label: "Cube by cube" },
  { order: "light", label: "From dark to light" },
  { order: "spread", label: "Spreading" },
];
const SLIDERS = [
  { key: "seconds", label: "Length of the animation (s)", min: 2, max: 15, step: 0.5 },
  { key: "overlap", label: "Cubes or sides in work at once", min: 0.05, max: 1, step: 0.05 },
  { key: "strokeSeconds", label: "Time for one stroke (s)", min: 0.05, max: 2, step: 0.05 },
  { key: "fadeSeconds", label: "Time for the shading to recede (s)", min: 0.2, max: 5, step: 0.1 },
];

const node = (id) => document.getElementById(id);
const params = new URLSearchParams(window.location.search);
const look = { ink: createInkValues(STANDARD_LOOK) };
const background = new Background();
const settings = { ...STANDARD_TRANSITION };
const nextFrame = () => new Promise((resolve) => { requestAnimationFrame(resolve); });
const pause = () => new Promise((resolve) => { setTimeout(resolve, 0); });

let renderer = null;
let pile = null;
let transition = null;
// A newer start ends what is still playing.
let currentRun = 0;

function createStage() {
  renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.LinearToneMapping;
  renderer.toneMappingExposure = LIVE_EXPOSURE;
  node("picture").append(renderer.domElement);
}

// Gives the stage the format of the pile, with its paper and frame.
function setFormat({ width, height }) {
  renderer.setSize(width, height, false);
  node("picture").style.setProperty("--aspect", String(width / height));
  const { defs, texture } = background.toSvgParts(width, height);
  const frame = buildSvgFrameParts(width, height, "stageFrame").overlay;
  node("paper")?.remove();
  node("picture").insertAdjacentHTML("beforeend", `<svg id="paper" viewBox="0 0 ${width} ${height}" aria-hidden="true"><defs>${defs}</defs>${texture}${frame}</svg>`);
}

// Computes the pile in short slices, so that the page stays responsive.
async function dropPile(hash, run) {
  const scene = new Scene({ pile: PILES[readPileName(params, hash)], random: Seed.createRandom(hash), distortion: look.ink?.inkSkew });
  scene.setPaperColor(background.color);
  scene.build();
  const recording = new FallRecording(scene);
  let isAtRest = false;
  while (!isAtRest) {
    const pauseAt = performance.now() + SLICE_MS;
    while (!isAtRest && performance.now() < pauseAt) {
      isAtRest = Boolean(scene.stepToRest());
      recording.addStep();
    }
    await pause();
    if (run !== currentRun) {
      return null;
    }
  }
  scene.frameCubes(FRAMINGS[STANDARD_FRAMING]);
  const drawing = scene.capture(scene.pile.picture.width, scene.pile.picture.height);
  return { scene, recording, drawing, svg: new Artwork({ ...look, inkSeed: createInkSeed(hash) }).toSvg(drawing) };
}

async function playFall({ scene, recording }, run) {
  let position = 0;
  let previous = await nextFrame();
  while (position < recording.length - 1 && run === currentRun) {
    const now = await nextFrame();
    position = Math.min(recording.length - 1, position + Math.min(MAX_STEPS_PER_FRAME, (now - previous) / 1000 / FIXED_STEP_SECONDS));
    previous = now;
    recording.show(Math.floor(position));
    renderer.render(scene.scene, scene.camera);
  }
}

async function playTransition(run) {
  transition?.dispose();
  const { scene, recording, drawing, svg } = pile;
  recording.show(recording.length - 1);
  const next = new DrawingTransition({ renderer, scene, drawing, svg, paperColor: background.color, settings });
  transition = next;
  const startedAt = performance.now();
  await next.prepare();
  if (run !== currentRun) {
    return;
  }
  const preparation = performance.now() - startedAt;
  node("status").textContent = "The drawing grows out of the model";
  // The model stands still for a moment before the first stroke.
  await new Promise((resolve) => { setTimeout(resolve, 300); });
  const playedAt = performance.now();
  await next.play();
  if (run === currentRun) {
    window.transitionTimings = { preparation, played: performance.now() - playedAt };
    node("status").textContent = "Finished. Tap a version to see it again.";
  }
}

function showPressed() {
  for (const button of node("orders").children) {
    button.setAttribute("aria-pressed", String(button.dataset.order === settings.order));
  }
}

async function run(work) {
  currentRun += 1;
  transition?.stop();
  try {
    await work(currentRun);
  } catch (error) {
    console.error(error);
    node("status").textContent = `The animation failed: ${error.message}. Please try a new pile.`;
  }
}

const replay = () => pile && run(playTransition);

const start = (hash) => run(async (id) => {
  pile = null;
  node("status").textContent = "Computing the pile";
  const next = await dropPile(hash, id);
  if (!next) {
    return;
  }
  pile = next;
  setFormat(pile.scene.pile.picture);
  if (params.get("fall") !== "0") {
    node("status").textContent = "The cubes fall";
    await playFall(pile, id);
  }
  if (id === currentRun) {
    await playTransition(id);
  }
});

function randomHash() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return `0x${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

for (const { order, label } of ORDERS) {
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.order = order;
  button.textContent = label;
  button.addEventListener("click", () => {
    settings.order = order;
    showPressed();
    replay();
  });
  node("orders").append(button);
}
showPressed();

for (const { key, label, min, max, step } of SLIDERS) {
  const line = document.createElement("label");
  line.innerHTML = `${label}<output>${settings[key]}</output><input type="range" min="${min}" max="${max}" step="${step}" value="${settings[key]}" />`;
  const input = line.querySelector("input");
  input.addEventListener("input", () => {
    settings[key] = Number(input.value);
    line.querySelector("output").textContent = input.value;
  });
  input.addEventListener("change", replay);
  node("sliders").append(line);
}

node("newPile").addEventListener("click", () => start(randomHash()));
node("copy").addEventListener("click", async () => {
  const values = JSON.stringify(settings);
  try {
    await navigator.clipboard.writeText(values);
    node("status").textContent = "Copied. Paste the values into the chat.";
  } catch (_error) {
    // Some frames forbid the clipboard. The text can be copied by hand then.
    node("status").textContent = values;
  }
});

createStage();
start(Seed.hash);
