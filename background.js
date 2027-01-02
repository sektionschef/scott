// The paper that the drawing lies on: a plain sheet, and a texture of noise that
// covers the finished drawing, so that paper, cubes and strokes share one surface.
//
// The texture only darkens the sheet and adds specks of bare paper to the strokes. It
// never lays a light veil over the drawing, so the strokes stay dark.

import { createMulberry32, sanitizeHexColor } from "./drawingUtils.js";

// Standard paper look.
export const STANDARD_PAPER = {
  paperColor: "#f2f0e9",
  tintColor: "#35271b",
  grainAmount: 0,
  grainSize: 2.5,
  grainSeed: 1079,
  toothAmount: 0.14,
  cloudAmount: 0,
  cloudSize: 65,
  cloudSeed: 688,
  wornAmount: 1,
  wornSize: 520,
  wornSeed: 7,
  wornGrain: 1,
  fibreAmount: 0.3,
  fibreCount: 30000,
  fibreLength: 3.4,
  fibreSeed: 52,
  speckCount: 80,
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
  { key: "wornAmount", label: "Worn paper, strength (0 is off)", min: 0, max: 2, step: 0.05, digits: 2 },
  { key: "wornSize", label: "Worn paper, size of the clouds (px)", min: 60, max: 1000, step: 10, digits: 0 },
  { key: "wornSeed", label: "Worn paper, seed", min: 1, max: 9999, step: 1, digits: 0 },
  { key: "wornGrain", label: "Worn paper, fine grain", min: 0, max: 3, step: 0.05, digits: 2 },
  { key: "fibreAmount", label: "Worn paper, fibres", min: 0, max: 1, step: 0.05, digits: 2 },
  { key: "fibreCount", label: "Number of fibres", min: 0, max: 60000, step: 1000, digits: 0 },
  { key: "fibreLength", label: "Fibre length (px)", min: 1, max: 20, step: 0.2, digits: 1 },
  { key: "fibreSeed", label: "Seed of fibres and specks", min: 1, max: 9999, step: 1, digits: 0 },
  { key: "speckCount", label: "Number of specks", min: 0, max: 1000, step: 10, digits: 0 },
];

