// What the liquid ink does on the paper after the strokes are drawn: it shows the colours
// it is mixed from, and drips. The strokes themselves come from inkHatching.js and stay as
// they are.
//
// The colours are one SVG filter over the whole drawing. A filter for every stroke would be
// far too slow. Its lengths are units of the drawing, so the picture is the same at every size.

import { createMulberry32 } from "./drawingUtils.js";
import { createDripsOnEdge } from "./inkDrips.js";

// - colours: what the black separates into where it is thin, from one end of the noise to
//   the other; an empty list leaves it black
// - colourAmount: strength of these colours, 0 to 1
// - drips: number of drips for every 100 px of a dark lower edge
// - dripLength: length of a long drip in pixels
const NO_EFFECT = { colours: [], colourAmount: 0, drips: 0, dripLength: 0 };

// What a black ink can be mixed from. The black in the middle leaves most of the lines black.
const SEPARATED_BLACK = ["#1565a8", "#1d3a7a", "#08080c", "#08080c", "#6e3413", "#b4561a"];
const MANY_COLOURS = ["#0a7d84", "#1c3f96", "#571a72", "#a81f4f", "#b8660f"];
const WARM_BLACK = ["#08080a", "#1c0e08", "#4a2a14", "#7a4a22"];
const COOL_BLACK = ["#08080a", "#0c1430", "#1f2f6b", "#4a3f8f"];
const SUBTLE_AMOUNT = 0.5;

export const NO_INK_EFFECT = "none";
// The effect of the artwork when the URL names none.
export const STANDARD_INK_EFFECT = NO_INK_EFFECT;

export const INK_EFFECTS = {
  none: { title: "Plain ink", values: NO_EFFECT },
  drips: { title: "Tiny drips", values: { ...NO_EFFECT, drips: 1.6, dripLength: 15 } },
  "subtle-separated": { title: "Separated black, subtle", values: { ...NO_EFFECT, colours: SEPARATED_BLACK, colourAmount: SUBTLE_AMOUNT } },
  warm: { title: "Warm black", values: { ...NO_EFFECT, colours: WARM_BLACK, colourAmount: 0.8 } },
  cool: { title: "Cool black", values: { ...NO_EFFECT, colours: COOL_BLACK, colourAmount: 0.8 } },
  "subtle-colours": { title: "Many colours, subtle", values: { ...NO_EFFECT, colours: MANY_COLOURS, colourAmount: SUBTLE_AMOUNT } },
  separated: { title: "Separated black", values: { ...NO_EFFECT, colours: SEPARATED_BLACK, colourAmount: 1 } },
  colours: { title: "Many colours", values: { ...NO_EFFECT, colours: MANY_COLOURS, colourAmount: 1 } },
};

// Size of the patches of colour in pixels.
const COLOUR_SIZE = [170, 120];
// Spreads the noise, whose values rarely leave 0.25 to 0.75, over all colours.
const COLOUR_CONTRAST = 2.6;
// How far around a place the amount of ink counts, in pixels.
const POOL_RADIUS = 7;
// The ink as opacity, from its red: 0 for paper, 1 for black and nearly 1 for the blue ink.
const INK_FROM_RED = { slope: -1.15, offset: 1.09 };
const BLACK = "#121212";
const STANDARD_SEED = 21;

// The place of the effects for a token, so that they differ from token to token.
export function createInkSeed(hash) {
  return 1 + (parseInt(hash.slice(2, 10), 16) % 9999);
}

// The effect that the URL names, or the standard one.
export function readInkEffectName(searchParams) {
  const name = searchParams.get("inkEffect");
  return Object.hasOwn(INK_EFFECTS, name) ? name : STANDARD_INK_EFFECT;
}

export class InkEffect {
  // `seed` decides where the effects appear, a whole number.
  constructor(name = STANDARD_INK_EFFECT, seed = STANDARD_SEED) {
    this.seed = seed;
    this.values = INK_EFFECTS[name].values;
  }

