// Hatching of one polygon with strokes and small circles. It knows only the
// polygon and its settings; hatchingRules.js derives the settings of an area.

import { buildSweepSegments, normalize, pointInPolygon, pointInRings, polygonArea, polygonBounds, polygonShortSide, principalDirections } from "./polygon.js";
import { Stroke } from "./stroke.js";

// Crossing lines are a little wider apart, so that the two layers differ.
const CROSS_SPACING_SCALE = 1.03;

// Settings:
// - mode: "none", "single" or "cross"
// - spacing, spacingFactor: distance of the lines, relative to the polygon's size
// - edgeInset: gap between a line and the outline in pixels
// - trimRatio: limit of that gap, relative to the length of the line
// - minVisible: shortest line that is drawn
// - stroke: width, jitter, bend and color for Stroke
// - circles: null, or spacing, spacingFactor, radius and jitter of small circles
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
    const minSpacing = Math.max(0.9, Math.min(4, this.shortSide * 0.22));
    this.lineSpacing = Math.max(minSpacing, this.size * 0.1 * settings.spacing * settings.spacingFactor);
  }

  toSvg() {
    const { mode, circles } = this.settings;
    const directions = principalDirections(this.polygon);
    const along = normalize(directions.principal);
    const across = normalize(directions.perpendicular);
    const layers = [];
    if (mode !== "none") {
      layers.push(this.buildLinesSvg(across, along, this.lineSpacing));
    }
    if (mode === "cross") {
      layers.push(this.buildLinesSvg(along, across, this.lineSpacing * CROSS_SPACING_SCALE));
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

  // For tiny or heavily clipped polygons that the lines miss: a grid of short strokes.
  buildShortStrokesSvg(lineDirection, spacing) {
    const bounds = polygonBounds(this.polygon);
    const step = Math.max(0.8, Math.min(spacing, this.shortSide * 0.22));
    const half = Math.max(step * 1.5, Math.min(this.shortSide * 0.9, this.size * 0.55)) * 0.5;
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
  buildCirclesSvg({ spacing, spacingFactor, radius, jitter }) {
    const bounds = polygonBounds(this.polygon);
    const base = Math.max(4, this.size * 0.09);
    const r = Math.max(0.5, base * 0.55 * Math.max(0.1, radius));
    const rowStep = Math.max(r * 1.9, base * 1.6 * spacingFactor * spacing);
    const colStep = Math.max(r * 2.15, base * 2.0 * spacingFactor * spacing);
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