// The sheet that `fibreCount` and `speckCount` stand for. Other sizes get the same density.
const COUNTED_AREA = 1600 * 900;
const GRAIN_OCTAVES = 2;
const CLOUD_OCTAVES = 2;
// Worn paper, measured on a photo of old recycled paper.
const WORN = {
  // Clouds are wider than high, and blotches make their edges irregular.
  cloudRatio: 0.58,
  cloudContrast: 3,
  cloudOffset: -1.09,
  blotchSize: [60, 32],
  blotchContrast: 0.9,
  // Two sizes of grain, a little wider than high.
  fineSize: [3.24, 2.4],
  coarseSize: [8.45, 6.5],
  grainContrast: 1.3,
  grainOffset: -0.9,
  // Opacity of clouds, of even grain and of the grain that grows with the clouds.
  clouds: 0.11,
  evenGrain: 0.06,
  cloudGrain: 0.085,
};
// Most fibres are faint, few are strong: share of all fibres, opacity, line width.
const FIBRE_KINDS = [
  { share: 0.76, opacity: 0.28, width: 0.7 },
  { share: 0.22, opacity: 0.6, width: 0.7 },
  { share: 0.02, opacity: 1, width: 0.9 },
];
const FIBRE_FLATNESS = 0.45;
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
  // - texture: clouds, grain and worn paper without the sheet, on top of the drawing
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
      // The filter takes the fibres as its input. Without them, it needs an empty sheet.
      texture: this.options.wornAmount > 0
        ? `<g id="paperTexture" filter="url(#paperTextureFilter)" pointer-events="none">${this.buildFibres(width, height)}</g>`
        : `<rect id="paperTexture" ${area} filter="url(#paperTextureFilter)" pointer-events="none" />`,
    };
  }

  // Clouds at the bottom, then dark grain, then specks of bare paper, then worn paper.
  // Grain and bare specks use the two halves of the same noise. Noise is the
  // expensive part of the image, so a layer without strength is left out.
  buildMarks() {
    const { paperColor, tintColor, grainAmount, grainSize, grainSeed, toothAmount, cloudAmount, cloudSize, cloudSeed, wornAmount } = this.options;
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
    if (wornAmount > 0) {
      primitives += buildWornPaper(this.options);
      layers.push("worn");
    }
    if (layers.length < 2) {
      return primitives;
    }
    return `${primitives}<feMerge>${layers.map((name) => `<feMergeNode in="${name}" />`).join("")}</feMerge>`;
  }

  // Short curled hairs and small specks. They are drawn once for a quarter of the
  // sheet and mirrored into the others, which keeps the SVG small. The clouds of the
  // worn paper differ in every quarter and hide the repetition.
  buildFibres(width, height) {
    const { fibreAmount, fibreCount, fibreLength, fibreSeed, speckCount } = this.options;
    if (fibreAmount <= 0) {
      return "";
    }
    const random = createMulberry32(fibreSeed);
    const round = (value) => Math.round(value * 10) / 10;
    const start = () => `M${round(random() * width / 2)} ${round(random() * height / 2)}`;
    const shift = (length) => round((random() - 0.5) * length * 2);
    const hair = () => {
      // Many short hairs and few long ones, lying rather along the sheet than across.
      const length = fibreLength * (0.3 + 1.9 * random() * random());
      return `${start()}q${shift(length)} ${shift(length * FIBRE_FLATNESS)} ${shift(length * 2)} ${shift(length * 2 * FIBRE_FLATNESS)}`;
    };
    const density = (width * height) / COUNTED_AREA;
    const repeat = (count, build) => Array.from({ length: Math.round((count / 4) * density) }, build).join("");
    const hairs = FIBRE_KINDS
      .map(({ share, opacity, width: lineWidth }) => `<path d="${repeat(fibreCount * share, hair)}" stroke-opacity="${opacity}" stroke-width="${lineWidth}" />`)
      .join("");
    const specks = `<path d="${repeat(speckCount, () => `${start()}h.1`)}" stroke-width="2" />`;
    const mirrored = [[-1, 1], [1, -1], [-1, -1]]
      .map(([x, y]) => `<use href="#paperFibres" transform="translate(${x < 0 ? width : 0} ${y < 0 ? height : 0}) scale(${x} ${y})" />`)
      .join("");
    return `<g id="paperFibres" fill="none" stroke="#000000" stroke-linecap="round">${hairs}${specks}</g>${mirrored}`;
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

// `size` is one number, or [width, height] for marks that are wider than high.
function buildNoise(result, size, octaves, seed) {
  const frequency = [size].flat().map((length) => Number((1 / length).toFixed(5))).join(" ");
  return `<feTurbulence type="fractalNoise" baseFrequency="${frequency}" numOctaves="${octaves}" seed="${Math.round(seed)}" result="${result}" />`;
}

// Old, used paper: broad clouds with irregular edges, and fine grain and fibres that
// are strong where the clouds are dark and nearly vanish where they are light. This
// link between the sizes is what makes the sheet look like one material.
// All steps work on opacity only; the tint is applied at the end. It only darkens,
// because light marks would also lie on the strokes and make them grey.
function buildWornPaper({ tintColor, wornAmount, wornSize, wornSeed, wornGrain, fibreAmount }) {
  const toOpacity = (input, slope, offset, result) =>
    `<feColorMatrix in="${input}" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 ${slope} 0 0 0 ${offset}" result="${result}" />`;
  const combine = (first, second, [k1, k2, k3, k4], result) =>
    `<feComposite in="${first}" in2="${second}" operator="arithmetic" ${[k1, k2, k3, k4].map((k, i) => `k${i + 1}="${Number(k.toFixed(4))}"`).join(" ")} result="${result}" />`;
  return buildNoise("wornCloudNoise", [wornSize, wornSize * WORN.cloudRatio], 5, wornSeed)
    + toOpacity("wornCloudNoise", WORN.cloudContrast, WORN.cloudOffset, "smoothClouds")
    + buildNoise("blotchNoise", WORN.blotchSize, 3, wornSeed + 4)
    + toOpacity("blotchNoise", 1, 0, "blotches")
    + combine("smoothClouds", "blotches", [0, 1, WORN.blotchContrast, -WORN.blotchContrast / 2], "wornClouds")
    + buildNoise("fineNoise", WORN.fineSize, 2, wornSeed + 1)
    + toOpacity("fineNoise", 1, 0, "fine")
    + buildNoise("coarseNoise", WORN.coarseSize, 3, wornSeed + 2)
    + toOpacity("coarseNoise", 1, 0, "coarse")
    + combine("fine", "coarse", [0, WORN.grainContrast, WORN.grainContrast, WORN.grainOffset], "wornGrain")
    + combine("wornClouds", "wornGrain", [WORN.cloudGrain * wornGrain, WORN.clouds, WORN.evenGrain * wornGrain, 0], "sheet")
    + combine("SourceAlpha", "wornClouds", [fibreAmount, fibreAmount * 0.15, 0, 0], "fibres")
    + combine("sheet", "fibres", [0, wornAmount, wornAmount, 0], "wornOpacity")
    + `<feFlood flood-color="${tintColor}" /><feComposite operator="in" in2="wornOpacity" result="worn" />`;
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
