// The paper that the drawing lies on: a plain sheet, and a texture of noise that
// covers the finished drawing, so that paper, cubes and strokes share one surface.
//
// The noise only adds faint marks around a clear sheet. It never lays a veil over
// the drawing, so the paper stays as light as `paperColor`.

import { createMulberry32, sanitizeHexColor } from "./drawingUtils.js";

// Standard paper look.
export const STANDARD_PAPER = {
  paperColor: "#f2f0e9",
  tintColor: "#4a4238",
  grainAmount: 0.13,
  grainSize: 2.5,
  grainSeed: 1079,
  toothAmount: 0.21,
  cloudAmount: 0.035,
  cloudSize: 65,
  cloudSeed: 688,
  feltAmount: 0,
  feltSize: 6,
  feltSeed: 311,
  unevenness: 0,
  fibreAmount: 0,
  fibreCount: 4000,
  fibreLength: 8,
  fibreSeed: 52,
  speckCount: 0,
};

// Everything that can be tuned, for the controls of the studio and the paper lab.
export const PAPER_CONTROLS = [
  { key: "paperColor", label: "Paper colour", type: "color" },
  { key: "tintColor", label: "Colour of grain and clouds", type: "color" },
  { key: "grainAmount", label: "Grain strength", min: 0, max: 1, step: 0.01, digits: 2 },
  { key: "grainSize", label: "Grain size (px)", min: 1.1, max: 8, step: 0.1, digits: 1 },
  { key: "grainSeed", label: "Grain seed", min: 1, max: 9999, step: 1, digits: 0 },
  { key: "toothAmount", label: "Paper showing through strokes", min: 0, max: 1, step: 0.01, digits: 2 },
  { key: "cloudAmount", label: "Cloud strength", min: 0, max: 0.5, step: 0.005, digits: 3 },
  { key: "cloudSize", label: "Cloud size (px)", min: 20, max: 800, step: 5, digits: 0 },
  { key: "cloudSeed", label: "Cloud seed", min: 1, max: 9999, step: 1, digits: 0 },
  { key: "feltAmount", label: "Felt strength", min: 0, max: 1, step: 0.01, digits: 2 },
  { key: "feltSize", label: "Felt size (px)", min: 2, max: 40, step: 0.5, digits: 1 },
  { key: "feltSeed", label: "Felt seed", min: 1, max: 9999, step: 1, digits: 0 },
  { key: "unevenness", label: "Felt differs across the sheet", min: 0, max: 1, step: 0.05, digits: 2 },
  { key: "fibreAmount", label: "Fibre strength", min: 0, max: 1, step: 0.01, digits: 2 },
  { key: "fibreCount", label: "Number of fibres", min: 0, max: 12000, step: 100, digits: 0 },
  { key: "fibreLength", label: "Fibre length (px)", min: 2, max: 80, step: 1, digits: 0 },
  { key: "fibreSeed", label: "Seed of fibres and specks", min: 1, max: 9999, step: 1, digits: 0 },
  { key: "speckCount", label: "Number of specks", min: 0, max: 1000, step: 10, digits: 0 },
];

const GRAIN_OCTAVES = 2;
const CLOUD_OCTAVES = 2;
const FELT_OCTAVES = 4;
// Spreads the sum of three noise channels over the range 0 to 1.
const FELT_GAIN = 1.2;
// Size of the regions in which the felt is stronger or weaker.
const UNEVEN_SIZE = 180;
const FIBRE_FLATNESS = 0.5;
// Noise values lie around 0.5 and rarely leave 0.25 to 0.75. This factor spreads
// the upper half over the range 0 to 1, so an amount is about the opacity of the
// strongest marks.
const NOISE_GAIN = 4;

// Missing, unknown and invalid entries of `options` are replaced by the standard.
export class Background {
  constructor(options = {}) {
    this.options = sanitizePaperOptions(options);
  }

  // The cubes are filled with it, so that they look cut from the same paper.
  get color() {
    return this.options.paperColor;
  }

  // SVG parts for an image of this size:
  // - defs: filter of the texture
  // - paper: the plain sheet, below the drawing
  // - texture: clouds, felt, grain and fibres without the sheet, on top of the drawing
  toSvgParts(width, height) {
    const area = `x="0" y="0" width="${width}" height="${height}"`;
    const paper = `<rect ${area} fill="${this.color}" />`;
    const marks = this.buildMarks();
    const fibres = this.buildFibres(width, height);
    if (!marks) {
      return { defs: "", paper, texture: fibres };
    }
    return {
      defs: `<filter id="paperTextureFilter" filterUnits="userSpaceOnUse" ${area} color-interpolation-filters="sRGB">${marks}</filter>`,
      paper,
      texture: `<rect id="paperTexture" ${area} filter="url(#paperTextureFilter)" pointer-events="none" />${fibres}`,
    };
  }