  // Puts the effect on `content`, the sheet with all areas: { defs, content }.
  // `isDark` tells which areas hold enough ink to drip.
  apply(content, { width, height, areas, isDark }) {
    const primitives = this.buildFilter();
    const drips = this.buildDrips(areas.filter(isDark), height);
    if (!primitives) {
      return { defs: "", content: content + drips };
    }
    const region = `x="0" y="0" width="${width}" height="${height}"`;
    return {
      defs: `<filter id="inkEffectFilter" filterUnits="userSpaceOnUse" ${region} color-interpolation-filters="sRGB">${primitives}</filter>`,
      content: `<g id="inkEffect" filter="url(#inkEffectFilter)">${content}${drips}</g>`,
    };
  }

  // Colour shows where the ink is thin. Where much of it lies, it stays black, and so dark
  // sides and shadows keep their tones.
  buildFilter() {
    const { colours, colourAmount } = this.values;
    if (colours.length === 0 || colourAmount <= 0) {
      return "";
    }
    return toOpacity("SourceGraphic", [INK_FROM_RED.slope, 0, 0, 0, INK_FROM_RED.offset], "ink")
      + `<feGaussianBlur in="ink" stdDeviation="${POOL_RADIUS}" result="pool" />`
      + combine("ink", "pool", [-0.95 * colourAmount, colourAmount, 0, 0], "thinInk")
      + noise("colourNoise", COLOUR_SIZE, 3, this.seed)
      + colourMap("colourNoise", colours, "colours")
      + `<feComposite operator="in" in="colours" in2="thinInk" result="tint" />`
      + `<feBlend mode="screen" in="tint" in2="SourceGraphic" />`;
  }

  // Drips lie on top of everything, because ink runs over whatever is below it.
  buildDrips(areas, height) {
    const { drips, dripLength } = this.values;
    if (drips <= 0) {
      return "";
    }
    const random = createMulberry32(this.seed);
    return areas.map((area) => {
      const paths = area.polygon.flatMap((start, index) => {
        const end = area.polygon[(index + 1) % area.polygon.length];
        return createDripsOnEdge(start, end, area.polygon, { drips, dripLength, height, random });
      }).join("");
      // The transition finds the strokes of an area by this id.
      return paths ? `<g data-face-id="${area.id}" data-layer="drips"><path d="${paths}" fill="${BLACK}" /></g>` : "";
    }).join("");
  }
}

// SVG filter steps. `result` names the output, so that later steps can use it.
function noise(result, size, octaves, seed) {
  const frequency = [size].flat().map((length) => (1 / length).toFixed(5)).join(" ");
  return `<feTurbulence type="fractalNoise" baseFrequency="${frequency}" numOctaves="${octaves}" seed="${seed}" result="${result}" />`;
}

// A black picture whose opacity is this sum of red, green, blue, opacity and a constant.
function toOpacity(input, factors, result) {
  return `<feColorMatrix in="${input}" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 ${factors.join(" ")}" result="${result}" />`;
}

// k1 * first * second + k2 * first + k3 * second + k4
function combine(first, second, factors, result) {
  return `<feComposite in="${first}" in2="${second}" operator="arithmetic" ${factors.map((k, i) => `k${i + 1}="${Number(k.toFixed(4))}"`).join(" ")} result="${result}" />`;
}

// Replaces every value of the noise by a colour between the given ones.
function colourMap(input, colours, result) {
  const row = `${COLOUR_CONTRAST} 0 0 0 ${(0.5 - COLOUR_CONTRAST / 2).toFixed(3)}`;
  const tables = ["R", "G", "B"].map((channel, index) => {
    const values = colours.map((colour) => (parseInt(colour.slice(1 + index * 2, 3 + index * 2), 16) / 255).toFixed(3));
    return `<feFunc${channel} type="table" tableValues="${values.join(" ")}" />`;
  });
  return `<feColorMatrix in="${input}" type="matrix" values="${row} ${row} ${row} 0 0 0 0 1" result="${result}Noise" />`
    + `<feComponentTransfer in="${result}Noise" result="${result}">${tables.join("")}</feComponentTransfer>`;
}
