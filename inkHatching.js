// Hatching of the ink looks. The strokes run parallel to an edge of the surface they
// lie on, in its perspective, and the thickness of the strokes makes the tone.
// inkRules.js holds the looks and derives the settings of an area.

import { InkStroke } from "./inkStroke.js";
import { normalize, polygonArea, sweepLineInsideRings } from "./polygon.js";

// Neighbouring strokes keep at least this share of their distance as a gap of paper.
const MIN_GAP_SHARE = 0.06;
// Shorter strokes would be dots. For the same reason, a stroke is longer than thick.
const MIN_STROKE_PX = 2;
// Over this distance, a shadow fades from its start to its end.
const FADE_PX = 170;
// Dashes vary by this share of their length.
const DASH_VARIATION = 0.35;
// Length of a dash relative to `dash`: from thin strokes to strokes that nearly touch.
const DASH_SCALE = { thin: 0.6, thick: 1.8 };
// Strokes with differing ink are sorted into this many tones, each one a single path.
const INK_TONES = 3;
// Share of the ink that the palest strokes lose at the largest difference.
const PALEST_LOSS = 0.7;
// Where strokes stop at an open part of a side: how ragged the border is, as a share of the
// side, and the thickness of their ends.
const OPEN_RAGGEDNESS = 0.24;
const OPEN_END_SCALE = 0.3;
// The layers of a dark tone cover less and less of a side: the light share that the first
// one leaves out, and how much more every further one does.
const LAYER_OPEN = { first: 0.15, step: 0.3 };

// Settings:
// - width, spacing: thickness and distance of the strokes in pixels, in the middle of
//   the surface. Both shrink together with the distance from the camera, so the tone
//   stays the same.
// - cross: thickness of further layers that cross the first one, 0 for none
// - angle: angle between the layers in degrees, measured on the surface. At 0, there is one
//   further layer, at a right angle, and it covers the whole area.
// - course: one of INK_COURSES, the way of the strokes on a side. Shadows always keep to an edge.
// - layers: number of further layers if there is an angle
// - variation: how much thickness and place of single strokes differ, 0 to 1
// - gradient: how much the strokes get thicker towards the dark end of the surface, 0 to 1
// - fade: how much they get thinner from their start on, 0 to 1
// - dash, gap: length of the dashes and of the gaps between them in pixels; without
//   `dash`, a stroke runs across the whole area
// - outline: width of the outline, 0 for none
// - color, and stray, bow, pressure and swell for InkStroke
// - toneVariation: how much the ink of single strokes differs, 0 to 1
// - open: share of the surface that stays empty at its light end, 0 to 1
// - second: a layer of another ink under the strokes, { color, coverage }, or null
//
// `rings` is the outline of the area followed by its holes. No stroke leaves it.
export class InkHatching {
  constructor(rings, surface, settings) {
    this.rings = rings;
    this.surface = surface;
    this.settings = settings;
  }

  toSvg() {
    const course = createCourse(this.surface, this.settings.course);
    const { corners: [a, b, c, d], shade, margin } = course.surface;
    const { cross, outline } = this.settings;
    const { second, color, spacing, toneVariation } = this.settings;
    const angle = (this.settings.angle * Math.PI) / 180;
    const crossed = createLines([a, d, c, b], shade && { along: shade.across, across: shade.along }, margin);
    const turned = (turns) => course.linesAt(turns * angle);
    let svg = "";
    if (second) {
      svg += buildPaths(this.buildLayer(angle ? turned(-1) : crossed, second.coverage * spacing, 0), second.color, toneVariation);
    }
    const layers = [this.buildLayer(course.lines, this.settings.width)];
    if (cross > 0 && !angle) {
      layers.push(this.buildLayer(crossed, cross));
    }
    if (cross > 0 && angle) {
      for (let layer = 0; layer < this.settings.layers; layer += 1) {
        // To one side, to the other one, then twice as far.
        const turns = Math.ceil((layer + 1) / 2) * (layer % 2 ? -1 : 1);
        layers.push(this.buildLayer(turned(turns), cross, shade ? LAYER_OPEN.first + layer * LAYER_OPEN.step : 0));
      }
    }
    if (outline > 0) {
      layers.push([this.buildOutline(outline)]);
    }
    return svg + layers.map((layer) => buildPaths(layer, color, toneVariation)).join("");
  }

