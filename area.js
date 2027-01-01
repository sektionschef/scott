// One visible area of the drawing: a piece of a cube side or a drop shadow. Both
// are the same class with different data, and Artwork decides how they look.

import { clipPolygons, multiPolygonToAreas, pointsToPcPolygon } from "./clipping.js";
import { pointsToSvgString } from "./drawingUtils.js";
import { Hatching } from "./hatching.js";
import { InkHatching } from "./inkHatching.js";
import { expandConvexPolygon, polygonArea, polygonBounds } from "./polygon.js";

// What setBack() leaves of an area is not drawn if it is smaller than this, in square pixels.
const MIN_REST_PX = 60;

// - layer: "side" or "shadow"
// - id: identifies the area in the studio and in its URL parameters
// - target: the surface it lies on, { kind: "floor" } or
//   { kind: "cube", cubeIndex, faceName }
// - polygon, holes: outline in drawing coordinates
// - brightness: how far a side is turned to the key light, from 0 (away) to 1;
//   null for a drop shadow
// - surface: the whole surface in perspective (see surfaces.js), for the ink looks
// - covers: outlines of the sides in front of the area, which setBack() keeps a distance from
// - neighbours: the same for the other sides of the cube that a shadow falls on, at half the distance
export class Area {
  constructor({ layer, id, target, polygon, holes = [], brightness = null, surface = null, covers = [], neighbours = [] }) {
    this.layer = layer;
    this.id = id;
    this.target = target;
    this.polygon = polygon;
    this.holes = holes;
    this.brightness = brightness;
    this.surface = surface || surfaceAround(polygon);
    this.covers = covers;
    this.neighbours = neighbours;
  }

  // `index` is the position among all visible pieces of sides.
  static side({ cubeIndex, faceName, polygon, brightness, surface, covers }, index) {
    return new Area({
      layer: "side",
      id: `face:${cubeIndex}:${faceName}:${index}`,
      target: { kind: "cube", cubeIndex, faceName },
      polygon,
      brightness,
      surface,
      covers,
    });
  }

  // `index` is the position among all drop shadows.
  static shadow({ target, polygon, holes, surface, covers, neighbours }, index) {
    return new Area({
      layer: "shadow",
      id: `${target.kind}Shadow:${index}`,
      target,
      polygon,
      holes,
      surface,
      covers,
      neighbours,
    });
  }

  liesOnSameSurface(other) {
    return this.target.kind === other.target.kind
      && this.target.cubeIndex === other.target.cubeIndex
      && this.target.faceName === other.target.faceName;
  }

  // The same area with a strip of `gap` pixels left free along everything in front of it, as
  // a list, because what remains can fall into pieces.
  setBack(gap) {
    if (!(gap > 0) || this.covers.length + this.neighbours.length === 0) {
      return [this];
    }
    const shape = [[this.polygon, ...this.holes].map((ring) => ring.map(({ x, y }) => [x, y]))];
    const stripAlong = (distance) => (outline) => pointsToPcPolygon(expandConvexPolygon(outline, distance));
    const strips = [...this.covers.map(stripAlong(gap)), ...this.neighbours.map(stripAlong(gap / 2))];
    return multiPolygonToAreas(clipPolygons("difference", shape, ...strips))
      .filter(({ polygon }) => polygonArea(polygon) >= MIN_REST_PX)
      .map(({ polygon, holes }) => new Area({ ...this, polygon, holes }));
  }

  // `look` is { fill, outline, hatching, ink }, each of them optional:
  // - fill: { color, opacity }
  // - outline: { color, opacity, width }
  // - hatching: the settings of Hatching
  // - ink: the settings of InkHatching
  // `overlay` is SVG that is put on top.
  toSvg({ fill = null, outline = null, hatching = null, ink = null }, overlay = "") {
    const shape = fill || outline ? this.buildShapeSvg(fill, outline) : "";
    // Sides have always been hatched across their notches; shadows keep to their outline.
    const lines = hatching
      ? new Hatching(this.polygon, hatching, { holes: this.holes, exact: this.layer === "shadow" }).toSvg()
      : "";
    const inkLines = ink ? new InkHatching([this.polygon, ...this.holes], this.surface, ink).toSvg() : "";
    return `<g data-face-id="${this.id}" data-layer="${this.layer}">${shape}${lines}${inkLines}${overlay}</g>`;
  }

  buildShapeSvg(fill, outline) {
    const d = [this.polygon, ...this.holes].map((ring) => `M${pointsToSvgString(ring)}Z`).join("");
    const fillSvg = fill ? `fill="${fill.color}" fill-opacity="${fill.opacity}" fill-rule="evenodd"` : `fill="none"`;
    const outlineSvg = outline
      ? `stroke="${outline.color}" stroke-opacity="${outline.opacity}" stroke-width="${outline.width}"`
      : `stroke="none"`;
    return `<path d="${d}" ${fillSvg} ${outlineSvg} />`;
  }
}

// For areas that do not come from a scene, such as samples: a polygon with four corners
// is its own surface, any other one gets the rectangle around it.
function surfaceAround(polygon) {
  const { minX, maxX, minY, maxY } = polygonBounds(polygon);
  const corners = polygon.length === 4
    ? polygon.map(({ x, y }) => ({ x, y }))
    : [{ x: minX, y: minY }, { x: maxX, y: minY }, { x: maxX, y: maxY }, { x: minX, y: maxY }];
  return { corners, shade: { along: 0, across: 1 } };
}
