// The ink looks, chosen with ?look=NAME. Each one is a set of values for InkHatching. The
// name "classic" stands for the earlier hatching (hatching.js), which has no ink values.
// The levels of the sides are those of hatchingRules.js; here every level has its own strokes.

import { clamp01, sanitizeSvgColor } from "./drawingUtils.js";

// Widths and spacings are in pixels. `cross` is the width of a crossing layer, 0 for none;
// `outline` marks the levels with an outline. Optional are `touch`, the length of strokes
// with gaps of the length `gap` between them, 0 for whole lines, and `pressure`, how much
// thinner the ends of the strokes are; without them, the values for all levels count.
const LINE_LEVELS = [
  { width: 0.7, spacing: 14, cross: 0, outline: true },
  { width: 1, spacing: 6, cross: 0, outline: true },
  { width: 1.7, spacing: 5, cross: 0, outline: false },
  { width: 2.7, spacing: 5, cross: 0, outline: false },
  { width: 2.9, spacing: 5, cross: 1.4, outline: false },
];
const LINE_VALUES = {
  inkWeight: 1,
  inkVariation: 0.15,
  inkPressure: 0.2,
  inkGradient: 0,
  inkFade: 0.1,
  inkDash: 0,
  inkGap: 3,
  inkStray: 1.2,
  inkBow: 0.004,
  inkOutline: 1.1,
  inkColor: "#121212eb",
  inkSwell: 0,
  inkTone: 0,
  inkOpen: 0,
  inkSecond: 0,
  inkSecondColor: "#34597ae6",
  inkRelease: 0,
  inkGroups: 0,
  levels: LINE_LEVELS,
  shadow: { width: 3, spacing: 3.2, cross: 0 },
};

const GRADIENT_VALUES = { ...LINE_VALUES, inkGradient: 0.45, inkFade: 0.25 };
// The changes that make up the looks below; each works on its own and with the others.
const HAND = { inkSwell: 0.7, inkTone: 0.45, inkVariation: 0.3, inkPressure: 0.35, inkWeight: 1.15, inkStray: 1.8 };
// Strokes that swell and fade leave more paper, so black shadows need thicker ones.
const HAND_SHADOW = { shadow: { width: 3.6, spacing: 3.2, cross: 0 } };
const OPEN = { inkOpen: 0.85, inkOutline: 1.5 };
const SECOND_INK = { inkSecond: 0.8, shadow: { width: 2.4, spacing: 3.2, cross: 0 } };
const BLUE = { ...SECOND_INK, inkSecondColor: "#34597ae6" };
const RUST = { ...SECOND_INK, inkSecondColor: "#8a4326e6" };
const HAND_OPEN_BLUE = { ...GRADIENT_VALUES, ...HAND, ...OPEN, ...BLUE };
// The pressure of the line and the design of the strokes, to combine with the look above.
const RELEASE = { inkRelease: 0.8, inkGradient: 0.1, inkPressure: 0.2 };
// Faint touches, long swelling strokes, and broad ones that nearly merge.
const TONE_STROKES = {
  // Broad strokes look washed out when they are pale.
  inkTone: 0.25,
  inkOpen: 0.5,
  levels: [
    { width: 1, spacing: 9, cross: 0, outline: true, touch: 12, gap: 14, pressure: 0.8 },
    { width: 1.3, spacing: 6, cross: 0, outline: true, touch: 28, gap: 8, pressure: 0.7 },
    { width: 2.1, spacing: 5.4, cross: 0, outline: false, touch: 0, gap: 3, pressure: 0.6 },
    { width: 3.2, spacing: 5.8, cross: 0, outline: false, touch: 0, gap: 3, pressure: 0.3 },
    { width: 4.8, spacing: 6.8, cross: 0, outline: false, touch: 0, gap: 3, pressure: 0.2 },
  ],
  shadow: { width: 4, spacing: 5.2, cross: 0, touch: 0, gap: 3, pressure: 0.1 },
};
// Pale strokes would make a shadow lighter than a dark side, so they differ less there.
const SHADOW_TONE_SHARE = 0.5;
// How strongly `inkOpen` acts on every level, from the lightest one on.
const OPEN_BY_LEVEL = [1, 0.5, 0, 0, 0];

export const CLASSIC_LOOK = "classic";
// The look of the artwork when the URL names none.
export const STANDARD_LOOK = "hand-open-blue";

