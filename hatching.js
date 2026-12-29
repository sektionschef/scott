// Hatching of one polygon with strokes and small circles. It knows only the
// polygon and its settings; hatchingRules.js derives the settings of an area.

import { buildSweepSegments, normalize, pointInPolygon, pointInRings, polygonArea, polygonBounds, polygonShortSide, principalDirections } from "./polygon.js";
import { Stroke } from "./stroke.js";

// Crossing lines are a little wider apart, so that the two layers differ.
const CROSS_SPACING_SCALE = 1.03;
// Shorter edges are leftovers of clipping.
const MIN_EDGE_PX = 5;
// Radius of a small circle at the setting 1.
const CIRCLE_BASE_PX = 4;

// Settings:
// - mode: "none", "single" or "cross"
// - spacing: distance of the lines in pixels. It does not depend on the size of the
//   polygon, so that small and large pieces get the same tone.
// - edges: whether the outline is drawn with strokes, too
// - edgeInset: gap between a line and the outline in pixels
// - trimRatio: limit of that gap, relative to the length of the line
// - minVisible: shortest line that is drawn
// - stroke: width, jitter, bend, color and wholePixels for Stroke
// - circles: null, or spacing (pixels), radius and jitter of small circles
//
// With `exact`, all lines stay inside the outline and outside the holes. Without
// it, a line runs from the first to the last crossing and so bridges notches.
export class Hatching {
  constructor(polygon, settings, { holes = [], exact = false } = {}) {
    this.polygon = polygon;
    this.settings = settings;
    this.exact = exact;
    this.rings = [polygon, ...holes];
    this.size = Math.sqrt(polygonArea(polygon));
    this.shortSide = polygonShortSide(polygon);
  }

  toSvg() {
    const { mode, spacing, edges, circles } = this.settings;
    const directions = principalDirections(this.polygon);
    const along = normalize(directions.principal);
    const across = normalize(directions.perpendicular);
    const layers = [];
    if (mode !== "none") {
      layers.push(this.buildLinesSvg(across, along, spacing));
    }
    if (mode === "cross") {
      layers.push(this.buildLinesSvg(along, across, spacing * CROSS_SPACING_SCALE));
    }
    if (edges) {
      layers.push(this.buildEdgesSvg());
    }
    if (circles) {
      layers.push(this.buildCirclesSvg(circles));
    }
    return layers.join("");
  }

  // Parallel lines in `lineDirection`, placed next to each other along `sweepDirection`.
  buildLinesSvg(lineDirection, sweepDirection, spacing) {
    const { edgeInset, trimRatio, minVisible } = this.settings;
    const segments = buildSweepSegments(
      this.polygon,
      lineDirection,
      sweepDirection,
      spacing,
      Math.min(edgeInset, Math.max(0.45, this.shortSide * 0.16)),
      Math.min(trimRatio, this.shortSide < 20 ? 0.22 : 0.32),
      Math.min(minVisible, Math.max(0.6, this.shortSide * 0.18)),
      this.exact ? this.rings : null,
    );
    const lines = segments.map(({ start, end }) => this.buildStrokeSvg(start, end)).join("");
    // Short strokes can leave the polygon, so exact outlines go without.
    return segments.length < 2 && !this.exact
      ? lines + this.buildShortStrokesSvg(lineDirection, spacing)
      : lines;
  }

  // One stroke along every edge of the outline that is long enough to be seen.
  buildEdgesSvg() {
    // Stroke moves the points it gets. Copies keep the outline of the area in place;
    // otherwise it would shift a little more with every redraw.
    const rings = this.rings.map((ring) => ring.map((point) => ({ ...point })));
    return rings.flatMap((ring) => ring.map((start, index) => [start, ring[(index + 1) % ring.length]]))
      .filter(([start, end]) => Math.hypot(end.x - start.x, end.y - start.y) >= MIN_EDGE_PX)
      .map(([start, end]) => this.buildStrokeSvg(start, end))
      .join("");
  }

  // For tiny or heavily clipped polygons that the lines miss: a grid of short strokes.
  buildShortStrokesSvg(lineDirection, spacing) {
    const bounds = polygonBounds(this.polygon);
    const step = spacing;
    const half = Math.min(this.shortSide * 0.9, this.size * 0.55) * 0.5;
    const centerJitter = step * 0.28 * Math.max(0, Math.min(1.5, this.settings.stroke.jitter));
    let svg = "";
    for (let y = bounds.minY + step * 0.5; y <= bounds.maxY - step * 0.5; y += step) {
      for (let x = bounds.minX + step * 0.5; x <= bounds.maxX - step * 0.5; x += step) {
        const center = {
          x: x + getRandomFromInterval(-centerJitter, centerJitter),
          y: y + getRandomFromInterval(-centerJitter, centerJitter),
        };
        if (pointInPolygon(center, this.polygon)) {
          svg += this.buildStrokeSvg(
            { x: center.x - lineDirection.x * half, y: center.y - lineDirection.y * half },
            { x: center.x + lineDirection.x * half, y: center.y + lineDirection.y * half },
          );
        }
      }
    }
    return svg;
  }

  buildStrokeSvg(start, end) {
    return new Stroke(start, end, this.settings.stroke).toSvg();
  }

  // Rows of small circles; every second row is shifted by half a step.
  buildCirclesSvg({ spacing, radius, jitter }) {
    const bounds = polygonBounds(this.polygon);
    const r = Math.max(0.5, CIRCLE_BASE_PX * radius);
    const rowStep = Math.max(r * 1.9, spacing);
    const colStep = Math.max(r * 2.15, spacing);
    const jitterAmount = r * Math.max(0, Math.min(0.9, jitter));
    let svg = "";
    let isShiftedRow = false;
    for (let y = bounds.minY + r; y <= bounds.maxY - r; y += rowStep) {
      for (let x = bounds.minX + r + (isShiftedRow ? colStep * 0.5 : 0); x <= bounds.maxX - r; x += colStep) {
        const center = {
          x: x + getRandomFromInterval(-jitterAmount, jitterAmount),
          y: y + getRandomFromInterval(-jitterAmount, jitterAmount),
        };
        if (pointInRings(center, this.rings)) {
          svg += `<circle cx="${center.x.toFixed(2)}" cy="${center.y.toFixed(2)}" r="${r.toFixed(2)}" fill="none" stroke="${this.settings.stroke.color}" stroke-width="1" />`;
        }
      }
      isShiftedRow = !isShiftedRow;
    }
    return svg;
  }
}
