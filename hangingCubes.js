// Finds cubes that hang in the air because they stick to the invisible walls of
// the box, or because what they rested on has slipped away while they slept.

import * as THREE from "./vendor/three/three.module.js";
import { CUBE_FACE_DEFS, cubeWorldVertices, FLOOR_Y } from "./sceneGeometry.js";

// A gap below a cube that is larger than this can be seen, in world units.
const VISIBLE_GAP = 0.1;
// Points per edge that are tested on the surface of a cube, on a cube with edge length 1.
const GRID = [-0.5, -0.25, 0, 0.25, 0.5];
const SURFACE_POINTS = GRID.flatMap((x) => GRID.flatMap((y) => GRID.map((z) => new THREE.Vector3(x, y, z))))
  .filter(({ x, y, z }) => Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) === 0.5);

// The cubes that could fall by more than VISIBLE_GAP before they meet the floor
// or another cube.
export function findHangingCubes(cubes) {
  const solids = cubes.map((cube) => {
    const corners = cubeWorldVertices(cube);
    return {
      // Every side as the plane { x | normal * x = distance }.
      planes: CUBE_FACE_DEFS.map(({ name, indices }) => {
        const normal = cube.shape.normals[name].clone().applyQuaternion(cube.mesh.quaternion);
        return { normal, distance: normal.dot(corners[indices[0]]) };
      }),
      points: SURFACE_POINTS.map((point) => pointBetween(corners, point)),
    };
  });
  return cubes.filter((cube, index) => {
    const lowest = Math.min(...cubeWorldVertices(cube).map(({ y }) => y));
    return lowest - FLOOR_Y > VISIBLE_GAP
      && solids.every((other) => other === solids[index] || gapBetween(solids[index], other) > VISIBLE_GAP);
  });
}

// The place on a distorted cube that belongs to a place on the cube with edge length 1. The
// corners are in the order of cubeWorldVertices(): around the back, then around the front.
function pointBetween([a, b, c, d, e, f, g, h], { x, y, z }) {
  const mix = (from, to, share) => from.clone().lerp(to, share + 0.5);
  return mix(mix(mix(a, b, x), mix(d, c, x), y), mix(mix(e, f, x), mix(h, g, x), y), z);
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
function verticalDistance(point, { planes }, direction) {
  let enter = 0;
  let leave = Infinity;
  for (const { normal, distance } of planes) {
    const depth = distance - normal.dot(point);
    const speed = direction * normal.y;
    if (Math.abs(speed) < 1e-9) {
      if (depth < 0) {
        return Infinity;
      }
    } else if (speed > 0) {
      leave = Math.min(leave, depth / speed);
    } else {
      enter = Math.max(enter, depth / speed);
    }
  }
  return enter <= leave ? enter : Infinity;
}
