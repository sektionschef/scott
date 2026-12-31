// The focal point of the drawing: the cube that catches the eye gets the finest strokes and
// the strongest contrast, and the strokes get looser towards the borders of the picture.

import { polygonArea, polygonCentroid } from "./polygon.js";

// How much the distance from the middle of the picture counts against a cube.
const CENTRE_PULL = 0.8;
// Around the focal point, as shares of the picture width: up to `near`, strokes are
// the finest, from `far` on they are the loosest.
const NEAR = 0.08;
const FAR = 0.42;

// Returns a function that says how loose an area is, from 0 in the focus to 1 far away.
export function createLooseness({ width, height, faces }, levelBySide) {
  const focus = findFocus(faces, levelBySide, { x: width / 2, y: height / 2 });
  return (area) => {
    // All pieces and shadows on one side of a cube have the same distance.
    const { x, y } = polygonCentroid(area.target.kind === "cube" ? area.surface.corners : area.polygon);
    const distance = Math.hypot(x - focus.x, y - focus.y) / width;
    const share = Math.min(1, Math.max(0, (distance - NEAR) / (FAR - NEAR)));
    return share * share * (3 - 2 * share);
  };
}

// The middle of the cube that shows the largest sides with the strongest contrast, not too
// far from the middle of the picture. It depends only on the pile.
function findFocus(faces, levelBySide, centre) {
  const cubes = new Map();
  for (const face of faces) {
    const { cubeIndex } = face.target;
    cubes.set(cubeIndex, [...(cubes.get(cubeIndex) || []), face]);
  }
  let best = { score: -1, point: centre };
  for (const pieces of cubes.values()) {
    const areas = pieces.map(({ polygon }) => polygonArea(polygon));
    const area = areas.reduce((sum, value) => sum + value, 0);
    const centroids = pieces.map(({ polygon }) => polygonCentroid(polygon));
    const mean = (key) => centroids.reduce((sum, point, index) => sum + point[key] * areas[index], 0) / Math.max(1, area);
    const point = { x: mean("x"), y: mean("y") };
    const levels = pieces.map((piece) => levelBySide.get(piece));
    const contrast = 1 + Math.max(...levels) - Math.min(...levels);
    const distance = Math.hypot(point.x - centre.x, point.y - centre.y) / Math.hypot(centre.x, centre.y);
    const score = Math.sqrt(area) * contrast * Math.max(0, 1 - CENTRE_PULL * distance);
    if (score > best.score) {
      best = { score, point };
    }
  }
  return best.point;
}
