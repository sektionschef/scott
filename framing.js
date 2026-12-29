// Where the camera has to stand so that the pile fills the picture.
//
// The camera keeps its direction and moves sideways, up or down and closer. So
// a pile is never rotated by its framing, and every hash is seen from the same
// angle.

import * as THREE from "./vendor/three/three.module.js";

// Distances to choose from. The number is the share of the picture height (or
// width, if the pile is very wide) that the cubes and their floor shadows take
// up. The white frame covers 4 % on each side, so 0.92 touches it and more than
// that runs out of the picture.
export const FRAMINGS = { airy: 0.74, full: 0.86, close: 1.2 };
export const STANDARD_FRAMING = "close";

const CENTERING_STEPS = 60;

// Range that the camera may take on one axis of the picture. All points stay
// within the slope `limit` (offset from the centre, divided by the distance) if
//   center + limit * depth >= upper   and   -center + limit * depth >= lower.
function axisBounds(points, axis, limit) {
  let upper = -Infinity;
  let lower = -Infinity;
  for (const point of points) {
    upper = Math.max(upper, point[axis] + limit * point.z);
    lower = Math.max(lower, -point[axis] + limit * point.z);
  }
  return { depth: (upper + lower) / (2 * limit), center: (upper - lower) / 2 };
}

// Centre of the points on one axis for a camera at `depth`. With a smaller limit
// the camera has to stand farther away, so bisection finds the limit that fits.
function centerAtDepth(points, axis, depth, limit) {
  let low = 0;
  let high = limit;
  for (let i = 0; i < CENTERING_STEPS; i += 1) {
    const middle = (low + high) / 2;
    if (axisBounds(points, axis, middle).depth > depth) {
      low = middle;
    } else {
      high = middle;
    }
  }
  return axisBounds(points, axis, high).center;
}

// Camera position, in world coordinates, from which `points` take up the share
// `fill` of the picture in the direction where they are tightest, and are
// centred in both. With a fill above 1, the pile runs out of the picture.
export function fitCameraPosition(points, { quaternion, fov, aspect }, fill) {
  const toCamera = quaternion.clone().invert();
  const local = points.map((point) => point.clone().applyQuaternion(toCamera));
  const limitY = Math.tan(THREE.MathUtils.degToRad(fov / 2)) * fill;
  const limitX = limitY * aspect;
  const depth = Math.max(axisBounds(local, "x", limitX).depth, axisBounds(local, "y", limitY).depth);
  return new THREE.Vector3(
    centerAtDepth(local, "x", depth, limitX),
    centerAtDepth(local, "y", depth, limitY),
    depth,
  ).applyQuaternion(quaternion);
}
