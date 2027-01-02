// Debug page for the distance of the camera: the same piles in every framing,
// with the bounds of what is drawn and the margins to the white frame.
//
// The bounds are measured on the finished drawing, not taken from framing.js, so
// a mistake in the framing shows here.
//
// URL parameters: first, count, pile, framings (comma-separated), hatched=0, guides=0,
// and hashes (comma-separated) instead of the numbered test piles.

import { Artwork, FRAME_WIDTH_PX } from "./artwork.js";
import { FRAMINGS, STANDARD_FRAMING } from "./framing.js";
import { createInkValues, STANDARD_LOOK } from "./inkRules.js";
import { PILES, readPileName } from "./pileRules.js";
import { Scene, START_VIEW } from "./scene.js";

const STANDARD_SKEW = createInkValues(STANDARD_LOOK)?.inkSkew;
const OLD_VIEW = "old view";

const node = (id) => document.getElementById(id);
const params = new URLSearchParams(window.location.search);
// More than a pile is high.
const HEIGHT_LIMIT = 10;
let currentRun = 0;

async function testHash(index) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`scott-3d-${index}`));
  return `0x${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

function settlePile(hash) {
  const scene = new Scene({ pile: PILES[readPileName(params, hash)], random: Seed.createRandom(hash), distortion: STANDARD_SKEW });
  scene.build();
  let isFinished = false;
  while (!isFinished) {
    isFinished = Boolean(scene.stepToRest());
  }
  return scene;
}

function setView(scene, framing) {
  if (framing === OLD_VIEW) {
    scene.camera.position.copy(START_VIEW.camera);
    scene.camera.lookAt(START_VIEW.target.x, START_VIEW.target.y, START_VIEW.target.z);
  } else {
    scene.frameCubes(FRAMINGS[framing]);
  }
}

function boundsOf(areas) {
  const points = areas.flatMap((area) => area.polygon);
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
}

// Distance to the inner edge of the white frame; negative where the pile runs out.
function marginsOf({ left, right, top, bottom }, { width, height }) {
  return {
    left: Math.round(left - FRAME_WIDTH_PX),
    right: Math.round(width - FRAME_WIDTH_PX - right),
    top: Math.round(top - FRAME_WIDTH_PX),
    bottom: Math.round(height - FRAME_WIDTH_PX - bottom),
  };
}

function guidesSvg(cubes, all, margins, { width, height }) {
  const rect = ({ left, right, top, bottom }, color, extra = "") => (
    `<rect x="${left}" y="${top}" width="${right - left}" height="${bottom - top}" fill="none" stroke="${color}" stroke-width="4" ${extra}/>`
  );
  const inner = { left: FRAME_WIDTH_PX, right: width - FRAME_WIDTH_PX, top: FRAME_WIDTH_PX, bottom: height - FRAME_WIDTH_PX };
  const clampX = (x) => Math.min(width - 90, Math.max(90, x));
  const clampY = (y) => Math.min(height - 60, Math.max(75, y));
  const middle = { x: (all.left + all.right) / 2, y: (all.top + all.bottom) / 2 };
  const label = (x, y, text) => (
    `<text x="${clampX(x)}" y="${clampY(y)}" text-anchor="middle" font-family="sans-serif" font-size="34" font-weight="600" fill="#b8431f" stroke="#f5f1e8" stroke-width="8" paint-order="stroke">${text}</text>`
  );
  const line = (x1, y1, x2, y2) => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#b8431f" stroke-width="3" />`;
  return `<svg viewBox="0 0 ${width} ${height}">`
    + rect(inner, "#7d5f3e")
    + rect(cubes, "#1a6fb0", 'stroke-dasharray="16 10"')
    + rect(all, "#b8431f", 'stroke-dasharray="16 10"')
    + line(inner.left, middle.y, all.left, middle.y) + line(all.right, middle.y, inner.right, middle.y)
    + line(middle.x, inner.top, middle.x, all.top) + line(middle.x, all.bottom, middle.x, inner.bottom)
    + label((inner.left + all.left) / 2, middle.y - 14, margins.left)
    + label((inner.right + all.right) / 2, middle.y - 14, margins.right)
    + label(middle.x + 60, (inner.top + all.top) / 2 + 12, margins.top)
    + label(middle.x + 60, (inner.bottom + all.bottom) / 2 + 12, margins.bottom)
    + "</svg>";
}

