// The ink looks, chosen with ?look=NAME. Each one is a set of values for InkHatching. The
// name "classic" stands for the earlier hatching (hatching.js), which has no ink values.
// The levels of the sides are those of hatchingRules.js; here every level has its own strokes.

import { clamp01, sanitizeSvgColor } from "./drawingUtils.js";

// Widths and spacings are in pixels. `cross` is the width of a crossing layer, 0 for none;
// `outline` marks the levels with an outline. `layers` is the number of crossing layers if
// `inkAngle` is set, 1 without it.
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
  inkCourse: "edge",
  inkSwell: 0,
  inkWobble: 0,
  inkRough: 0,
  inkTone: 0,
  inkOpen: 0,
  inkSecond: 0,
  inkAngle: 0,
  inkFocus: 0,
  inkSkew: 0,
  inkShadowStep: 0,
  inkTones: 5,
  inkSecondColor: "#34597ae6",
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
// Tones from several thin layers at narrow angles, like in an etching. The lightest sides
// stay nearly empty.
const LAYERS = {
  inkAngle: 28,
  levels: [
    LINE_LEVELS[0],
    { width: 0.8, spacing: 6, cross: 0.6, outline: true, layers: 1 },
    { width: 1.2, spacing: 5, cross: 0.9, outline: false, layers: 1 },
    { width: 2, spacing: 5, cross: 1.3, outline: false, layers: 1 },
    { width: 2.3, spacing: 5, cross: 1.6, outline: false, layers: 2 },
  ],
  shadow: { width: 2.1, spacing: 3.6, cross: 1.3, layers: 1 },
};
const LAYERS_DISTORTED = { ...HAND_OPEN_BLUE, ...LAYERS, inkSkew: 0.2 };
// The changes that make the sides easier to tell apart.
const DEEP_SHADOWS = {
  inkShadowStep: 0.4,
  inkSecond: 0.95,
  inkSecondColor: "#234d7af2",
  shadow: { width: 3, spacing: 3.6, cross: 2.2, layers: 1 },
};
// Only the levels 1, 3 and 5 are in use with three tones; the others serve cubes that show four sides.
const THREE_TONES = {
  inkTones: 3,
  levels: [
    LINE_LEVELS[0],
    { width: 0.8, spacing: 6, cross: 0.6, outline: true, layers: 1 },
    { width: 1.1, spacing: 5, cross: 0.8, outline: false, layers: 1 },
    { width: 2, spacing: 5, cross: 1.3, outline: false, layers: 1 },
    { width: 3, spacing: 5, cross: 2.1, outline: false, layers: 2 },
  ],
};
const THREE_TONES_LOOK = { ...LAYERS_DISTORTED, ...DEEP_SHADOWS, ...THREE_TONES };
// The lines leave their way by about half a pixel, like those of a calm hand.
const WOBBLY_LOOK = { ...THREE_TONES_LOOK, inkWobble: 0.6 };
const FOCUS = { inkFocus: 0.8 };
// What `inkFocus` changes at its largest value, in the focus and far away from it: factors
// for the distance of the strokes, the tone, the outline and the unsteadiness of the hand,
// and the share of a side that stays empty at least.
const FOCUS_CHANGE = {
  near: { spacing: 0.65, tone: 1.12, outline: 1.3, hand: 0.6, open: 0 },
  far: { spacing: 1.7, tone: 0.78, outline: 0.7, hand: 1.6, open: 0.3 },
};
// Pale strokes would make a shadow lighter than a dark side, so they differ less there.
const SHADOW_TONE_SHARE = 0.5;
// How strongly `inkOpen` acts on every level, from the lightest one on.
const OPEN_BY_LEVEL = [1, 0.5, 0, 0, 0];

// The way of the strokes on a side:
// - edge: parallel to an edge of the perfect cube, whatever the distorted side looks like
// - edges: from one real edge to the opposite one, so that they spread and close with the shape
// - diagonal: parallel to the diagonal that leads to the corner nearest to the viewer
// - long: parallel to the longer diagonal of the side as it appears in the picture
// - fan: out of the corner nearest to the viewer
export const INK_COURSES = ["edge", "edges", "diagonal", "long", "fan"];

export const CLASSIC_LOOK = "classic";
// The look of the artwork when the URL names none.
export const STANDARD_LOOK = "diagonals";

