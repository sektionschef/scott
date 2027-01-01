// The hatching look: the standard values, the scale of tones for the cube sides,
// and the rules that pick a tone for every side.

import { sanitizeIntegerSeed, sanitizeSvgColor } from "./drawingUtils.js";
import { polygonArea } from "./polygon.js";

// Standard values of the classic hatching (?look=classic). Of these, the ink looks in
// inkRules.js, one of which is the standard look, use only `hatchSeed`.
export const STANDARD_HATCHING = {
  hatchWidth: 1.6,
  hatchJitter: 1.1,
  // The side of the bend is random, so only its size counts.
  hatchBend: 0.02,
  hatchSeed: 1,
  hatchEdgeInset: null,
  hatchTrimRatio: 0.16,
  hatchMinVisible: 3.5,
  circleRadius: 0.5,
  circleJitter: 0.5,
};

// The numbers of STANDARD_HATCHING that can be tuned, for the controls of the studio
// and the stroke studio and as limits for URL parameters. Values outside these limits
// would have no effect or none that can be used. `group` is "stroke", "lines" or
// "circles"; an `auto` control can also be null, then it follows from width and jitter.
export const HATCHING_CONTROLS = [
  { key: "hatchWidth", group: "stroke", label: "Pen width", min: 0.8, max: 3, step: 0.05, digits: 2 },
  { key: "hatchJitter", group: "stroke", label: "Stray of the ends (px)", min: 0.25, max: 4, step: 0.05, digits: 2 },
  { key: "hatchBend", group: "stroke", label: "Bend", min: 0.01, max: 0.4, step: 0.01, digits: 2 },
  { key: "hatchTrimRatio", group: "lines", label: "Gap at the outline (share of the line)", min: 0, max: 0.32, step: 0.01, digits: 2 },
  { key: "hatchEdgeInset", group: "lines", label: "Largest gap (px)", min: 0, max: 20, step: 0.5, digits: 1, auto: true },
  { key: "hatchMinVisible", group: "lines", label: "Shortest line (px)", min: 0, max: 40, step: 0.5, digits: 1 },
  { key: "circleRadius", group: "circles", label: "Circle radius", min: 0.15, max: 3, step: 0.05, digits: 2 },
  { key: "circleJitter", group: "circles", label: "Circle stray", min: 0, max: 0.9, step: 0.05, digits: 2 },
];

// Not quite opaque, so that crossing strokes are darker where they meet.
export const INK_COLOR = "#121212a6";
// Closer lines would merge into a black area and make the file huge.
export const MIN_SPACING_PX = 1;
// Largest spacing that can be set, in pixels.
export const MAX_SPACING_PX = 30;
export const HATCH_MODES = ["none", "single", "cross"];
// Neighbouring levels should differ by at least this much darkness to be told apart.
export const MIN_TONE_STEP = 0.03;

// The scale of tones, from the lightest to the darkest side. `minBrightness` is
// where a level begins (see Area.brightness), spacings are in pixels at the
// hatch width 1 and grow with it, so that wider strokes give nearly the same tone; a circle spacing
// of 0 means no circles. The steps
// are chosen by the tone they give in the finished drawing, which
// debugBrightness.html measures: check there after every change.
export const TONE_LEVELS = [
  { name: "lightest", minBrightness: 0.92, hatchMode: "single", hatchSpacing: 25, circleSpacing: 0, edges: true },
  { name: "light", minBrightness: 0.75, hatchMode: "single", hatchSpacing: 7, circleSpacing: 0, edges: true },
  { name: "medium", minBrightness: 0.58, hatchMode: "single", hatchSpacing: 3, circleSpacing: 0, edges: false },
  { name: "dark", minBrightness: 0.4, hatchMode: "cross", hatchSpacing: 3, circleSpacing: 0, edges: false },
  { name: "darkest", minBrightness: 0, hatchMode: "cross", hatchSpacing: 3, circleSpacing: 3, edges: false },
];

// Fewer tones that are further apart: a light, a medium and a dark side. They are levels of
// the scale above with limits of their own, so that everything else can keep to that scale.
const THREE_TONES = [
  { level: 0, minBrightness: 0.75 },
  { level: 2, minBrightness: 0.45 },
  { level: 4, minBrightness: 0 },
];
const ALL_TONES = TONE_LEVELS.map(({ minBrightness }, level) => ({ level, minBrightness }));

// Picks a level for every side and returns a Map from side to index in
// TONE_LEVELS. The sides of one cube always get different levels, in the order of
// their brightness, because that contrast makes the cube look solid. With `toneCount` 3, only
// three levels are used. A distorted cube can show a narrow fourth side, which gets a level between them.
export function assignToneLevels(sides, toneCount = TONE_LEVELS.length) {
  const levelBySide = new Map();
  for (const cubeIndex of new Set(sides.map((side) => side.target.cubeIndex))) {
    const pieces = sides.filter((side) => side.target.cubeIndex === cubeIndex);
    const hasThreeTones = toneCount === THREE_TONES.length;
    const tones = hasThreeTones ? THREE_TONES : ALL_TONES;
    // Several pieces of the same side share one brightness.
    const byBrightness = [...new Map(pieces.map((piece) => [piece.target.faceName, piece.brightness]))]
      .sort(([, a], [, b]) => b - a);
    const extra = hasThreeTones && byBrightness.length > tones.length ? takeSmallest(byBrightness, pieces) : null;
    const levels = byBrightness.map(([, brightness]) => tones.findIndex(({ minBrightness }) => brightness >= minBrightness));
    for (let i = 1; i < levels.length; i += 1) {
      levels[i] = Math.max(levels[i], levels[i - 1] + 1);
    }
    // Move back up what ran past the darkest level; there are never more sides than tones.
    for (let i = levels.length - 1; i >= 0; i -= 1) {
      levels[i] = Math.min(levels[i], tones.length - levels.length + i);
    }
    const levelByFace = new Map(byBrightness.map(([faceName], i) => [faceName, tones[levels[i]].level]));
    if (extra) {
      levelByFace.set(extra.faceName, extra.rank < 2 ? 1 : 3);
    }
    pieces.forEach((piece) => levelBySide.set(piece, levelByFace.get(piece.target.faceName)));
  }
  return levelBySide;
}

