// Finds cubes that hang in the air because they stick to the invisible walls of
// the box, or because what they rested on has slipped away while they slept.

import * as THREE from "./vendor/three/three.module.js";
import { cubeWorldVertices, FLOOR_Y } from "./sceneGeometry.js";

// A gap below a cube that is larger than this can be seen, in world units.
const VISIBLE_GAP = 0.1;
// Points per edge that are tested on the surface of a cube.
const GRID = [-0.5, -0.25, 0, 0.25, 0.5];
const SURFACE_POINTS = GRID.flatMap((x) => GRID.flatMap((y) => GRID.map((z) => new THREE.Vector3(x, y, z))))
  .filter(({ x, y, z }) => Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) === 0.5);

// The cubes that could fall by more than VISIBLE_GAP before they meet the floor
// or another cube.
export function findHangingCubes(cubes) {
  const solids = cubes.map(({ mesh, edge }) => ({
    center: mesh.position,
    half: edge / 2,
    axes: [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)]
      .map((axis) => axis.applyQuaternion(mesh.quaternion)),
    points: SURFACE_POINTS.map((point) => point.clone().multiplyScalar(edge).applyQuaternion(mesh.quaternion).add(mesh.position)),
  }));
  return cubes.filter((cube, index) => {
    const lowest = Math.min(...cubeWorldVertices(cube).map(({ y }) => y));
    return lowest - FLOOR_Y > VISIBLE_GAP
      && solids.every((other) => other === solids[index] || gapBetween(solids[index], other) > VISIBLE_GAP);
  });
}

// How far `upper` can fall before it meets `lower`, or Infinity if it misses it.
function gapBetween(upper, lower) {
  return Math.min(
    ...upper.points.map((point) => verticalDistance(point, lower, -1)),
    ...lower.points.map((point) => verticalDistance(point, upper, 1)),
  );
}

// Way from a point straight up (1) or down (-1) to a cube: 0 inside the cube,
// Infinity if the cube is not on the way.
function verticalDistance(point, { center, half, axes }, direction) {
  const offset = point.clone().sub(center);
  let enter = 0;
  let leave = Infinity;
  for (const axis of axes) {
    const position = offset.dot(axis);
    const speed = direction * axis.y;
    if (Math.abs(speed) < 1e-9) {
      if (Math.abs(position) > half) {
        return Infinity;
      }
      continue;
    }
    const [first, second] = [(-half - position) / speed, (half - position) / speed];
    enter = Math.max(enter, Math.min(first, second));
    leave = Math.min(leave, Math.max(first, second));
  }
  return enter <= leave ? enter : Infinity;
}
