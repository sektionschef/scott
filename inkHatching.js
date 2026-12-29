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
// - color, and stray, bow and pressure for InkStroke
//
// `rings` is the outline of the area followed by its holes. No stroke leaves it.
export class InkHatching {
  constructor(rings, surface, settings) {
    this.rings = rings;
    this.surface = surface;
    this.settings = settings;
  }

  toSvg() {
    const { corners: [a, b, c, d], shade } = this.surface;
    const { cross, outline } = this.settings;
    const layers = [this.buildLayer([a, b, c, d], shade, this.settings.width)];
    if (cross > 0) {
      layers.push(this.buildLayer([a, d, c, b], shade && { along: shade.across, across: shade.along }, cross));
    }
    if (outline > 0) {
      layers.push(this.buildOutline(outline));
    }
    // One path per layer: strokes of one layer do not darken each other, but crossing
    // layers do.
    return layers.filter(Boolean)
      .map((d) => `<path d="${d}" fill="${this.settings.color}" stroke="none" />`)
      .join("");
  }

  // Path data of all strokes of the thickness `width` parallel to the line from corner 0 to corner 1.
  buildLayer(corners, shade, width) {
    const { spacing, variation } = this.settings;
    const place = createPerspective(corners);
    const count = Math.max(1, Math.round(meanDistance(corners) / spacing));
    let path = "";
    // The thinner the strokes, the more room they have to miss their place.
    const room = 0.5 * variation * Math.max(0, 1 - width / spacing);
    for (let line = 0; line < count; line += 1) {
      const across = (line + 0.5 + (Math.random() * 2 - 1) * room) / count;
      const coverage = (width / spacing) * (1 + (Math.random() * 2 - 1) * variation);
      const from = place(0, across);
      const to = place(1, across);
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
      for (const { start, end } of spans) {
        const widthAt = (point) => {
          const share = isAt(point);
          const distance = distances[0] + (distances[1] - distances[0]) * share;
          const tone = this.gradientAt(shade, share, across) * this.fadeAt(Math.hypot(point.x - start.x, point.y - start.y));
          return Math.min(coverage * tone, 1 - MIN_GAP_SHARE) * distance;
        };
        path += this.buildSpan(start, end, direction, widthAt, coverage);
      }
    }
    return path;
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
    const pointAt = (distance) => ({ x: start.x + direction.x * distance, y: start.y + direction.y * distance });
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

  buildOutline(width) {
    return this.rings.flatMap((ring) => ring.map((start, index) => {
      const end = ring[(index + 1) % ring.length];
      return Math.hypot(end.x - start.x, end.y - start.y) < MIN_STROKE_PX
        ? ""
        : new InkStroke(start, end, width, width, { ...this.settings, pressure: 0, stray: 0 }).toPath();
    })).join("");
  }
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