// Removes the side with the smallest visible area from the list and returns its name and rank.
function takeSmallest(byBrightness, pieces) {
  const areas = byBrightness.map(([faceName]) => pieces
    .filter((piece) => piece.target.faceName === faceName)
    .reduce((sum, { polygon }) => sum + polygonArea(polygon), 0));
  const rank = areas.indexOf(Math.min(...areas));
  const [[faceName]] = byBrightness.splice(rank, 1);
  return { faceName, rank };
}

// What the studio can tune: mode, spacings and colour of every level.
export function createDefaultBrightnessProfile() {
  return {
    version: 2,
    bins: TONE_LEVELS.map(({ hatchMode, hatchSpacing, circleSpacing }, bin) => (
      { bin, hatchMode, hatchSpacing, circleSpacing, hatchColor: null }
    )),
  };
}

// Reads the hatching from URL parameters named like the entries of STANDARD_HATCHING.
// Missing and invalid ones keep the standard, the others are moved into their limits.
export function readHatchingParams(searchParams) {
  const hatching = { ...STANDARD_HATCHING };
  for (const { key, min, max } of HATCHING_CONTROLS) {
    // Number(null) is 0, so a missing parameter must not reach Number().
    const raw = searchParams.get(key);
    const value = raw ? Number(raw) : Number.NaN;
    if (Number.isFinite(value)) {
      hatching[key] = Math.min(max, Math.max(min, key === "hatchBend" ? Math.abs(value) : value));
    }
  }
  hatching.hatchSeed = sanitizeIntegerSeed(searchParams.get("hatchSeed") || Number.NaN, STANDARD_HATCHING.hatchSeed);
  return hatching;
}

// The counterpart of readHatchingParams, as a list of [name, value].
export function hatchingToParams(hatching) {
  return Object.entries(hatching)
    .filter(([key, value]) => key in STANDARD_HATCHING && value !== null)
    .map(([key, value]) => [key, String(value)]);
}

// The tone levels as the URL parameter `levels`: mode, line spacing, circle spacing
// and, if it differs from the standard, the ink of every level, such as
// "single_25_0,single_7_0,single_3_0,cross_3_0,cross_3_3_#203040".
export function encodeLevels({ bins }) {
  return bins
    .map(({ hatchMode, hatchSpacing, circleSpacing, hatchColor }) => (
      [hatchMode, hatchSpacing, circleSpacing, hatchColor].filter((part) => part !== null).join("_")
    ))
    .join(",");
}

// Returns null if the parameter is missing or damaged.
export function decodeLevels(searchParams) {
  const rows = (searchParams.get("levels") || "").split(",").map((row) => row.split("_"));
  const profile = createDefaultBrightnessProfile();
  const isValid = rows.length === profile.bins.length && rows.every(([mode, spacing, circleSpacing]) => (
    HATCH_MODES.includes(mode) && Number(spacing) > 0 && Number(circleSpacing) >= 0
  ));
  if (!isValid) {
    return null;
  }
  profile.bins.forEach((bin, index) => {
    const [hatchMode, spacing, circleSpacing, color] = rows[index];
    bin.hatchMode = hatchMode;
    bin.hatchSpacing = Math.min(MAX_SPACING_PX, Math.max(MIN_SPACING_PX, Number(spacing)));
    bin.circleSpacing = Math.min(MAX_SPACING_PX, Number(circleSpacing));
    bin.hatchColor = sanitizeSvgColor(color, null);
  });
  return profile;
}

// Hatching of the drop shadows, by the surface they fall on. Only used by the
// shadow style "hatch".
const SHADOW_SPACINGS = { floor: 4.5, cube: 4 };

export function defaultShadowHatching(shadow) {
  return { hatchMode: "cross", hatchSpacing: SHADOW_SPACINGS[shadow.target.kind], circleSpacing: 0, hatchColor: null };
}

// Settings for Hatching. `row` holds what differs between areas: hatchMode,
// hatchSpacing, circleSpacing, hatchColor and edges.
export function hatchingSettings(row, look) {
  const strokeWidth = Math.max(0.8, look.hatchWidth);
  const spacingInPixels = (spacing) => Math.max(MIN_SPACING_PX, spacing) * strokeWidth;
  return {
    mode: row.hatchMode,
    spacing: spacingInPixels(row.hatchSpacing),
    edges: Boolean(row.edges),
    edgeInset: look.hatchEdgeInset !== null
      ? Math.max(0, look.hatchEdgeInset)
      : Math.max(2.0, look.hatchWidth * 1.3 + look.hatchJitter * 0.9),
    trimRatio: look.hatchTrimRatio,
    minVisible: look.hatchMinVisible,
    stroke: {
      color: sanitizeSvgColor(row.hatchColor, INK_COLOR),
      width: strokeWidth,
      jitter: Math.max(0.25, look.hatchJitter),
      bend: Math.abs(look.hatchBend) < 0.01 ? (look.hatchBend < 0 ? -0.03 : 0.03) : look.hatchBend,
    },
    circles: row.circleSpacing > 0
      ? { spacing: spacingInPixels(row.circleSpacing), radius: look.circleRadius, jitter: look.circleJitter }
      : null,
  };
}
