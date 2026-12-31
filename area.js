// One visible area of the drawing: a piece of a cube side or a drop shadow. Both
// are the same class with different data, and Artwork decides how they look.

import { pointsToSvgString } from "./drawingUtils.js";
import { Hatching } from "./hatching.js";
import { InkHatching } from "./inkHatching.js";
import { polygonBounds } from "./polygon.js";
import { warpRing } from "./warp.js";

// - layer: "side" or "shadow"
// - id: identifies the area in the studio and in its URL parameters
// - target: the surface it lies on, { kind: "floor" } or
//   { kind: "cube", cubeIndex, faceName }
// - polygon, holes: outline in drawing coordinates
// - brightness: how far a side is turned to the key light, from 0 (away) to 1;
//   null for a drop shadow
// - surface: the whole surface in perspective (see surfaces.js), for the ink looks
export class Area {
  constructor({ layer, id, target, polygon, holes = [], brightness = null, surface = null }) {
    this.layer = layer;
    this.id = id;
    this.target = target;
    this.polygon = polygon;
    this.holes = holes;
    this.brightness = brightness;
    this.surface = surface || surfaceAround(polygon);
  }

  // `index` is the position among all visible pieces of sides.
  static side({ cubeIndex, faceName, polygon, brightness, surface }, index) {
    return new Area({
      layer: "side",
      id: `face:${cubeIndex}:${faceName}:${index}`,
      target: { kind: "cube", cubeIndex, faceName },
      polygon,
      brightness,
      surface,
    });
  }

  // `index` is the position among all drop shadows.
  static shadow({ target, polygon, holes, surface }, index) {
    return new Area({
      layer: "shadow",
      id: `${target.kind}Shadow:${index}`,
      target,
      polygon,
      holes,
      surface,
    });
  }

  liesOnSameSurface(other) {
    return this.target.kind === other.target.kind
      && this.target.cubeIndex === other.target.cubeIndex
      && this.target.faceName === other.target.faceName;
  }

  // `look` is { fill, outline, hatching, ink, warp }, each of them optional:
  // - fill: { color, opacity }
  // - outline: { color, opacity, width }
  // - hatching: the settings of Hatching
  // - ink: the settings of InkHatching
  // - warp: bends the shape; `ink` has its own reference to it (see warp.js)
  // `overlay` is SVG that is put on top.
  toSvg({ fill = null, outline = null, hatching = null, ink = null, warp = null }, overlay = "") {
    const shape = fill || outline ? this.buildShapeSvg(fill, outline, warp) : "";
    // Sides have always been hatched across their notches; shadows keep to their outline.
    const lines = hatching
      ? new Hatching(this.polygon, hatching, { holes: this.holes, exact: this.layer === "shadow" }).toSvg()
      : "";
    const inkLines = ink ? new InkHatching([this.polygon, ...this.holes], this.surface, ink).toSvg() : "";
    return `<g data-face-id="${this.id}" data-layer="${this.layer}">${shape}${lines}${inkLines}${overlay}</g>`;
  }

  buildShapeSvg(fill, outline, warp) {
    const d = [this.polygon, ...this.holes].map((ring) => `M${pointsToSvgString(warp ? warpRing(ring, warp) : ring)}Z`).join("");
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