export const INK_LOOKS = {
  lines: { title: "Lines", values: LINE_VALUES },
  gradient: { title: "Lines with gradient", values: GRADIENT_VALUES },
  hand: { title: "Weight from the hand", values: { ...GRADIENT_VALUES, ...HAND, ...HAND_SHADOW } },
  open: { title: "Empty light sides", values: { ...GRADIENT_VALUES, ...OPEN } },
  blue: { title: "Second ink, blue", values: { ...GRADIENT_VALUES, ...BLUE } },
  rust: { title: "Second ink, rust", values: { ...GRADIENT_VALUES, ...RUST } },
  "hand-open": { title: "Hand and empty sides", values: { ...GRADIENT_VALUES, ...HAND, ...HAND_SHADOW, ...OPEN } },
  "hand-open-blue": { title: "Hand, empty sides and blue", values: HAND_OPEN_BLUE },
  release: { title: "Pressure follows the light", values: { ...HAND_OPEN_BLUE, ...RELEASE } },
  touch: { title: "A stroke for every tone", values: { ...HAND_OPEN_BLUE, ...TONE_STROKES } },
  groups: { title: "Pressure in groups", values: { ...HAND_OPEN_BLUE, inkGroups: 0.6 } },
  "release-touch": { title: "Light, tones and light groups", values: { ...HAND_OPEN_BLUE, ...TONE_STROKES, ...RELEASE, inkGroups: 0.25 } },
  dashes: {
    title: "Dashes",
    values: {
      ...LINE_VALUES,
      inkPressure: 0.25,
      inkGradient: 0.35,
      inkFade: 0.2,
      inkDash: 14,
      inkGap: 2.5,
      inkStray: 0.5,
      inkBow: 0.01,
      levels: [
        { width: 0.8, spacing: 10, cross: 0, outline: true },
        { width: 1.2, spacing: 5.5, cross: 0, outline: false },
        { width: 2, spacing: 5, cross: 0, outline: false },
        { width: 3, spacing: 5, cross: 0, outline: false },
        { width: 4, spacing: 5, cross: 0, outline: false },
      ],
      shadow: { width: 3.4, spacing: 3.6, cross: 0 },
    },
  },
};

// The numbers that can be tuned, for the stroke studio and as limits for the URL.
export const INK_CONTROLS = [
  { key: "inkWeight", label: "Weight of all strokes", min: 0.4, max: 1.8, step: 0.05, digits: 2 },
  { key: "inkVariation", label: "Difference between strokes", min: 0, max: 0.8, step: 0.05, digits: 2 },
  { key: "inkPressure", label: "Pen pressure (thinner ends)", min: 0, max: 0.9, step: 0.05, digits: 2 },
  { key: "inkSwell", label: "Swelling along the stroke", min: 0, max: 1, step: 0.05, digits: 2 },
  { key: "inkRelease", label: "Pressure follows the light", min: 0, max: 1, step: 0.05, digits: 2 },
  { key: "inkGroups", label: "Pressure in groups of strokes", min: 0, max: 1, step: 0.05, digits: 2 },
  { key: "inkTone", label: "Difference in ink", min: 0, max: 1, step: 0.05, digits: 2 },
  { key: "inkOpen", label: "Empty space on light sides", min: 0, max: 1, step: 0.05, digits: 2 },
  { key: "inkSecond", label: "Second ink in the shadows", min: 0, max: 0.95, step: 0.05, digits: 2 },
  { key: "inkGradient", label: "Gradient within a side", min: 0, max: 0.9, step: 0.05, digits: 2 },
  { key: "inkFade", label: "Shadows fade with distance", min: 0, max: 0.8, step: 0.05, digits: 2 },
  { key: "inkDash", label: "Length of the dashes (px), 0 for whole lines", min: 0, max: 60, step: 1, digits: 0 },
  { key: "inkGap", label: "Gap between dashes (px)", min: 1, max: 12, step: 0.5, digits: 1 },
  { key: "inkStray", label: "Stray of the ends (px)", min: 0, max: 5, step: 0.1, digits: 1 },
  { key: "inkBow", label: "Bow", min: 0, max: 0.04, step: 0.001, digits: 3 },
  { key: "inkOutline", label: "Width of the outlines (px)", min: 0, max: 3, step: 0.1, digits: 1 },
];
export const INK_WIDTH_LIMITS = { min: 0.2, max: 12 };
export const INK_CROSS_LIMITS = { min: 0, max: 12 };
export const INK_SPACING_LIMITS = { min: 2, max: 40 };
export const INK_TOUCH_LIMITS = { min: 0, max: 200 };
export const INK_GAP_LIMITS = { min: 0, max: 60 };
export const INK_PRESSURE_LIMITS = { min: 0, max: 0.95 };

const isWithin = (value, { min, max }) => Number.isFinite(value) && value >= min && value <= max;

