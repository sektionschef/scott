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
// With full release, strokes have these shares of their thickness at the light and the dark
// end of the surface; together they keep the mean.
const RELEASE_SCALE = { light: 0.1, dark: 1.9 };
// Below this share of the way to the dark end, released strokes break up into pieces of
// this length, with gaps that grow to this length.
const BREAK_SHARE = 0.5;
const BREAK_PIECE_PX = { min: 9, max: 32 };
const BREAK_GAP_PX = 16;
// These pieces have at least this pressure, so that they end in points.
const BREAK_PRESSURE = 0.65;
// A group has this many strokes. Its first one is this much heavier, its last one as much
// lighter, and the whole group is tilted by up to this many line distances.
const GROUP_LINES = { min: 5, max: 12 };
const GROUP_CHANGE = 0.75;
const GROUP_TILT = 1.3;

// Settings:
// - width, spacing: thickness and distance of the strokes in pixels, in the middle of
//   the surface. Both shrink together with the distance from the camera, so the tone
//   stays the same.
// - cross: thickness of a second layer that crosses the first one, 0 for none
// - variation: how much thickness and place of single strokes differ, 0 to 1
// - gradient: how much the strokes get thicker towards the dark end of the surface, 0 to 1
// - fade: how much they get thinner from their start on, 0 to 1
// - dash, gap: length of the dashes and of the gaps between them in pixels; without
//   `dash`, a stroke runs across the whole area
// - outline: width of the outline, 0 for none
// - color, and stray, bow, pressure and swell for InkStroke
// - toneVariation: how much the ink of single strokes differs, 0 to 1
// - release: how much the pen presses at the dark end of the surface and lets go towards
//   the light, until the stroke breaks up, 0 to 1
// - groups: how much strokes come in groups that start heavy and ease off, 0 to 1
// - touch: like `dash`, but the same length for every thickness; it wins over `dash`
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
    const { corners: [a, b, c, d], shade } = (this.settings.release > 0 && this.surface.towardsLight) || this.surface;
    const { cross, outline } = this.settings;
    const { second, color, spacing, toneVariation } = this.settings;
    const crossed = [a, d, c, b];
    let svg = "";
    if (second) {
      svg += buildPaths(this.buildLayer(crossed, null, second.coverage * spacing), second.color, toneVariation);
    }
    const layers = [this.buildLayer([a, b, c, d], shade, this.settings.width)];
    if (cross > 0) {
      layers.push(this.buildLayer(crossed, shade && { along: shade.across, across: shade.along }, cross));
    }
    if (outline > 0) {
      layers.push([this.buildOutline(outline)]);
    }
    return svg + layers.map((layer) => buildPaths(layer, color, toneVariation)).join("");
  }

  // All strokes of the thickness `width` parallel to the line from corner 0 to corner 1:
  // the path data for every tone of the ink, from full to pale.
  buildLayer(corners, shade, width) {
    const { spacing, variation, toneVariation, open = 0, groups } = this.settings;
    const place = createPerspective(corners);
    const count = Math.max(1, Math.round(meanDistance(corners) / spacing));
    const paths = Array(toneVariation > 0 ? INK_TONES : 1).fill("");
    // The thinner the strokes, the more room they have to miss their place.
    const room = 0.5 * variation * Math.max(0, 1 - width / spacing);
    const groupOf = groups > 0 ? createGroups(count, groups) : null;
    for (let line = 0; line < count; line += 1) {
      const across = (line + 0.5 + (Math.random() * 2 - 1) * room) / count;
      const group = groupOf ? groupOf(line) : { weight: 1, tilt: 0 };
      const coverage = (width / spacing) * (1 + (Math.random() * 2 - 1) * variation) * group.weight;
      const from = place(0, across - group.tilt / count);
      const to = place(1, across + group.tilt / count);
      const direction = normalize({ x: to.x - from.x, y: to.y - from.y });
      const normal = { x: -direction.y, y: direction.x };
      const length = Math.hypot(to.x - from.x, to.y - from.y);
      const isAt = (point) => ((point.x - from.x) * direction.x + (point.y - from.y) * direction.y) / length;
      // Distance to the next line, so that thickness follows the perspective.
      const distanceAt = (share) => {
        const here = place(share, across - 0.5 / count);
        const next = place(share, across + 0.5 / count);
        return Math.abs((next.x - here.x) * normal.x + (next.y - here.y) * normal.y);
      };
      const distances = [distanceAt(0), distanceAt(1)];
      const spans = sweepLineInsideRings(this.rings, normal, from.x * normal.x + from.y * normal.y, direction);
      const darknessAt = (point) => darkEndShare(shade, isAt(point), across);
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
          const tone = this.gradientAt(shade, share, across) * this.releaseAt(shade, darknessAt(point)) * this.fadeAt(Math.hypot(point.x - start.x, point.y - start.y));
          const isCutEnd = (point === start && start !== span.start) || (point === end && end !== span.end);
          return Math.min(coverage * tone, 1 - MIN_GAP_SHARE) * distance * (isCutEnd ? OPEN_END_SCALE : 1);
        };
        const tone = paths.length > 1 ? Math.floor(Math.random() * paths.length) : 0;
        paths[tone] += this.buildSpan(start, end, direction, widthAt, coverage, shade && darknessAt);
      }
    }
    return paths;
  }

  gradientAt(shade, along, across) {
    return shade ? 1 + this.settings.gradient * (shade.along * (2 * along - 1) + shade.across * (2 * across - 1)) : 1;
  }

  releaseAt(shade, darkness) {
    const { release } = this.settings;
    return shade && release > 0
      ? 1 + release * (RELEASE_SCALE.light + (RELEASE_SCALE.dark - RELEASE_SCALE.light) * darkness - 1)
      : 1;
  }

  fadeAt(distance) {
    return 1 - this.settings.fade * Math.min(1, distance / FADE_PX);
  }

  // The strokes on one straight stretch inside the area.
  buildSpan(start, end, direction, widthAt, coverage, darknessAt) {
    const { gap, touch, release } = this.settings;
    const dash = touch || this.settings.dash * (DASH_SCALE.thin + (DASH_SCALE.thick - DASH_SCALE.thin) * coverage);
    const length = Math.hypot(end.x - start.x, end.y - start.y);
    // The ends themselves are passed on, because `widthAt` recognizes them.
    const pointAt = (distance) => {
      if (distance === 0) {
        return start;
      }
      return distance === length ? end : { x: start.x + direction.x * distance, y: start.y + direction.y * distance };
    };
    const strokeBetween = (from, to, settings = this.settings) => {
      const [startWidth, endWidth] = [widthAt(pointAt(from)), widthAt(pointAt(to))];
      return to - from < Math.max(MIN_STROKE_PX, startWidth, endWidth)
        ? ""
        : new InkStroke(pointAt(from), pointAt(to), startWidth, endWidth, settings).toPath();
    };
    if (!dash && release > 0 && darknessAt) {
      const pointed = { ...this.settings, pressure: Math.max(this.settings.pressure, BREAK_PRESSURE) };
      return cutTowardsLight(length, (distance) => darknessAt(pointAt(distance)), release)
        .map(([from, to]) => strokeBetween(from, to, to - from < length / 2 ? pointed : this.settings)).join("");
    }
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

  buildOutline(width) {
    return this.rings.flatMap((ring) => ring.map((start, index) => {
      const end = ring[(index + 1) % ring.length];
      return Math.hypot(end.x - start.x, end.y - start.y) < MIN_STROKE_PX
        ? ""
        : new InkStroke(start, end, width, width, { ...this.settings, pressure: 0, stray: 0 }).toPath();
    })).join("");
  }
}