function buildFigure(scene, framing, { hatched, guides }) {
  setView(scene, framing);
  const { picture } = scene.pile;
  const drawing = scene.capture(picture.width, picture.height);
  const cubes = boundsOf(drawing.faces);
  const all = boundsOf([...drawing.faces, ...drawing.shadows]);
  const margins = marginsOf(all, picture);
  const isCropped = Object.values(margins).some((margin) => margin < 0);
  const share = Math.round(((all.bottom - all.top) / picture.height) * 100);

  // As an image, every drawing keeps the ids of its filters to itself.
  const svg = new Artwork({ faceStyle: hatched ? "hatched" : "flat" }).toSvg(drawing);
  const figure = document.createElement("figure");
  figure.innerHTML = `<div class="stack"><img alt="Pile of cubes, framing ${framing}" src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}" /></div>`
    + `<figcaption><strong>${framing}</strong>${framing === STANDARD_FRAMING ? " (standard)" : ""}: ${share} % of the height`
    + `${isCropped ? ', <span class="warning">runs out of the picture</span>' : ""}</figcaption>`;
  if (guides) {
    figure.firstChild.insertAdjacentHTML("beforeend", guidesSvg(cubes, all, margins, picture));
  }
  figure.dataset.framing = framing;
  figure.dataset.margins = JSON.stringify(margins);
  return figure;
}

function hasStrayCube(scene) {
  const { width, depth } = scene.pile.box;
  // More than half the diagonal of the box, so that its direction does not matter.
  const sideLimit = Math.hypot(width, depth) / 2 + 0.2;
  return scene.cubes.some(({ body: { position } }) => (
    position.y > HEIGHT_LIMIT || Math.max(Math.abs(position.x), Math.abs(position.z)) > sideLimit
  ));
}

// Lets the browser show what is finished before the next pile is computed.
const nextFrame = () => new Promise((resolve) => { setTimeout(resolve, 0); });

async function draw() {
  const run = ++currentRun;
  const first = Math.max(0, Math.round(Number(node("first").value) || 0));
  const count = Math.min(50, Math.max(1, Math.round(Number(node("count").value) || 1)));
  const framings = [...document.querySelectorAll("[name=framing]:checked")].map((input) => input.value);
  const options = { hatched: node("hatched").checked, guides: node("guides").checked };
  const givenHashes = (params.get("hashes") || "").split(",").filter((hash) => /^0x[0-9a-f]{64}$/i.test(hash));
  const total = givenHashes.length || count;
  const piles = node("piles");
  piles.replaceChildren();
  piles.style.setProperty("--columns", String(Math.max(1, framings.length)));

  for (let i = 0; i < total; i += 1) {
    node("status").textContent = `Drawing pile ${i + 1} of ${total}`;
    await nextFrame();
    const hash = givenHashes[i]?.toLowerCase() || await testHash(first + i);
    if (run !== currentRun) {
      return;
    }
    const scene = settlePile(hash);
    const title = document.createElement("div");
    title.className = "hash";
    title.innerHTML = `${givenHashes.length ? "Pile" : `Pile ${first + i}`} <a href="./index.html?hash=${hash}&pile=${readPileName(params, hash)}"><code>${hash}</code></a>`
      + `${hasStrayCube(scene) ? ' <span class="warning">A cube has left the box, so the view stays far away.</span>' : ""}`;
    const row = document.createElement("div");
    row.className = "row";
    piles.append(title, row);
    for (const framing of framings) {
      row.append(buildFigure(scene, framing, options));
      await nextFrame();
      if (run !== currentRun) {
        return;
      }
    }
  }
  node("status").textContent = "Done";
}

const chosen = (params.get("framings") || [OLD_VIEW, ...Object.keys(FRAMINGS)].join(",")).split(",");
node("framings").innerHTML = [OLD_VIEW, ...Object.keys(FRAMINGS)].map((name) => (
  `<label><input type="checkbox" name="framing" value="${name}" ${chosen.includes(name) ? "checked" : ""} /> ${name}</label>`
)).join(" ");
for (const id of ["first", "count"]) {
  if (params.has(id)) {
    node(id).value = params.get(id);
  }
}
node("hatched").checked = params.get("hatched") !== "0";
node("guides").checked = params.get("guides") !== "0";
node("controls").addEventListener("submit", (event) => {
  event.preventDefault();
  draw();
});
draw();