// A new copy of the values of a look, or null if there is no look of this name.
export function createInkValues(name) {
  return Object.hasOwn(INK_LOOKS, name) ? structuredClone(INK_LOOKS[name].values) : null;
}

// Strokes as text: width, spacing, width of the crossing layer, 1 or 0 for the outline, and,
// where they are set, touch, gap and pressure. A place that is not set stays empty.
function encodeRow({ width, spacing, cross, outline, touch = "", gap = "", pressure = "" }) {
  return [width, spacing, cross, Number(Boolean(outline)), touch, gap, pressure].join("_").replace(/_+$/, "");
}

function decodeRow(text) {
  const [width, spacing, cross, outline] = text.split("_").map(Number);
  return isWithin(width, INK_WIDTH_LIMITS) && isWithin(spacing, INK_SPACING_LIMITS) && isWithin(cross, INK_CROSS_LIMITS)
    ? { width, spacing, cross, outline: outline === 1, ...decodeStrokeDesign(text) }
    : null;
}

function decodeStrokeDesign(text) {
  const parts = text.split("_").slice(4);
  const limits = [["touch", INK_TOUCH_LIMITS], ["gap", INK_GAP_LIMITS], ["pressure", INK_PRESSURE_LIMITS]];
  return Object.fromEntries(limits
    .map(([key, range], index) => [key, parts[index] ? Number(parts[index]) : Number.NaN, range])
    .filter(([, value, range]) => isWithin(value, range)));
}

// The look that the URL names, or the standard one.
export function readLookName(searchParams) {
  const name = searchParams.get("look");
  return name === CLASSIC_LOOK || Object.hasOwn(INK_LOOKS, name) ? name : STANDARD_LOOK;
}

// The ink values that the URL asks for, or null for the classic hatching. `look` names
// the look, the other parameters change single values of it. Invalid ones are ignored.
export function readInkParams(searchParams) {
  const values = createInkValues(readLookName(searchParams));
  if (!values) {
    return null;
  }
  for (const { key, min, max } of INK_CONTROLS) {
    // Number(null) is 0, so a missing parameter must not reach Number().
    const value = searchParams.get(key) ? Number(searchParams.get(key)) : Number.NaN;
    if (Number.isFinite(value)) {
      values[key] = Math.min(max, Math.max(min, value));
    }
  }
  values.inkColor = sanitizeSvgColor(searchParams.get("inkColor"), values.inkColor);
  values.inkSecondColor = sanitizeSvgColor(searchParams.get("inkSecondColor"), values.inkSecondColor);
  const levels = (searchParams.get("inkLevels") || "").split(",").map(decodeRow);
  if (levels.length === values.levels.length && levels.every(Boolean)) {
    values.levels = levels;
  }
  values.shadow = decodeRow(searchParams.get("inkShadow") || "") || values.shadow;
  return values;
}

// The counterpart of readInkParams without the name of the look, as a list of [name, value].
export function inkToParams(values) {
  return [
    ...INK_CONTROLS.map(({ key }) => [key, String(values[key])]),
    ["inkColor", values.inkColor],
    ["inkSecondColor", values.inkSecondColor],
    ["inkLevels", values.levels.map(encodeRow).join(",")],
    ["inkShadow", encodeRow(values.shadow)],
  ];
}

// Settings for InkHatching. `row` is one of the levels.
export function inkSideSettings(values, row) {
  const open = values.inkOpen * (OPEN_BY_LEVEL[values.levels.indexOf(row)] || 0);
  return { ...inkStrokeSettings(values, row), open, outline: row.outline ? values.inkOutline : 0, fade: 0 };
}

export function inkShadowSettings(values) {
  const second = values.inkSecond > 0 ? { color: values.inkSecondColor, coverage: values.inkSecond } : null;
  return { ...inkStrokeSettings(values, values.shadow), second, outline: 0, gradient: 0, toneVariation: values.inkTone * SHADOW_TONE_SHARE };
}

function inkStrokeSettings(values, { width, spacing, cross, touch = 0, gap = values.inkGap, pressure = values.inkPressure }) {
  return {
    width: width * values.inkWeight,
    spacing,
    cross: cross * values.inkWeight,
    variation: values.inkVariation,
    gradient: values.inkGradient,
    fade: clamp01(values.inkFade),
    dash: values.inkDash,
    touch,
    gap,
    color: values.inkColor,
    stray: values.inkStray,
    bow: values.inkBow,
    pressure,
    release: values.inkRelease,
    groups: values.inkGroups,
    swell: values.inkSwell,
    toneVariation: values.inkTone,
  };
}
