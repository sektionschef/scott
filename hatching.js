// Pencil strokes and hatching of polygons, and the rules that derive the
// hatching of a side from its brightness.

import { clamp01, grayHexFromTone, sanitizeSvgColor } from "./drawingUtils.js";

function buildFilledPathSvg(start, end, options = {}) {
  // Options: {jitter, bend, width, color, strokeWidth, fill, opacity}
  // Organic ribbon stroke profile (originally from the 2D runtime).
  const jitter = options.jitter !== undefined ? options.jitter : getRandomFromInterval(0.3, 0.7);
  const bendMagnitude = options.bend !== undefined ? Math.abs(options.bend) : null;
  const bend = bendMagnitude === null
    ? getRandomFromInterval(-0.05, 0.05)
    : (bendMagnitude === 0 ? 0 : bendMagnitude * (Math.random() < 0.5 ? -1 : 1));
  const distanceWidth = options.width !== undefined ? options.width : 1.3;
  const color = options.color || "#333";
  const fill = options.fill || color;
  const opacity = options.opacity !== undefined ? options.opacity : 1;

  let s = {...start};
  let e = {...end};
  const angleRadians = angleBetweenPoints(s, e);
  const vectorMagnitude = vectorLength(vectorSub(s, e));
  s = jitterPoint(s, jitter);
  e = jitterPoint(e, jitter);

  // Swingspitz profile (dynamic width ribbon)
  const A = vectorAdd(s, vectorFromAngle(angleRadians - Math.PI * 0.70, distanceWidth));
  const B = vectorAdd(e, vectorFromAngle(angleRadians + Math.PI * 1.1, distanceWidth));
  const C = vectorAdd(e, vectorFromAngle(angleRadians - Math.PI * 1.1, distanceWidth));
  const D = vectorAdd(s, vectorFromAngle(angleRadians + Math.PI * 0.80, distanceWidth));

  const cAB = vectorAdd(A, vectorFromAngle(angleRadians - Math.PI * (bend + gaussianRandAdj(0, 0.00)), vectorMagnitude / 6));
  const cBA = vectorAdd(B, vectorFromAngle(angleRadians - Math.PI + Math.PI * (bend + gaussianRandAdj(0, 0.00)), vectorMagnitude / 6));
  const cCD = vectorAdd(C, vectorFromAngle(angleRadians - Math.PI + Math.PI * (bend + gaussianRandAdj(0, 0.0)), vectorMagnitude / 6));
  const cDC = vectorAdd(D, vectorFromAngle(angleRadians - Math.PI * (bend + gaussianRandAdj(0, 0.0)), vectorMagnitude / 6));
  const cBC = vectorAdd(B, vectorFromAngle(angleRadians - Math.PI * 0.04, 1));
  const cCB = vectorAdd(C, vectorFromAngle(angleRadians + Math.PI * 0.04, 1));
  const cDA = vectorAdd(D, vectorFromAngle(angleRadians - Math.PI * 0.82, 1));
  const cAD = vectorAdd(A, vectorFromAngle(angleRadians + Math.PI * 0.82, 1));

  // SVG path string for closed ribbon
  const d = `M${A.x.toFixed(2)} ${A.y.toFixed(2)}
    C${cAB.x.toFixed(2)} ${cAB.y.toFixed(2)},${cBA.x.toFixed(2)} ${cBA.y.toFixed(2)},${B.x.toFixed(2)} ${B.y.toFixed(2)}
    C${cBC.x.toFixed(2)} ${cBC.y.toFixed(2)},${cCB.x.toFixed(2)} ${cCB.y.toFixed(2)},${C.x.toFixed(2)} ${C.y.toFixed(2)}
    C${cCD.x.toFixed(2)} ${cCD.y.toFixed(2)},${cDC.x.toFixed(2)} ${cDC.y.toFixed(2)},${D.x.toFixed(2)} ${D.y.toFixed(2)}
    C${cDA.x.toFixed(2)} ${cDA.y.toFixed(2)},${cAD.x.toFixed(2)} ${cAD.y.toFixed(2)},${A.x.toFixed(2)} ${A.y.toFixed(2)} Z`;

  return `<path d=\"${d}\" fill=\"${fill}\" stroke=\"none\" opacity=\"${opacity}\" />`;
}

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

