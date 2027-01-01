// Polygon union, intersection and difference with the vendored polygon-clipping
// library, and the conversion between its nested arrays and lists of { x, y }.

import { polygonArea } from "./polygon.js";

// polygon-clipping throws on corners that almost coincide, which touching cubes
// produce often. Snapping the corners to a grid resolves that; a coarser grid is
// tried only if a finer one fails.
const CLIP_GRID_SIZES = [1e-6, 1e-5, 1e-4, 1e-3, 1e-2];

// Smaller pieces are not drawn.
const MIN_AREA_PX = 4;

function isFiniteScreenPoint(point) {
  return Number.isFinite(point?.x) && Number.isFinite(point?.y);
}

export function getPolygonClipping() {
  return window.polygonClipping || null;
}

export function sanitizeScreenPolygon(screenPoints) {
  if (!Array.isArray(screenPoints)) {
    return null;
  }

  const sanitized = [];
  for (const point of screenPoints) {
    if (!isFiniteScreenPoint(point)) {
      continue;
    }

    const previous = sanitized[sanitized.length - 1];
    if (previous && Math.abs(previous.x - point.x) < 0.001 && Math.abs(previous.y - point.y) < 0.001) {
      continue;
    }

    sanitized.push({ x: point.x, y: point.y });
  }

  while (sanitized.length >= 2) {
    const first = sanitized[0];
    const last = sanitized[sanitized.length - 1];
    if (Math.abs(first.x - last.x) >= 0.001 || Math.abs(first.y - last.y) >= 0.001) {
      break;
    }
    sanitized.pop();
  }

  if (sanitized.length < 3 || polygonArea(sanitized) < 0.5) {
    return null;
  }

  return sanitized;
}

export function pcRingToScreenPoints(ring) {
  return ring.map((point) => ({ x: point[0], y: point[1] }));
}

export function multiPolygonToScreenPolygons(multiPolygon) {
  const polygons = [];
  if (!Array.isArray(multiPolygon)) {
    return polygons;
  }

  for (const polygon of multiPolygon) {
    if (!Array.isArray(polygon) || polygon.length === 0) {
      continue;
    }
    const outer = polygon[0];
    if (!Array.isArray(outer) || outer.length < 3) {
      continue;
    }
    const screenPoly = sanitizeScreenPolygon(pcRingToScreenPoints(outer));
    if (!screenPoly || polygonArea(screenPoly) < MIN_AREA_PX) {
      continue;
    }
    polygons.push(screenPoly);
  }

  return polygons;
}

// Drops slivers and returns plain areas: { polygon, holes }.
export function multiPolygonToAreas(multiPolygon) {
  return multiPolygon.flatMap(([outer, ...inner]) => {
    const polygon = sanitizeScreenPolygon(pcRingToScreenPoints(outer));
    return polygon && polygonArea(polygon) >= MIN_AREA_PX
      ? [{ polygon, holes: inner.map((ring) => sanitizeScreenPolygon(pcRingToScreenPoints(ring))).filter(Boolean) }]
      : [];
  });
}

export function clipPolygons(operation, ...multiPolygons) {
  let lastError = null;
  for (const grid of CLIP_GRID_SIZES) {
    const snapped = multiPolygons.map((multiPolygon) => multiPolygon.map((polygon) => polygon.map((ring) => (
      ring.map(([x, y]) => [Math.round(x / grid) * grid, Math.round(y / grid) * grid])
    ))));
    try {
      return getPolygonClipping()[operation](...snapped);
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(`Polygon ${operation} failed: ${lastError.message}`);
}

export function pointsToPcPolygon(points) {
  return [[points.map((point) => [point.x, point.y])]];
}