  // Clouds at the bottom, then the felt, then dark grain, then specks of bare paper.
  // Grain and bare specks use the two halves of the same noise. Noise is the
  // expensive part of the image, so a layer without strength is left out.
  buildMarks() {
    const { paperColor, tintColor, grainAmount, grainSize, grainSeed, toothAmount, cloudAmount, cloudSize, cloudSeed, feltAmount, feltSize, feltSeed, unevenness } = this.options;
    let primitives = "";
    const layers = [];
    if (cloudAmount > 0) {
      primitives += buildNoise("cloudNoise", cloudSize, CLOUD_OCTAVES, cloudSeed)
        + buildMarksFromNoise("cloudNoise", "clouds", tintColor, cloudAmount);
      layers.push("clouds");
    }
    if (feltAmount > 0) {
      primitives += buildFelt(tintColor, feltAmount, feltSize, feltSeed, unevenness);
      layers.push("felt");
    }
    if (grainAmount > 0 || toothAmount > 0) {
      primitives += buildNoise("grainNoise", grainSize, GRAIN_OCTAVES, grainSeed);
    }
    if (grainAmount > 0) {
      primitives += buildMarksFromNoise("grainNoise", "grain", tintColor, grainAmount);
      layers.push("grain");
    }
    if (toothAmount > 0) {
      primitives += buildMarksFromNoise("grainNoise", "tooth", paperColor, -toothAmount);
      layers.push("tooth");
    }
    if (layers.length < 2) {
      return primitives;
    }
    return `${primitives}<feMerge>${layers.map((name) => `<feMergeNode in="${name}" />`).join("")}</feMerge>`;
  }

  // Short curled hairs and small specks, darker than the sheet. They are lines and
  // no noise, so they look the same in every browser.
  buildFibres(width, height) {
    const { tintColor, fibreAmount, fibreCount, fibreLength, fibreSeed, speckCount } = this.options;
    if (fibreAmount <= 0) {
      return "";
    }
    const random = createMulberry32(fibreSeed);
    const start = () => `M${Math.round(random() * width)} ${Math.round(random() * height)}`;
    const shift = (length) => Math.round((random() - 0.5) * length * 20) / 10;
    let hairs = "";
    for (let i = 0; i < fibreCount; i += 1) {
      // Many short hairs and few long ones, lying rather along the sheet than across.
      const length = fibreLength * (0.3 + 1.7 * random() * random());
      hairs += `${start()}q${shift(length)} ${shift(length * FIBRE_FLATNESS)} ${shift(length * 2)} ${shift(length * 2 * FIBRE_FLATNESS)}`;
    }
    let specks = "";
    for (let i = 0; i < speckCount; i += 1) {
      specks += `${start()}h.1`;
    }
    return `<g id="paperFibres" fill="none" stroke="${tintColor}" stroke-linecap="round" opacity="${fibreAmount}" pointer-events="none">`
      + `<path d="${hairs}" stroke-width="0.7" /><path d="${specks}" stroke-width="1.8" /></g>`;
  }
}

function sanitizePaperOptions(options) {
  const clean = {};
  for (const { key, type, min, max } of PAPER_CONTROLS) {
    const value = options?.[key];
    if (type === "color") {
      clean[key] = sanitizeHexColor(value, STANDARD_PAPER[key]);
    } else {
      clean[key] = Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : STANDARD_PAPER[key];
    }
  }
  return clean;
}

function buildNoise(result, size, octaves, seed) {
  return `<feTurbulence type="fractalNoise" baseFrequency="${Number((1 / size).toFixed(5))}" numOctaves="${octaves}" seed="${Math.round(seed)}" result="${result}" />`;
}

// Flat felt: a soft tint that gets stronger and weaker everywhere, without clear
// places between its marks. It only darkens, because light marks would also lie on
// the strokes and make them grey. With `unevenness` it is weaker in some large soft
// regions than in others.
function buildFelt(color, amount, size, seed, unevenness) {
  // The sum of three independent channels hides the grid that the noise is built on.
  const slope = Number((amount * FELT_GAIN).toFixed(3));
  const base = Number((amount * (0.5 - 1.5 * FELT_GAIN)).toFixed(3));
  let svg = buildNoise("feltNoise", size, FELT_OCTAVES, seed)
    + `<feColorMatrix in="feltNoise" type="matrix" values="${colorRows(color)} ${slope} ${slope} ${slope} 0 ${base}" result="felt" />`;
  if (unevenness > 0) {
    const unevenSlope = Number((unevenness * 3).toFixed(3));
    const unevenBase = Number((1 - unevenness * 2).toFixed(3));
    svg += buildNoise("unevenNoise", UNEVEN_SIZE, 2, seed + 1)
      + `<feColorMatrix in="unevenNoise" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 ${unevenSlope} 0 0 0 ${unevenBase}" result="uneven" />`
      + `<feComposite in="felt" in2="uneven" operator="in" result="felt" />`;
  }
  return svg;
}

// Paints one colour whose opacity follows the noise: where it is above its middle
// value for a positive amount, below it for a negative one, and nothing elsewhere.
function buildMarksFromNoise(noise, result, color, amount) {
  const slope = Number((amount * NOISE_GAIN).toFixed(3));
  return `<feColorMatrix in="${noise}" type="matrix" values="${colorRows(color)} 0 0 0 ${slope} ${-slope / 2}" result="${result}" />`;
}

// The first three rows of a colour matrix that replaces every colour by this one.
function colorRows(color) {
  return [1, 3, 5]
    .map((start) => `0 0 0 0 ${Number((parseInt(color.slice(start, start + 2), 16) / 255).toFixed(3))}`)
    .join(" ");
}

// The paper options as the URL parameter `preset`, which the collector view, the
// studio and the paper lab understand.
export function encodePaperPreset(paperOptions) {
  return btoa(JSON.stringify(sanitizePaperOptions(paperOptions)));
}

// Returns null if the parameter is missing or damaged.
export function decodePaperPreset(searchParams) {
  try {
    const preset = JSON.parse(atob(searchParams.get("preset") || ""));
    return preset && typeof preset === "object" ? preset : null;
  } catch (_error) {
    return null;
  }
}
