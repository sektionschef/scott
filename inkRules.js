// The ink looks, chosen with ?look=NAME. Each one is a set of values for InkHatching. The
// name "classic" stands for the earlier hatching (hatching.js), which has no ink values. The levels of the sides are those of
// hatchingRules.js; here every level has its own strokes.

import { clamp01, sanitizeSvgColor } from "./drawingUtils.js";

// Widths and spacings are in pixels. `cross` is the width of a crossing layer, 0 for none;
// `outline` marks the levels with an outline.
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
  levels: LINE_LEVELS,
  shadow: { width: 3, spacing: 3.2, cross: 0 },
};

export const CLASSIC_LOOK = "classic";
// The look of the artwork when the URL names none.
export const STANDARD_LOOK = "gradient";

export const INK_LOOKS = {
  lines: { title: "Lines", values: LINE_VALUES },
  gradient: { title: "Lines with gradient", values: { ...LINE_VALUES, inkGradient: 0.45, inkFade: 0.25 } },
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

const isWithin = (value, { min, max }) => Number.isFinite(value) && value >= min && value <= max;

// A new copy of the values of a look, or null if there is no look of this name.
export function createInkValues(name) {
  return Object.hasOwn(INK_LOOKS, name) ? structuredClone(INK_LOOKS[name].values) : null;
}

// Strokes as text: width, spacing, width of the crossing layer, and 1 or 0 for the outline.
function encodeRow({ width, spacing, cross, outline }) {
  return [width, spacing, cross, Number(Boolean(outline))].join("_");
}

function decodeRow(text) {
  const [width, spacing, cross, outline] = text.split("_").map(Number);
  return isWithin(width, INK_WIDTH_LIMITS) && isWithin(spacing, INK_SPACING_LIMITS) && isWithin(cross, INK_CROSS_LIMITS)
    ? { width, spacing, cross, outline: outline === 1 }
    : null;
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
    ["inkLevels", values.levels.map(encodeRow).join(",")],
    ["inkShadow", encodeRow(values.shadow)],
  ];
}

// Settings for InkHatching. `row` is one of the levels.
export function inkSideSettings(values, row) {
  return { ...inkStrokeSettings(values, row), outline: row.outline ? values.inkOutline : 0, fade: 0 };
}

export function inkShadowSettings(values) {
  return { ...inkStrokeSettings(values, values.shadow), outline: 0, gradient: 0 };
}

function inkStrokeSettings(values, { width, spacing, cross }) {
  return {
    width: width * values.inkWeight,
    spacing,
    cross: cross * values.inkWeight,
    variation: values.inkVariation,
    gradient: values.inkGradient,
    fade: clamp01(values.inkFade),
    dash: values.inkDash,
    gap: values.inkGap,
    color: values.inkColor,
    stray: values.inkStray,
    bow: values.inkBow,
    pressure: values.inkPressure,
  };
}