function hatchPolygonCentroid(points) {
  let x = 0;
  let y = 0;
  for (const point of points) {
    x += point.x;
    y += point.y;
  }
  return { x: x / points.length, y: y / points.length };
}

function hatchPolygonArea(points) {
  let area = 0;
  for (let index = 0; index < points.length; index += 1) {
    const a = points[index];
    const b = points[(index + 1) % points.length];
    area += a.x * b.y - b.x * a.y;
  }
  return Math.abs(area) * 0.5;
}

function hatchPrincipalDirections(points) {
  const center = hatchPolygonCentroid(points);
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const point of points) {
    const dx = point.x - center.x;
    const dy = point.y - center.y;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }
  const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  return {
    principal: { x: Math.cos(angle), y: Math.sin(angle) },
    perpendicular: { x: -Math.sin(angle), y: Math.cos(angle) },
  };
}

function hatchDot(a, b) {
  return a.x * b.x + a.y * b.y;
}

function hatchSub(a, b) {
  return { x: a.x - b.x, y: a.y - b.y };
}

function hatchAdd(a, b) {
  return { x: a.x + b.x, y: a.y + b.y };
}

function hatchScale(a, factor) {
  return { x: a.x * factor, y: a.y * factor };
}

function hatchLength(a) {
  return Math.sqrt(a.x * a.x + a.y * a.y);
}

function hatchNormalize(a) {
  const len = Math.max(1e-8, hatchLength(a));
  return { x: a.x / len, y: a.y / len };
}

function hatchUniquePoints(points, tolerance) {
  const unique = [];
  for (const point of points) {
    const exists = unique.some((candidate) => Math.abs(candidate.x - point.x) < tolerance && Math.abs(candidate.y - point.y) < tolerance);
    if (!exists) {
      unique.push(point);
    }
  }
  return unique;
}

function hatchIntersectSweepLineWithPolygon(points, sweepDir, lineOffset, hatchDir) {
  const intersections = [];
  for (let index = 0; index < points.length; index += 1) {
    const a = points[index];
    const b = points[(index + 1) % points.length];
    const edge = hatchSub(b, a);
    const denom = hatchDot(edge, sweepDir);
    if (Math.abs(denom) < 1e-8) {
      continue;
    }
    const t = (lineOffset - hatchDot(a, sweepDir)) / denom;
    if (t < -1e-6 || t > 1 + 1e-6) {
      continue;
    }
    intersections.push({
      x: a.x + edge.x * t,
      y: a.y + edge.y * t,
    });
  }

  const unique = hatchUniquePoints(intersections, 0.6);
  if (unique.length < 2) {
    return null;
  }

  unique.sort((p, q) => hatchDot(p, hatchDir) - hatchDot(q, hatchDir));
  return { start: unique[0], end: unique[unique.length - 1] };
}

// All stretches of a sweep line inside an area with holes or notches.
// `rings` is the outline followed by the holes.
function hatchSpansInsideRings(rings, sweepDir, lineOffset, hatchDir) {
  const crossings = [];
  for (const ring of rings) {
    ring.forEach((a, index) => {
      const b = ring[(index + 1) % ring.length];
      const offsetA = hatchDot(a, sweepDir);
      const offsetB = hatchDot(b, sweepDir);
      if ((offsetA > lineOffset) !== (offsetB > lineOffset)) {
        crossings.push(hatchAdd(a, hatchScale(hatchSub(b, a), (lineOffset - offsetA) / (offsetB - offsetA))));
      }
    });
  }
  crossings.sort((p, q) => hatchDot(p, hatchDir) - hatchDot(q, hatchDir));
  const spans = [];
  for (let index = 0; index + 1 < crossings.length; index += 2) {
    spans.push({ start: crossings[index], end: crossings[index + 1] });
  }
  return spans;
}

function hatchPointInRings(point, rings) {
  return rings.filter((ring) => hatchPointInPolygon(point, ring)).length % 2 === 1;
}