  // A stroke of the thickness `width` on each of the lines, with the share `open` left empty
  // at the light end: the path data for every tone of the ink, from full to pale.
  buildLayer({ size, shade, lineAt }, width, open = this.settings.open || 0) {
    const { spacing, variation, toneVariation } = this.settings;
    const count = Math.max(1, Math.round(size / spacing));
    const paths = Array(toneVariation > 0 ? INK_TONES : 1).fill("");
    // The thinner the strokes, the more room they have to miss their place.
    const room = 0.5 * variation * Math.max(0, 1 - width / spacing);
    for (let line = 0; line < count; line += 1) {
      const across = (line + 0.5 + (Math.random() * 2 - 1) * room) / count;
      const coverage = (width / spacing) * (1 + (Math.random() * 2 - 1) * variation);
      const { pointAt, placeAt } = lineAt(across);
      const from = pointAt(0);
      const to = pointAt(1);
      const direction = normalize({ x: to.x - from.x, y: to.y - from.y });
      const normal = { x: -direction.y, y: direction.x };
      const length = Math.hypot(to.x - from.x, to.y - from.y);
      const isAt = (point) => ((point.x - from.x) * direction.x + (point.y - from.y) * direction.y) / length;
      // Distance to the next line, so that thickness follows the perspective.
      const distanceAt = (share) => {
        const here = pointAt(share, -0.5 / count);
        const next = pointAt(share, 0.5 / count);
        return Math.abs((next.x - here.x) * normal.x + (next.y - here.y) * normal.y);
      };
      const distances = [distanceAt(0), distanceAt(1)];
      const spans = sweepLineInsideRings(this.rings, normal, from.x * normal.x + from.y * normal.y, direction);
      const darknessAt = (point) => darkEndShare(shade, ...placeAt(isAt(point)));
      // At 1, the border lies beyond the dark end, so nothing is drawn.
      const border = open > 0 ? open + (Math.random() - (1 - open)) * OPEN_RAGGEDNESS : 0;
      for (const span of spans) {
        const part = border > 0 ? cutAtBorder(span, darknessAt, border) : span;
        if (!part) {
          continue;
        }
        const { start, end } = part;
        const widthAt = (point) => {
          const share = isAt(point);
          const distance = distances[0] + (distances[1] - distances[0]) * share;
          const tone = this.gradientAt(shade, ...placeAt(share)) * this.fadeAt(Math.hypot(point.x - start.x, point.y - start.y));
          const isCutEnd = (point === start && start !== span.start) || (point === end && end !== span.end);
          return Math.min(coverage * tone, 1 - MIN_GAP_SHARE) * distance * (isCutEnd ? OPEN_END_SCALE : 1);
        };
        const tone = paths.length > 1 ? Math.floor(Math.random() * paths.length) : 0;
        paths[tone] += this.buildSpan(start, end, direction, widthAt, coverage);
      }
    }
    return paths;
  }

  gradientAt(shade, along, across) {
    return shade ? 1 + this.settings.gradient * (shade.along * (2 * along - 1) + shade.across * (2 * across - 1)) : 1;
  }

  fadeAt(distance) {
    return 1 - this.settings.fade * Math.min(1, distance / FADE_PX);
  }

  // The strokes on one straight stretch inside the area.
  buildSpan(start, end, direction, widthAt, coverage) {
    const { gap } = this.settings;
    const dash = this.settings.dash * (DASH_SCALE.thin + (DASH_SCALE.thick - DASH_SCALE.thin) * coverage);
    const length = Math.hypot(end.x - start.x, end.y - start.y);
    // The ends themselves are passed on, because `widthAt` recognizes them.
    const pointAt = (distance) => {
      if (distance === 0) {
        return start;
      }
      return distance === length ? end : { x: start.x + direction.x * distance, y: start.y + direction.y * distance };
    };
    const strokeBetween = (from, to) => {
      const [startWidth, endWidth] = [widthAt(pointAt(from)), widthAt(pointAt(to))];
      return to - from < Math.max(MIN_STROKE_PX, startWidth, endWidth)
        ? ""
        : new InkStroke(pointAt(from), pointAt(to), startWidth, endWidth, this.settings).toPath();
    };
    if (!dash) {
      return strokeBetween(0, length);
    }
    let path = "";
    // The first dash is cut at a random place, so that gaps do not line up.
    let position = -Math.random() * (dash + gap);
    while (position < length) {
      const next = position + dash * (1 + (Math.random() * 2 - 1) * DASH_VARIATION);
      path += strokeBetween(Math.max(0, position), Math.min(length, next));
      position = next + gap;
    }
    return path;
  }

  // Outlines do not wobble, because the edges of the cubes stay straight.
  buildOutline(width) {
    return this.rings.flatMap((ring) => ring.map((start, index) => {
      const end = ring[(index + 1) % ring.length];
      return Math.hypot(end.x - start.x, end.y - start.y) < MIN_STROKE_PX
        ? ""
        : new InkStroke(start, end, width, width, { ...this.settings, pressure: 0, stray: 0, wobble: 0 }).toPath();
    })).join("");
  }
}

