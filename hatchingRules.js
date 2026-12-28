// The hatching look: the standard values, and the rules that derive the settings
// of an area's hatching from its brightness.
//
// Mind the direction: the brightness that is computed here and that the profile
// refers to is 0 for the lightest side and 1 for the darkest.

import { clamp01, grayHexFromTone, sanitizeSvgColor } from "./drawingUtils.js";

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

function faceToneFromLight(face) {
  // Keep global tone mostly driven by shading; localized cast shadows are added as overlays.
  return clamp01(0.3 + face.brightness * 0.68 - face.shadowStrength * 0.1);
}

export function studioDefaultHatchMode(brightness) {
  if (brightness <= 0.1) return "none";
  return brightness > 0.5 ? "cross" : "single";
}

export function studioDefaultSpacingForBrightness(brightness) {
  if (brightness <= 0.1) return 2.0;
  if (brightness <= 0.2) return 2.0;
  if (brightness <= 0.3) return 1.8;
  if (brightness <= 0.4) return 1.6;
  if (brightness <= 0.5) return 1.4;
  if (brightness <= 0.6) return 1.2;
  if (brightness <= 0.7) return 1.0;
  if (brightness <= 0.8) return 0.8;
  if (brightness <= 0.91) return 0.9;
  return 0.5;
}

export function createDefaultBrightnessProfile() {
  const bins = [];
  for (let bin = 0; bin < 10; bin += 1) {
    const mid = (bin + 0.5) / 10;
    bins.push({
      bin,
      hatchMode: studioDefaultHatchMode(mid),
      hatchSpacing: studioDefaultSpacingForBrightness(mid),
      circleSpacing: studioDefaultSpacingForBrightness(mid),
      hatchColor: null,
    });
  }
  return {
    version: 1,
    bins,
  };
}

export function profileBinIndexFromBrightness(brightness) {
  const normalized = clamp01(Number(brightness) || 0);
  return Math.max(0, Math.min(9, Math.floor(Math.min(0.999999, normalized) * 10)));
}

function getBrightnessProfileBucket(profile, brightness) {
  if (!profile || !Array.isArray(profile.bins)) {
    return null;
  }
  const bin = profileBinIndexFromBrightness(brightness);
  for (const row of profile.bins) {
    if (Number(row?.bin) === bin) {
      return row;
    }
  }
  return null;
}

export function faceStudioBrightness(face) {
  // Use perceived face tone + cast shadow to avoid under-hatching bright-but-occluded faces.
  const toneDarkness = 1 - clamp01(faceToneFromLight(face));
  const shadowBoost = clamp01(face.shadowStrength || 0) * 0.32;
  return clamp01(toneDarkness + shadowBoost);
}

export function buildFaceBrightnessNormalization(faces) {
  const values = (faces || [])
    .map((face) => faceStudioBrightness(face))
    .filter((value) => Number.isFinite(value));
  if (values.length === 0) {
    return {
      min: 0,
      max: 1,
      range: 1,
      enabled: false,
    };
  }
  let min = values[0];
  let max = values[0];
  for (let index = 1; index < values.length; index += 1) {
    const value = values[index];
    if (value < min) min = value;
    if (value > max) max = value;
  }
  const range = max - min;
  return {
    min,
    max,
    range,
    enabled: range > 1e-5,
  };
}

export function normalizeFaceBrightness(value, normalization) {
  const clamped = clamp01(value);
  if (!normalization?.enabled) {
    return clamped;
  }
  return clamp01((clamped - normalization.min) / normalization.range);
}

// Hatching of the drop shadows, by the surface they fall on. Only used by the
// shadow style "hatch".
export const SHADOW_LOOKS = {
  floor: { brightness: 0.12, spacing: 0.85 },
  cube: { brightness: 0.08, spacing: 0.75 },
};

export function defaultShadowHatching(shadow) {
  const { spacing } = SHADOW_LOOKS[shadow.target.kind];
  return { hatchMode: "cross", hatchSpacing: spacing, circleSpacing: spacing, hatchColor: null };
}

const HATCH_MODES = ["none", "single", "cross"];

function firstSpacing(...candidates) {
  return Math.max(0.2, Math.min(2.0, candidates.map(Number).find(Number.isFinite)));
}

// Settings for Hatching, derived from the brightness of an area. `override` wins
// over the brightness profile, which wins over the defaults.
export function hatchingSettingsForArea(area, look, { normalization = null, override = null, profile = null } = {}) {
  const brightness = normalizeFaceBrightness(faceStudioBrightness(area), normalization);
  const bucket = getBrightnessProfileBucket(profile, brightness);
  const defaultSpacing = studioDefaultSpacingForBrightness(brightness);
  const mode = [override?.hatchMode, bucket?.hatchMode].find((candidate) => HATCH_MODES.includes(candidate))
    || studioDefaultHatchMode(brightness);
  return {
    mode,
    spacing: firstSpacing(override?.hatchSpacing, bucket?.hatchSpacing, defaultSpacing),
    spacingFactor: 1.35 - brightness * 0.95,
    edgeInset: look.hatchEdgeInset !== null
      ? Math.max(0, look.hatchEdgeInset)
      : Math.max(2.0, look.hatchWidth * 1.3 + look.hatchJitter * 0.9),
    trimRatio: look.hatchTrimRatio,
    minVisible: look.hatchMinVisible,
    stroke: {
      color: sanitizeSvgColor(override?.hatchColor, "")
        || sanitizeSvgColor(bucket?.hatchColor, "")
        || grayHexFromTone(clamp01(0.04 + faceToneFromLight(area) * 0.03)),
      width: Math.max(0.8, look.hatchWidth),
      jitter: Math.max(0.25, look.hatchJitter),
      bend: Math.abs(look.hatchBend) < 0.01 ? (look.hatchBend < 0 ? -0.03 : 0.03) : look.hatchBend,
    },
    circles: brightness > 0.8
      ? {
        spacing: firstSpacing(override?.circleSpacing, bucket?.circleSpacing, defaultSpacing),
        spacingFactor: Math.max(0.6, 1.2 - (brightness - 0.8) * 2.5),
        radius: look.circleRadius,
        jitter: look.circleJitter,
      }
      : null,
  };
}
