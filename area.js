// One visible area of the drawing: a piece of a cube side or a drop shadow. Both
// are the same class with different data, and Artwork decides how they look.

import { pointsToSvgString } from "./drawingUtils.js";
import { Hatching } from "./hatching.js";
import { SHADOW_LOOKS } from "./hatchingRules.js";

// - layer: "side" or "shadow"
// - id: identifies the area in the studio and in its URL parameters
// - target: the surface it lies on, { kind: "floor" } or
//   { kind: "cube", cubeIndex, faceName }
// - polygon, holes: outline in drawing coordinates
// - brightness, shadowStrength: light on the area, from 0 to 1
export class Area {
  constructor({ layer, id, target, polygon, holes = [], brightness, shadowStrength }) {
    this.layer = layer;
    this.id = id;
    this.target = target;
    this.polygon = polygon;
    this.holes = holes;
    this.brightness = brightness;
    this.shadowStrength = shadowStrength;
  }

  // `index` is the position among all visible pieces of sides.
  static side({ cubeIndex, faceName, polygon, brightness, shadowStrength }, index) {
    return new Area({
      layer: "side",
      id: `face:${cubeIndex}:${faceName}:${index}`,
      target: { kind: "cube", cubeIndex, faceName },
      polygon,
      brightness,
      shadowStrength,
    });
  }

  // `index` is the position among all drop shadows.
  static shadow({ target, polygon, holes }, index) {
    return new Area({
      layer: "shadow",
      id: `${target.kind}Shadow:${index}`,
      target,
      polygon,
      holes,
      brightness: SHADOW_LOOKS[target.kind].brightness,
      shadowStrength: 1,
    });
  }

  liesOnSameSurface(other) {
    return this.target.kind === other.target.kind
      && this.target.cubeIndex === other.target.cubeIndex
      && this.target.faceName === other.target.faceName;
  }

  // `look` is { fill, outline, hatching }, each of them optional:
  // - fill: { color, opacity }
  // - outline: { color, opacity, width }
  // - hatching: the settings of Hatching
  // `overlay` is SVG that is put on top.
  toSvg({ fill = null, outline = null, hatching = null }, overlay = "") {
    const shape = fill || outline ? this.buildShapeSvg(fill, outline) : "";
    // Sides have always been hatched across their notches; shadows keep to their outline.
    const lines = hatching
      ? new Hatching(this.polygon, hatching, { holes: this.holes, exact: this.layer === "shadow" }).toSvg()
      : "";
    return `<g data-face-id="${this.id}" data-layer="${this.layer}">${shape}${lines}${overlay}</g>`;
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