// `tones` is path data from full to pale ink. Strokes in one path do not darken each other,
// but crossing layers do, because each of them is a path of its own.
function buildPaths(tones, color, toneVariation) {
  return tones.map((d, index) => {
    const opacity = 1 - (index / INK_TONES) * PALEST_LOSS * toneVariation;
    return d ? `<path d="${d}" fill="${color}"${index > 0 ? ` fill-opacity="${opacity.toFixed(3)}"` : ""} stroke="none" />` : "";
  }).join("");
}

// How far a place is from the light end of the surface: 0 there, 1 at the dark end.
function darkEndShare(shade, along, across) {
  const range = shade ? Math.abs(shade.along) + Math.abs(shade.across) : 0;
  return range > 1e-6
    ? 0.5 + (shade.along * (2 * along - 1) + shade.across * (2 * across - 1)) / (2 * range)
    : across;
}

// The part of a span that lies on the dark side of the border, or null.
function cutAtBorder({ start, end }, darknessAt, border) {
  const [first, last] = [darknessAt(start), darknessAt(end)];
  if (first < border && last < border) {
    return null;
  }
  if (first >= border && last >= border) {
    return { start, end };
  }
  const share = (border - first) / (last - first);
  const cut = { x: start.x + (end.x - start.x) * share, y: start.y + (end.y - start.y) * share };
  return first < border ? { start: cut, end } : { start, end: cut };
}

// How far the point where the strokes of a fan meet lies outside its corner, as a share of
// the side. In the corner itself, they would grow together.
const FAN_DISTANCE = 0.4;

// The first layer of a side and its further ones for the chosen course:
// { surface, lines, linesAt(angle) }.
function createCourse(surface, name = "edge") {
  const { shape } = surface;
  if (name === "edge" || !shape) {
    return {
      surface,
      lines: createLines(surface.corners, surface.shade, surface.margin),
      linesAt: (angle) => createTurnedLines(surface, angle),
    };
  }
  // On the real side, its edges are the borders, so there is no margin.
  const real = { ...surface, corners: shape.corners, margin: 0 };
  if (name === "edges") {
    return { surface: real, lines: createLines(real.corners, real.shade), linesAt: (angle) => createTurnedLines(real, angle) };
  }
  if (name === "fan") {
    return { surface: real, lines: createFan(real, shape.near, 0), linesAt: (angle) => createFan(real, shape.near, angle) };
  }
  const [a, b, c, d] = real.corners;
  const isFirstLonger = Math.hypot(c.x - a.x, c.y - a.y) > Math.hypot(d.x - b.x, d.y - b.y);
  const isFirst = name === "long" ? isFirstLonger : shape.near % 2 === 0;
  const diagonal = Math.atan(surface.aspect ?? 1) * (isFirst ? 1 : -1);
  return { surface: real, lines: createTurnedLines(real, diagonal), linesAt: (angle) => createTurnedLines(real, diagonal + angle) };
}

// Lines that spread from a point outside the corner `near`. Further layers start from a
// point that is turned around the middle of the surface by `angle`.
function createFan({ corners, shade }, near, angle) {
  const place = createPerspective(corners);
  const [u, v] = [[0, 0], [1, 0], [1, 1], [0, 1]][near].map((value) => (value - 0.5) * (1 + 2 * FAN_DISTANCE));
  const origin = {
    x: 0.5 + u * Math.cos(angle) - v * Math.sin(angle),
    y: 0.5 + u * Math.sin(angle) + v * Math.cos(angle),
  };
  const middle = Math.atan2(0.5 - origin.y, 0.5 - origin.x);
  const turns = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([x, y]) => {
    const difference = Math.atan2(y - origin.y, x - origin.x) - middle;
    return Math.atan2(Math.sin(difference), Math.cos(difference));
  });
  const [first, last] = [Math.min(...turns), Math.max(...turns)];
  const lineAt = (across) => {
    const directionAt = (shift) => {
      const turn = middle + first + (last - first) * (across + shift);
      return { x: Math.cos(turn), y: Math.sin(turn) };
    };
    const [start, end] = crossSquare(origin, directionAt(0));
    const at = (share, shift = 0) => {
      const direction = directionAt(shift);
      const distance = start + (end - start) * share;
      return [origin.x + direction.x * distance, origin.y + direction.y * distance];
    };
    return { pointAt: (share, shift) => place(...at(share, shift)), placeAt: (share) => at(share) };
  };
  return { size: measureAcross(lineAt), shade, lineAt };
}