// Without `rings`, a stroke runs from the first to the last crossing of the
// outline and so bridges notches. With `rings`, strokes stay inside the area.
function buildPolygonHatchSegments(points, hatchDir, sweepDir, spacing, edgeInset, trimRatio, minVisibleLength, rings = null) {
  const sweepLine = (offset) => (rings
    ? hatchSpansInsideRings(rings, sweepDir, offset, hatchDir)
    : [hatchIntersectSweepLineWithPolygon(points, sweepDir, offset, hatchDir)].filter(Boolean));
  const minOffset = Math.min(...points.map((point) => hatchDot(point, sweepDir)));
  const maxOffset = Math.max(...points.map((point) => hatchDot(point, sweepDir)));
  const segments = [];

  for (let offset = minOffset; offset <= maxOffset; offset += spacing) {
    for (const segment of sweepLine(offset)) {
      const direction = hatchNormalize(hatchSub(segment.end, segment.start));
      const segmentLength = hatchLength(hatchSub(segment.end, segment.start));
      const trim = Math.min(edgeInset, Math.max(0, segmentLength * trimRatio));
      if (segmentLength <= trim * 2 + minVisibleLength) {
        continue;
      }
      segments.push({
        start: hatchAdd(segment.start, hatchScale(direction, trim)),
        end: hatchAdd(segment.end, hatchScale(direction, -trim)),
      });
    }
  }

  if (segments.length === 0) {
    const centerOffset = hatchDot(hatchPolygonCentroid(points), sweepDir);
    for (const centerSegment of sweepLine(centerOffset)) {
      const direction = hatchNormalize(hatchSub(centerSegment.end, centerSegment.start));
      const segmentLength = hatchLength(hatchSub(centerSegment.end, centerSegment.start));
      const trim = Math.min(edgeInset, Math.max(0, segmentLength * Math.max(0.12, trimRatio - 0.06)));
      if (segmentLength > trim * 2 + Math.max(1, minVisibleLength * 0.5)) {
        segments.push({
          start: hatchAdd(centerSegment.start, hatchScale(direction, trim)),
          end: hatchAdd(centerSegment.end, hatchScale(direction, -trim)),
        });
      }
    }
  }

  return segments;
}

function hatchPointInPolygon(point, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const xi = polygon[i].x;
    const yi = polygon[i].y;
    const xj = polygon[j].x;
    const yj = polygon[j].y;
    const intersects = ((yi > point.y) !== (yj > point.y))
      && (point.x < ((xj - xi) * (point.y - yi)) / ((yj - yi) || 1e-8) + xi);
    if (intersects) {
      inside = !inside;
    }
  }
  return inside;
}

function hatchPolygonBounds(points) {
  return {
    minX: Math.min(...points.map((p) => p.x)),
    maxX: Math.max(...points.map((p) => p.x)),
    minY: Math.min(...points.map((p) => p.y)),
    maxY: Math.max(...points.map((p) => p.y)),
  };
}