export const INK_LOOKS = {
  lines: { title: "Lines", values: LINE_VALUES },
  gradient: { title: "Lines with gradient", values: GRADIENT_VALUES },
  hand: { title: "Weight from the hand", values: { ...GRADIENT_VALUES, ...HAND, ...HAND_SHADOW } },
  open: { title: "Empty light sides", values: { ...GRADIENT_VALUES, ...OPEN } },
  blue: { title: "Second ink, blue", values: { ...GRADIENT_VALUES, ...BLUE } },
  rust: { title: "Second ink, rust", values: { ...GRADIENT_VALUES, ...RUST } },
  "hand-open": { title: "Hand and empty sides", values: { ...GRADIENT_VALUES, ...HAND, ...HAND_SHADOW, ...OPEN } },
  "hand-open-blue": { title: "Hand, empty sides and blue", values: HAND_OPEN_BLUE },
  layers: { title: "Tones in layers", values: { ...HAND_OPEN_BLUE, ...LAYERS } },
  "layers-distorted": { title: "Tones in layers, distorted cubes", values: LAYERS_DISTORTED },
  "deep-shadows": { title: "Darker shadows", values: { ...LAYERS_DISTORTED, ...DEEP_SHADOWS } },
  "three-tones": { title: "Three tones and darker shadows", values: THREE_TONES_LOOK },
  wobbly: { title: "Three tones with slightly wobbly lines", values: WOBBLY_LOOK },
  diagonals: { title: "Wobbly lines along the longer diagonals", values: { ...WOBBLY_LOOK, inkCourse: "long" } },
  focus: { title: "Focal point", values: { ...HAND_OPEN_BLUE, ...FOCUS } },
  "layers-focus": { title: "Layers and focal point", values: { ...HAND_OPEN_BLUE, ...LAYERS, ...FOCUS } },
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
  { key: "inkWobble", label: "Wobble of the lines (px)", min: 0, max: 4, step: 0.1, digits: 1 },
  { key: "inkRough", label: "Uneven borders of the lines (px)", min: 0, max: 2, step: 0.05, digits: 2 },
  { key: "inkTone", label: "Difference in ink", min: 0, max: 1, step: 0.05, digits: 2 },
  { key: "inkOpen", label: "Empty space on light sides", min: 0, max: 1, step: 0.05, digits: 2 },
  { key: "inkSecond", label: "Second ink in the shadows", min: 0, max: 0.95, step: 0.05, digits: 2 },
  { key: "inkAngle", label: "Angle between layers (degrees), 0 for a right angle", min: 0, max: 60, step: 1, digits: 0 },
  { key: "inkFocus", label: "Focal point (fine there, loose further out)", min: 0, max: 1, step: 0.05, digits: 2 },
  { key: "inkSkew", label: "Distortion of the cubes (share of an edge)", min: 0, max: 0.3, step: 0.01, digits: 2 },
  { key: "inkTones", label: "Tones of the sides, 5 or 3", min: 3, max: 5, step: 2, digits: 0 },
  { key: "inkShadowStep", label: "Shadows follow the tone of the side", min: 0, max: 0.8, step: 0.05, digits: 2 },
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
export const INK_LAYER_LIMITS = { min: 1, max: 4 };

const isWithin = (value, { min, max }) => Number.isFinite(value) && value >= min && value <= max;

// A new copy of the values of a look, or null if there is no look of this name.
export function createInkValues(name) {
  return Object.hasOwn(INK_LOOKS, name) ? structuredClone(INK_LOOKS[name].values) : null;
}

// Strokes as text: width, spacing, width of the crossing layers, 1 or 0 for the outline,
// and the number of crossing layers.
function encodeRow({ width, spacing, cross, outline, layers = 1 }) {
  return [width, spacing, cross, Number(Boolean(outline)), layers].join("_");
}

function decodeRow(text) {
  // Links from before the layers have no fifth number.
  const [width, spacing, cross, outline, layers = 1] = text.split("_").map(Number);
  return isWithin(width, INK_WIDTH_LIMITS) && isWithin(spacing, INK_SPACING_LIMITS) && isWithin(cross, INK_CROSS_LIMITS)
    && Number.isInteger(layers) && isWithin(layers, INK_LAYER_LIMITS)
    ? { width, spacing, cross, outline: outline === 1, layers }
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
  values.inkCourse = INK_COURSES.find((name) => name === searchParams.get("inkCourse")) ?? values.inkCourse;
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
    ["inkCourse", values.inkCourse],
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

// `level` is the tone level of the side that the shadow falls on, null on the floor.
export function inkShadowSettings(values, level = null) {
  const second = values.inkSecond > 0 ? { color: values.inkSecondColor, coverage: values.inkSecond } : null;
  // From the lightest to the darkest level, shadows get heavier, so that sides in the shadow
  // still differ. On the floor they keep their weight.
  const middle = (values.levels.length - 1) / 2;
  const weight = level === null ? 1 : 1 + values.inkShadowStep * (level / middle - 1);
  const { width, cross } = values.shadow;
  const row = { ...values.shadow, width: width * weight, cross: cross * weight };
  return { ...inkStrokeSettings(values, row), second, outline: 0, gradient: 0, toneVariation: values.inkTone * SHADOW_TONE_SHARE };
}

// The settings of an area with the focal point. `looseness` is 0 in the focus and 1 far away.
export function focusSettings(settings, focus, looseness) {
  const change = (key) => {
    const { near, far } = FOCUS_CHANGE;
    return near[key] + (far[key] - near[key]) * looseness;
  };
  const factor = (key) => 1 + (change(key) - 1) * focus;
  // Strokes get thicker with their distance, so that this alone keeps the tone.
  const thickness = factor("spacing") * factor("tone");
  return {
    ...settings,
    spacing: settings.spacing * factor("spacing"),
    width: settings.width * thickness,
    cross: settings.cross * thickness,
    outline: settings.outline * factor("outline"),
    stray: settings.stray * factor("hand"),
    variation: Math.min(1, settings.variation * factor("hand")),
    // Shadows have no light end that could stay empty.
    open: settings.open === undefined ? undefined : Math.max(settings.open, change("open") * focus),
  };
}

function inkStrokeSettings(values, { width, spacing, cross, layers = 1 }) {
  return {
    width: width * values.inkWeight,
    spacing,
    cross: cross * values.inkWeight,
    layers,
    angle: values.inkAngle,
    course: values.inkCourse,
    variation: values.inkVariation,
    gradient: values.inkGradient,
    fade: clamp01(values.inkFade),
    dash: values.inkDash,
    gap: values.inkGap,
    color: values.inkColor,
    stray: values.inkStray,
    bow: values.inkBow,
    pressure: values.inkPressure,
    swell: values.inkSwell,
    wobble: values.inkWobble,
    rough: values.inkRough,
    toneVariation: values.inkTone,
  };
}
