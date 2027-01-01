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
  reliefAmount: 0,
  reliefSize: 7,
  reliefSeed: 311,
  unevenness: 0,
  fibreAmount: 0,
  fibreCount: 500,
  fibreLength: 26,
  fibreSeed: 52,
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
  { key: "reliefAmount", label: "Relief strength", min: 0, max: 1, step: 0.01, digits: 2 },
  { key: "reliefSize", label: "Relief size (px)", min: 2, max: 40, step: 0.5, digits: 1 },
  { key: "reliefSeed", label: "Relief seed", min: 1, max: 9999, step: 1, digits: 0 },
  { key: "unevenness", label: "Relief differs across the sheet", min: 0, max: 1, step: 0.05, digits: 2 },
  { key: "fibreAmount", label: "Fibre strength", min: 0, max: 1, step: 0.01, digits: 2 },
  { key: "fibreCount", label: "Number of fibres", min: 0, max: 3000, step: 50, digits: 0 },
  { key: "fibreLength", label: "Fibre length (px)", min: 4, max: 120, step: 1, digits: 0 },
  { key: "fibreSeed", label: "Fibre seed", min: 1, max: 9999, step: 1, digits: 0 },
];

const GRAIN_OCTAVES = 2;
const CLOUD_OCTAVES = 2;
const RELIEF_OCTAVES = 3;
// Size of the regions in which the relief is stronger or weaker.
const UNEVEN_SIZE = 180;
// The slope of the relief is small compared to its height; this factor brings the
// steepest places near the full strength.
const RELIEF_GAIN = 5;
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

  // Clouds at the bottom, then the relief, then dark grain, then specks of bare paper. Grain and
  // specks use the two halves of the same noise. Noise is the expensive part of
  // the image, so a layer without strength is left out.
  buildMarks() {
    const { paperColor, tintColor, grainAmount, grainSize, grainSeed, toothAmount, cloudAmount, cloudSize, cloudSeed, reliefAmount, reliefSize, reliefSeed, unevenness } = this.options;
    let primitives = "";
    const layers = [];
    if (cloudAmount > 0) {
      primitives += buildNoise("cloudNoise", cloudSize, CLOUD_OCTAVES, cloudSeed)
        + buildMarksFromNoise("cloudNoise", "clouds", tintColor, cloudAmount);
      layers.push("clouds");
    }
    if (reliefAmount > 0) {
      primitives += buildRelief(tintColor, reliefAmount, reliefSize, reliefSeed, unevenness);
      layers.push("relief");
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

  // Short curved hairs, half of them darker and half lighter than the sheet. They
  // are lines and no noise, so they look the same in every browser.
  buildFibres(width, height) {
    const { tintColor, fibreAmount, fibreCount, fibreLength, fibreSeed } = this.options;
    if (fibreAmount <= 0 || fibreCount <= 0) {
      return "";
    }
    const random = createRandom(fibreSeed);
    const paths = { [tintColor]: "", "#ffffff": "" };
    for (let i = 0; i < fibreCount; i += 1) {
      const color = i % 2 === 0 ? tintColor : "#ffffff";
      const length = fibreLength * (0.4 + 1.2 * random());
      const offset = () => Math.round((random() - 0.5) * length * 2);
      paths[color] += `M${Math.round(random() * width)} ${Math.round(random() * height)}q${offset()} ${offset()} ${offset()} ${offset()}`;
    }
    const lines = Object.entries(paths)
      .map(([color, d]) => `<path d="${d}" stroke="${color}" />`)
      .join("");
    return `<g id="paperFibres" fill="none" stroke-width="0.7" stroke-linecap="round" opacity="${fibreAmount}" pointer-events="none">${lines}</g>`;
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

// Bumps lit from the upper left: the height minus the height one step away is the
// slope. Slopes away from the light get the tint, slopes towards it get white.
// Plain arithmetic, because the lighting filters of the browsers differ.
function buildRelief(color, amount, size, seed, unevenness) {
  // A step that grows with the bumps keeps the slope equally strong at every size.
  const step = Number((size / 5).toFixed(2));
  const gain = Number((amount * RELIEF_GAIN).toFixed(3));
  const toAlpha = (input, result) => `<feColorMatrix in="${input}" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0" result="${result}" />`;
  let svg = buildNoise("reliefNoise", size, RELIEF_OCTAVES, seed)
    + toAlpha("reliefNoise", "height")
    + `<feOffset in="height" dx="${step}" dy="${step}" result="heightBeside" />`;
  const sides = [["reliefDark", "height", "heightBeside", color], ["reliefLight", "heightBeside", "height", "#ffffff"]];
  for (const [result, from, minus, paint] of sides) {
    svg += `<feComposite in="${from}" in2="${minus}" operator="arithmetic" k2="${gain}" k3="${-gain}" result="${result}Slope" />`
      + `<feFlood flood-color="${paint}" /><feComposite operator="in" in2="${result}Slope" result="${result}" />`;
  }
  svg += `<feMerge result="relief"><feMergeNode in="reliefDark" /><feMergeNode in="reliefLight" /></feMerge>`;
  if (unevenness > 0) {
    // Opacity between 1 - unevenness and 1, in large soft regions.
    svg += buildNoise("unevenNoise", UNEVEN_SIZE, 2, seed + 1)
      + `<feColorMatrix in="unevenNoise" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 ${Number((unevenness * 3).toFixed(3))} 0 0 0 ${Number((1 - unevenness * 2).toFixed(3))}" result="uneven" />`
      + `<feComposite in="relief" in2="uneven" operator="in" result="relief" />`;
  }
  return svg;
}

// Numbers from 0 to 1 that depend only on the seed. Separate from Math.random and
// from Seed.rand, so that the paper never changes the strokes or the pile.
function createRandom(seed) {
  let state = Math.round(seed);
  return () => {
    state = (state * 48271) % 2147483647;
    return state / 2147483647;
  };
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