export function buildStudioFaceHatchStyle(face, polygon, g, brightnessNormalization = null, sideOverride = null, brightnessProfile = null) {
  const rawBrightness = faceStudioBrightness(face);
  const brightness = normalizeFaceBrightness(rawBrightness, brightnessNormalization);
  const bucketOverride = getBrightnessProfileBucket(brightnessProfile, brightness);
  const tone = faceToneFromLight(face);
  const bounds = hatchPolygonBounds(polygon);
  const shortSide = Math.max(1, Math.min(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY));
  const area = hatchPolygonArea(polygon);
  const spacingFactor = 1.35 - brightness * 0.95;
  const defaultSpacing = studioDefaultSpacingForBrightness(brightness);
  const overrideSpacing = Number(sideOverride?.hatchSpacing);
  const bucketSpacing = Number(bucketOverride?.hatchSpacing);
  const sideSpacing = Math.max(0.2, Math.min(2.0, Number.isFinite(overrideSpacing)
    ? overrideSpacing
    : (Number.isFinite(bucketSpacing) ? bucketSpacing : defaultSpacing)));
  const minSpacing = Math.max(0.9, Math.min(4, shortSide * 0.22));
  const spacing = Math.max(minSpacing, Math.sqrt(area) * 0.1 * sideSpacing * spacingFactor);
  const baseEdgeInset = g.hatchEdgeInset !== null
    ? Math.max(0, g.hatchEdgeInset)
    : Math.max(2.0, g.hatchWidth * 1.3 + g.hatchJitter * 0.9);
  const edgeInset = Math.min(baseEdgeInset, Math.max(0.45, shortSide * 0.16));
  const adaptiveTrimRatio = Math.min(
    g.hatchTrimRatio,
    shortSide < 20 ? 0.22 : 0.32,
  );
  const adaptiveMinVisible = Math.min(
    g.hatchMinVisible,
    Math.max(0.6, shortSide * 0.18),
  );
  const defaultMode = studioDefaultHatchMode(brightness);
  const bucketMode = (bucketOverride?.hatchMode === "none" || bucketOverride?.hatchMode === "single" || bucketOverride?.hatchMode === "cross")
    ? bucketOverride.hatchMode
    : null;
  const hatchMode = (sideOverride?.hatchMode === "none" || sideOverride?.hatchMode === "single" || sideOverride?.hatchMode === "cross")
    ? sideOverride.hatchMode
    : (bucketMode || defaultMode);
  const overrideCircleSpacing = Number(sideOverride?.circleSpacing);
  const bucketCircleSpacing = Number(bucketOverride?.circleSpacing);
  const circleSpacing = Math.max(0.2, Math.min(2.0, Number.isFinite(overrideCircleSpacing)
    ? overrideCircleSpacing
    : (Number.isFinite(bucketCircleSpacing) ? bucketCircleSpacing : defaultSpacing)));
  const directions = hatchPrincipalDirections(polygon);
  const effectiveHatchWidth = Math.max(0.8, g.hatchWidth);
  const effectiveHatchJitter = Math.max(0.25, g.hatchJitter);
  const effectiveHatchBend = Math.abs(g.hatchBend) < 0.01
    ? (g.hatchBend < 0 ? -0.03 : 0.03)
    : g.hatchBend;
  const bucketHatchColor = sanitizeSvgColor(bucketOverride?.hatchColor, "");
  const overrideHatchColor = sanitizeSvgColor(sideOverride?.hatchColor, "");
  const strokeColor = overrideHatchColor || bucketHatchColor || grayHexFromTone(clamp01(0.04 + tone * 0.03));

  return {
    brightness,
    stroke: strokeColor,
    strokeOpacity: 1,
    hatchMode,
    spacing,
    edgeInset,
    circleSpacing,
    circleRadius: g.circleRadius,
    circleJitter: g.circleJitter,
    hatchParams: {
      strokeWidth: effectiveHatchWidth,
      jitter: effectiveHatchJitter,
      bend: effectiveHatchBend,
      trimRatio: adaptiveTrimRatio,
      minVisible: adaptiveMinVisible,
    },
    directions,
  };
}

