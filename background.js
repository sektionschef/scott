// The paper that the drawing lies on: a plain sheet, and a texture of noise that
// covers the finished drawing, so that paper, cubes and strokes share one surface.
//
// The noise only adds faint marks around a clear sheet. It never lays a veil over
// the drawing, so the paper stays as light as `paperColor`.

import { sanitizeHexColor } from "./drawingUtils.js";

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
];

const GRAIN_OCTAVES = 2;
const CLOUD_OCTAVES = 2;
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
  // - texture: grain and clouds without the sheet, on top of the drawing
  toSvgParts(width, height) {
    const area = `x="0" y="0" width="${width}" height="${height}"`;
    const paper = `<rect ${area} fill="${this.color}" />`;
    const marks = this.buildMarks();
    if (!marks) {
      return { defs: "", paper, texture: "" };
    }
    return {
      defs: `<filter id="paperTextureFilter" filterUnits="userSpaceOnUse" ${area} color-interpolation-filters="sRGB">${marks}</filter>`,
      paper,
      texture: `<rect id="paperTexture" ${area} filter="url(#paperTextureFilter)" pointer-events="none" />`,
    };
  }

  // Clouds at the bottom, then dark grain, then specks of bare paper. Grain and
  // specks use the two halves of the same noise. Noise is the expensive part of
  // the image, so a layer without strength is left out.
  buildMarks() {
    const { paperColor, tintColor, grainAmount, grainSize, grainSeed, toothAmount, cloudAmount, cloudSize, cloudSeed } = this.options;
    let primitives = "";
    const layers = [];
    if (cloudAmount > 0) {
      primitives += buildNoise("cloudNoise", cloudSize, CLOUD_OCTAVES, cloudSeed)
        + buildMarksFromNoise("cloudNoise", "clouds", tintColor, cloudAmount);
      layers.push("clouds");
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

// Paints one colour whose opacity follows the noise: where it is above its middle
// value for a positive amount, below it for a negative one, and nothing elsewhere.
function buildMarksFromNoise(noise, result, color, amount) {
  const [red, green, blue] = [1, 3, 5].map((start) => Number((parseInt(color.slice(start, start + 2), 16) / 255).toFixed(3)));
  const slope = Number((amount * NOISE_GAIN).toFixed(3));
  return `<feColorMatrix in="${noise}" type="matrix" values="0 0 0 0 ${red} 0 0 0 0 ${green} 0 0 0 0 ${blue} 0 0 0 ${slope} ${-slope / 2}" result="${result}" />`;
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
