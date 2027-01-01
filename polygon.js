// Plane geometry of polygons, given as lists of { x, y }: size, main direction,
// and the lines that sweep across them for hatching.

export function polygonCentroid(points) {
  let x = 0;
  let y = 0;
  for (const point of points) {
    x += point.x;
    y += point.y;
  }
  return { x: x / points.length, y: y / points.length };
}

export function polygonArea(points) {
  let area = 0;
  for (let index = 0; index < points.length; index += 1) {
    const a = points[index];
    const b = points[(index + 1) % points.length];
    area += a.x * b.y - b.x * a.y;
  }
  return Math.abs(area) * 0.5;
}

export function principalDirections(points) {
  const center = polygonCentroid(points);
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

function dot(a, b) {
  return a.x * b.x + a.y * b.y;
}

function sub(a, b) {
  return { x: a.x - b.x, y: a.y - b.y };
}

function add(a, b) {
  return { x: a.x + b.x, y: a.y + b.y };
}

function scale(a, factor) {
  return { x: a.x * factor, y: a.y * factor };
}

function length(a) {
  return Math.sqrt(a.x * a.x + a.y * a.y);
}

export function normalize(a) {
  const len = Math.max(1e-8, length(a));
  return { x: a.x / len, y: a.y / len };
}

function uniquePoints(points, tolerance) {
  const unique = [];
  for (const point of points) {
    const exists = unique.some((candidate) => Math.abs(candidate.x - point.x) < tolerance && Math.abs(candidate.y - point.y) < tolerance);
    if (!exists) {
      unique.push(point);
    }
  }
  return unique;
}

function sweepLineAcrossPolygon(points, sweepDir, lineOffset, hatchDir) {
  const intersections = [];
  for (let index = 0; index < points.length; index += 1) {
    const a = points[index];
    const b = points[(index + 1) % points.length];
    const edge = sub(b, a);
    const denom = dot(edge, sweepDir);
    if (Math.abs(denom) < 1e-8) {
      continue;
    }
    const t = (lineOffset - dot(a, sweepDir)) / denom;
    if (t < -1e-6 || t > 1 + 1e-6) {
      continue;
    }
    intersections.push({
      x: a.x + edge.x * t,
      y: a.y + edge.y * t,
    });
  }

  const unique = uniquePoints(intersections, 0.6);
  if (unique.length < 2) {
    return null;
  }

  unique.sort((p, q) => dot(p, hatchDir) - dot(q, hatchDir));
  return { start: unique[0], end: unique[unique.length - 1] };
}

// All stretches of a sweep line inside an area with holes or notches.
// `rings` is the outline followed by the holes.
export function sweepLineInsideRings(rings, sweepDir, lineOffset, hatchDir) {
  const crossings = [];
  for (const ring of rings) {
    ring.forEach((a, index) => {
      const b = ring[(index + 1) % ring.length];
      const offsetA = dot(a, sweepDir);
      const offsetB = dot(b, sweepDir);
      if ((offsetA > lineOffset) !== (offsetB > lineOffset)) {
        crossings.push(add(a, scale(sub(b, a), (lineOffset - offsetA) / (offsetB - offsetA))));
      }
    });
  }
  crossings.sort((p, q) => dot(p, hatchDir) - dot(q, hatchDir));
  const spans = [];
  for (let index = 0; index + 1 < crossings.length; index += 2) {
    spans.push({ start: crossings[index], end: crossings[index + 1] });
  }
  return spans;
}

export function pointInRings(point, rings) {
  return rings.filter((ring) => pointInPolygon(point, ring)).length % 2 === 1;
}

// Without `rings`, a stroke runs from the first to the last crossing of the
// outline and so bridges notches. With `rings`, strokes stay inside the area.
export function buildSweepSegments(points, hatchDir, sweepDir, spacing, edgeInset, trimRatio, minVisibleLength, rings = null) {
  const sweepLine = (offset) => (rings
    ? sweepLineInsideRings(rings, sweepDir, offset, hatchDir)
    : [sweepLineAcrossPolygon(points, sweepDir, offset, hatchDir)].filter(Boolean));
  const minOffset = Math.min(...points.map((point) => dot(point, sweepDir)));
  const maxOffset = Math.max(...points.map((point) => dot(point, sweepDir)));
  const segments = [];

  for (let offset = minOffset; offset <= maxOffset; offset += spacing) {
    for (const segment of sweepLine(offset)) {
      const direction = normalize(sub(segment.end, segment.start));
      const segmentLength = length(sub(segment.end, segment.start));
      const trim = Math.min(edgeInset, Math.max(0, segmentLength * trimRatio));
      if (segmentLength <= trim * 2 + minVisibleLength) {
        continue;
      }
      segments.push({
        start: add(segment.start, scale(direction, trim)),
        end: add(segment.end, scale(direction, -trim)),
      });
    }
  }

  if (segments.length === 0) {
    const centerOffset = dot(polygonCentroid(points), sweepDir);
    for (const centerSegment of sweepLine(centerOffset)) {
      const direction = normalize(sub(centerSegment.end, centerSegment.start));
      const segmentLength = length(sub(centerSegment.end, centerSegment.start));
      const trim = Math.min(edgeInset, Math.max(0, segmentLength * Math.max(0.12, trimRatio - 0.06)));
      if (segmentLength > trim * 2 + Math.max(1, minVisibleLength * 0.5)) {
        segments.push({
          start: add(centerSegment.start, scale(direction, trim)),
          end: add(centerSegment.end, scale(direction, -trim)),
        });
      }
    }
  }

  return segments;
}

export function pointInPolygon(point, polygon) {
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

export function polygonBounds(points) {
  return {
    minX: Math.min(...points.map((p) => p.x)),
    maxX: Math.max(...points.map((p) => p.x)),
    minY: Math.min(...points.map((p) => p.y)),
    maxY: Math.max(...points.map((p) => p.y)),
  };
}

// The shorter side of the bounding box, at least 1.
export function polygonShortSide(points) {
  const bounds = polygonBounds(points);
  return Math.max(1, Math.min(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY));
}

// A convex polygon that reaches `distance` further out on all sides, with blunt corners.
export function expandConvexPolygon(points, distance) {
  const signedArea = points.reduce((sum, { x, y }, index) => {
    const next = points[(index + 1) % points.length];
    return sum + x * next.y - next.x * y;
  }, 0);
  const side = signedArea > 0 ? distance : -distance;
  const outwards = points.map((point, index) => {
    const next = points[(index + 1) % points.length];
    const direction = normalize({ x: next.x - point.x, y: next.y - point.y });
    return { x: direction.y * side, y: -direction.x * side };
  });
  return points.flatMap((point, index) => {
    const before = outwards[(index + points.length - 1) % points.length];
    const after = outwards[index];
    const corner = normalize({ x: before.x + after.x, y: before.y + after.y });
    return [before, { x: corner.x * distance, y: corner.y * distance }, after]
      .map(({ x, y }) => ({ x: point.x + x, y: point.y + y }));
  });
}