// Sorts the lines into groups. Returns the weight and the tilt of a line.
function createGroups(count, strength) {
  const lines = [];
  while (lines.length < count) {
    const size = GROUP_LINES.min + Math.floor(Math.random() * (GROUP_LINES.max - GROUP_LINES.min + 1));
    const tilt = (Math.random() * 2 - 1) * GROUP_TILT * strength;
    for (let index = 0; index < size; index += 1) {
      lines.push({ weight: 1 + GROUP_CHANGE * strength * (1 - (2 * index) / (size - 1)), tilt });
    }
  }
  return (line) => lines[line];
}

// The pieces of a released stroke, as pairs of distances from its start: whole on the
// dark part of the surface, then shorter and shorter with growing gaps.
function cutTowardsLight(length, darknessAt, release) {
  const isReversed = darknessAt(0) < darknessAt(length);
  const at = (distance) => (isReversed ? length - distance : distance);
  // Distances count from the dark end here.
  const [dark, light] = [darknessAt(at(0)), darknessAt(at(length))];
  // Every stroke lets go at another place.
  const breakAt = BREAK_SHARE * release * (0.6 + 0.8 * Math.random());
  let position = 0;
  let next = length;
  if (light < breakAt) {
    next = dark > breakAt ? (length * (dark - breakAt)) / (dark - light) : 0;
  }
  const pieces = [];
  while (position < length) {
    if (next - position > MIN_STROKE_PX) {
      pieces.push([position, Math.min(length, next)]);
    }
    if (next >= length) {
      break;
    }
    const lightness = 1 - Math.min(1, darknessAt(at(next)) / Math.max(1e-6, breakAt));
    position = next + (0.3 + 0.7 * lightness) * BREAK_GAP_PX * (0.5 + Math.random()) * release;
    const piece = BREAK_PIECE_PX.max + (BREAK_PIECE_PX.min - BREAK_PIECE_PX.max) * lightness;
    next = Math.min(length, position + piece * (0.6 + 0.8 * Math.random()));
  }
  return isReversed ? pieces.map(([from, to]) => [length - to, length - from]) : pieces;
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