function buildStudioPolygonHatchStrokeSvg(polygon, style, hatchDir, sweepDir, spacingScale = 1) {
  const spacing = style.spacing * spacingScale;
  const segments = buildPolygonHatchSegments(
    polygon,
    hatchDir,
    sweepDir,
    spacing,
    style.edgeInset,
    style.hatchParams.trimRatio,
    style.hatchParams.minVisible,
    style.clipRings,
  );

  let svg = segments.map((segment) => (
    buildFilledPathSvg(segment.start, segment.end, {
      color: style.stroke,
      fill: style.stroke,
      opacity: style.strokeOpacity,
      jitter: style.hatchParams.jitter,
      bend: style.hatchParams.bend,
      width: style.hatchParams.strokeWidth,
    })
  )).join("\n");

  // Fallback for heavily clipped or tiny polygons where sweep intersections can underflow.
  // Its strokes can leave the polygon, so areas with exact outlines go without.
  if (segments.length < 2 && !style.clipRings) {
    const bounds = hatchPolygonBounds(polygon);
    const area = hatchPolygonArea(polygon);
    const shortSide = Math.max(1, Math.min(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY));
    const step = Math.max(0.8, Math.min(spacing, shortSide * 0.22));
    const strokeLength = Math.max(step * 1.5, Math.min(shortSide * 0.9, Math.sqrt(area) * 0.55));
    const half = strokeLength * 0.5;
    const centerJitter = step * 0.28 * Math.max(0, Math.min(1.5, style.hatchParams.jitter));
    let extra = "";

    for (let y = bounds.minY + step * 0.5; y <= bounds.maxY - step * 0.5; y += step) {
      for (let x = bounds.minX + step * 0.5; x <= bounds.maxX - step * 0.5; x += step) {
        const cx = x + getRandomFromInterval(-centerJitter, centerJitter);
        const cy = y + getRandomFromInterval(-centerJitter, centerJitter);
        if (!hatchPointInPolygon({ x: cx, y: cy }, polygon)) {
          continue;
        }
        const start = { x: cx - hatchDir.x * half, y: cy - hatchDir.y * half };
        const end = { x: cx + hatchDir.x * half, y: cy + hatchDir.y * half };
        extra += buildFilledPathSvg(start, end, {
          color: style.stroke,
          fill: style.stroke,
          opacity: style.strokeOpacity,
          jitter: style.hatchParams.jitter,
          bend: style.hatchParams.bend,
          width: style.hatchParams.strokeWidth,
        });
      }
    }

    if (extra) {
      svg = `${svg}\n${extra}`;
    }
  }

  return svg;
}

function buildStudioPolygonCircleSvg(polygon, style) {
  const bounds = hatchPolygonBounds(polygon);
  const area = hatchPolygonArea(polygon);
  const base = Math.max(4, Math.sqrt(area) * 0.09);
  const spacingScale = Math.max(0.2, style.circleSpacing);
  const radiusScale = Math.max(0.1, style.circleRadius);
  const adjustedRadius = Math.max(0.5, base * 0.55 * radiusScale);
  const densityFactor = Math.max(0.6, 1.2 - (style.brightness - 0.8) * 2.5);
  const rowStep = Math.max(adjustedRadius * 1.9, base * 1.6 * densityFactor * spacingScale);
  const colStep = Math.max(adjustedRadius * 2.15, base * 2.0 * densityFactor * spacingScale);
  const jitterAmount = adjustedRadius * Math.max(0, Math.min(0.9, style.circleJitter));

  let rowIndex = 0;
  let svg = "";
  for (let centerY = bounds.minY + adjustedRadius; centerY <= bounds.maxY - adjustedRadius; centerY += rowStep) {
    const rowOffset = (rowIndex % 2 === 0) ? 0 : colStep * 0.5;
    for (let centerX = bounds.minX + adjustedRadius + rowOffset; centerX <= bounds.maxX - adjustedRadius; centerX += colStep) {
      const jitteredX = centerX + getRandomFromInterval(-jitterAmount, jitterAmount);
      const jitteredY = centerY + getRandomFromInterval(-jitterAmount, jitterAmount);
      if (!hatchPointInRings({ x: jitteredX, y: jitteredY }, style.clipRings || [polygon])) {
        continue;
      }
      svg += `<circle cx="${jitteredX.toFixed(2)}" cy="${jitteredY.toFixed(2)}" r="${adjustedRadius.toFixed(2)}" fill="none" stroke="${style.stroke}" stroke-width="1" stroke-opacity="${style.strokeOpacity}" />`;
    }
    rowIndex += 1;
  }

  return svg;
}

export function buildStudioHatchSvgForFacePolygon(polygon, style) {
  const pieces = [];
  const sweepDir = hatchNormalize(style.directions.principal);
  const hatchDir = hatchNormalize(style.directions.perpendicular);
  if (style.hatchMode !== "none") {
    pieces.push(buildStudioPolygonHatchStrokeSvg(polygon, style, hatchDir, sweepDir));
  }
  if (style.hatchMode === "cross") {
    pieces.push(buildStudioPolygonHatchStrokeSvg(polygon, style, sweepDir, hatchDir, 1.03));
  }
  if (style.brightness > 0.8) {
    pieces.push(buildStudioPolygonCircleSvg(polygon, style));
  }
  return pieces.join("\n");
}