// The distances from the point at which a line enters and leaves the square from 0 to 1.
function crossSquare(point, direction) {
  const rangeOf = (from, step) => {
    const [first, second] = [(0 - from) / step, (1 - from) / step];
    return Math.abs(step) < 1e-9 ? [-Infinity, Infinity] : [Math.min(first, second), Math.max(first, second)];
  };
  const [x, y] = [rangeOf(point.x, direction.x), rangeOf(point.y, direction.y)];
  const [start, end] = [Math.max(x[0], y[0]), Math.min(x[1], y[1])];
  // Lines beyond a corner miss the square; they get a length, and the area cuts them off.
  return end > start ? [start, end] : [start, start + 1e-3];
}

// The lines that a layer of strokes lies on:
// - size: mean distance between the first and the last line, in pixels
// - shade: see surfaces.js
// - lineAt(across): the line at this share of the way from the first to the last one.
//   Its pointAt(share, shift) is a point on it, or on a line that is shifted by a share of
//   the way, and placeAt(share) is that point as [along, across] of `shade`.
//
// Here, they are parallel to the line from corner 0 to corner 1.
function createLines(corners, shade, margin = 0) {
  const place = createPerspective(corners);
  const widening = 1 + 2 * margin;
  return {
    size: meanDistance(corners) * widening,
    shade,
    lineAt: (share) => {
      const across = share * widening - margin;
      return {
        pointAt: (along, shift = 0) => place(along, across + shift * widening),
        placeAt: (along) => [along, across],
      };
    },
  };
}

// The same, turned by an angle on the surface. Lines end at the borders of the surface
// and its margin, because the perspective is not valid far outside.
function createTurnedLines({ corners, shade, aspect = 1, margin = 0 }, angle) {
  const place = createPerspective(corners);
  const direction = { x: Math.cos(angle), y: Math.sin(angle) };
  const normal = { x: -direction.y, y: direction.x };
  // Half the way from the first to the last line, on a surface that is 1 long and `aspect` wide.
  const half = 0.5 + margin;
  const reach = (Math.abs(normal.x) + Math.abs(normal.y) * aspect) * half;
  const pointOnLine = (offset, distance) => [
    0.5 + normal.x * offset + direction.x * distance,
    0.5 + (normal.y * offset + direction.y * distance) / aspect,
  ];
  // Distances at which the line at `offset` enters and leaves the surface.
  const findEnds = (offset) => {
    const alongRange = [-half, half].map((border) => (border - normal.x * offset) / direction.x);
    const acrossRange = [-half, half].map((border) => (border * aspect - normal.y * offset) / direction.y);
    return [
      Math.max(Math.min(...alongRange), Math.min(...acrossRange)),
      Math.min(Math.max(...alongRange), Math.max(...acrossRange)),
    ];
  };
  const lineAt = (across) => {
    const offset = (2 * across - 1) * reach;
    const [start, end] = findEnds(offset);
    const at = (share, shift = 0) => pointOnLine(offset + 2 * reach * shift, start + (end - start) * share);
    return { pointAt: (share, shift) => place(...at(share, shift)), placeAt: (share) => at(share) };
  };
  return { size: measureAcross(lineAt), shade, lineAt };
}

// Distance between the first and the last line, from the distance of two lines in the middle.
function measureAcross(lineAt) {
  const { pointAt } = lineAt(0.5);
  const step = 0.05;
  const [from, to, before, after] = [pointAt(0), pointAt(1), pointAt(0.5, -step), pointAt(0.5, step)];
  const direction = normalize({ x: to.x - from.x, y: to.y - from.y });
  return Math.abs((after.y - before.y) * direction.x - (after.x - before.x) * direction.y) / (2 * step);
}

// Mean distance between the two edges that the strokes run parallel to.
function meanDistance([a, b, c, d]) {
  const meanLength = (Math.hypot(b.x - a.x, b.y - a.y) + Math.hypot(c.x - d.x, c.y - d.y)) / 2;
  return polygonArea([a, b, c, d]) / Math.max(1, meanLength);
}

// Maps (along, across) on a flat square, both from 0 to 1, to the drawing. `corners` are
// the places of (0, 0), (1, 0), (1, 1) and (0, 1).
function createPerspective([a, b, c, d]) {
  const bend = { x: a.x - b.x + c.x - d.x, y: a.y - b.y + c.y - d.y };
  const bc = { x: b.x - c.x, y: b.y - c.y };
  const dc = { x: d.x - c.x, y: d.y - c.y };
  const determinant = bc.x * dc.y - dc.x * bc.y;
  const g = (bend.x * dc.y - dc.x * bend.y) / determinant;
  const h = (bc.x * bend.y - bend.x * bc.y) / determinant;
  return (along, across) => {
    const depth = g * along + h * across + 1;
    return {
      x: ((b.x - a.x + g * b.x) * along + (d.x - a.x + h * d.x) * across + a.x) / depth,
      y: ((b.y - a.y + g * b.y) * along + (d.y - a.y + h * d.y) * across + a.y) / depth,
    };
  };
}
