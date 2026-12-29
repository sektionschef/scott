// The hatching look: the standard values, the scale of tones for the cube sides,
// and the rules that pick a tone for every side.

import { sanitizeSvgColor } from "./drawingUtils.js";

// Standard hatching look, used by the collector view and the studio.
export const STANDARD_HATCHING = {
  hatchWidth: 1.0,
  hatchJitter: 1.85,
  hatchBend: -0.02,
  hatchSeed: 1,
  hatchEdgeInset: null,
  hatchTrimRatio: 0.06,
  hatchMinVisible: 0,
  circleRadius: 0.25,
  circleJitter: 1.0,
};

const INK_COLOR = "#0f0f0f";
// Closer lines would merge into a black area and make the file huge.
export const MIN_SPACING_PX = 1;

// The scale of tones, from the lightest to the darkest side. `minBrightness` is
// where a level begins (see Area.brightness), spacings are in pixels at the
// hatch width 1 and grow with it, so that wider strokes give nearly the same tone; a circle spacing
// of 0 means no circles. The steps
// are chosen by the tone they give in the finished drawing, which
// debugBrightness.html measures: check there after every change.
export const TONE_LEVELS = [
  { name: "lightest", minBrightness: 0.92, hatchMode: "single", hatchSpacing: 24, circleSpacing: 0, edges: true },
  { name: "light", minBrightness: 0.75, hatchMode: "single", hatchSpacing: 6.5, circleSpacing: 0, edges: true },
  { name: "medium", minBrightness: 0.58, hatchMode: "cross", hatchSpacing: 6, circleSpacing: 0, edges: false },
  { name: "dark", minBrightness: 0.4, hatchMode: "cross", hatchSpacing: 3.8, circleSpacing: 0, edges: false },
  { name: "darkest", minBrightness: 0, hatchMode: "cross", hatchSpacing: 2.6, circleSpacing: 5, edges: false },
];

function levelFromBrightness(brightness) {
  return TONE_LEVELS.findIndex(({ minBrightness }) => brightness >= minBrightness);
}

// Picks a level for every side and returns a Map from side to index in
// TONE_LEVELS. The sides of one cube always get different levels, in the order of
// their brightness, because that contrast makes the cube look solid.
export function assignToneLevels(sides) {
  const levelBySide = new Map();
  for (const cubeIndex of new Set(sides.map((side) => side.target.cubeIndex))) {
    const pieces = sides.filter((side) => side.target.cubeIndex === cubeIndex);
    // Several pieces of the same side share one brightness.
    const byBrightness = [...new Map(pieces.map((piece) => [piece.target.faceName, piece.brightness]))]
      .sort(([, a], [, b]) => b - a);
    const levels = byBrightness.map(([, brightness]) => levelFromBrightness(brightness));
    for (let i = 1; i < levels.length; i += 1) {
      levels[i] = Math.max(levels[i], levels[i - 1] + 1);
    }
    // Move back up what ran past the darkest level; a camera sees at most three sides.
    for (let i = levels.length - 1; i >= 0; i -= 1) {
      levels[i] = Math.min(levels[i], TONE_LEVELS.length - levels.length + i);
    }
    const levelByFace = new Map(byBrightness.map(([faceName], i) => [faceName, levels[i]]));
    pieces.forEach((piece) => levelBySide.set(piece, levelByFace.get(piece.target.faceName)));
  }
  return levelBySide;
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
