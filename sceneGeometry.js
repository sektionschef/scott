// Shape of the floor and the cubes, and their projection onto the drawing.

import * as THREE from "./vendor/three/three.module.js";

export const FLOOR_Y = 0;
export const FLOOR_HALF_SIZE = { x: 14, z: 14 };

// A cube with edge length 1 around the origin.
const CUBE_LOCAL_VERTICES = [
  new THREE.Vector3(-0.5, -0.5, -0.5),
  new THREE.Vector3(0.5, -0.5, -0.5),
  new THREE.Vector3(0.5, 0.5, -0.5),
  new THREE.Vector3(-0.5, 0.5, -0.5),
  new THREE.Vector3(-0.5, -0.5, 0.5),
  new THREE.Vector3(0.5, -0.5, 0.5),
  new THREE.Vector3(0.5, 0.5, 0.5),
  new THREE.Vector3(-0.5, 0.5, 0.5),
];
export const CUBE_FACE_DEFS = [
  { name: "front", indices: [4, 5, 6, 7], normal: new THREE.Vector3(0, 0, 1) },
  { name: "back", indices: [1, 0, 3, 2], normal: new THREE.Vector3(0, 0, -1) },
  { name: "right", indices: [5, 1, 2, 6], normal: new THREE.Vector3(1, 0, 0) },
  { name: "left", indices: [0, 4, 7, 3], normal: new THREE.Vector3(-1, 0, 0) },
  { name: "top", indices: [7, 6, 2, 3], normal: new THREE.Vector3(0, 1, 0) },
  { name: "bottom", indices: [0, 1, 5, 4], normal: new THREE.Vector3(0, -1, 0) },
];
// How much of the distortion of a cube comes from tilted sides; the rest shifts them.
const TILT_SHARE = 0.8;
// The two longer edges of a block, relative to the edge of a cube with the same volume.
const BLOCK_LENGTH = { min: 1.45, max: 1.95 };
const BLOCK_WIDTH = { min: 0.75, max: 1.1 };
// Keep the random numbers for the choice and the size of a block apart from those of its distortion.
const CHOICE_SEED = 1;
const BLOCK_SEED = 2;
export const CUBE_EDGE_PAIRS = [
  [0, 1], [1, 2], [2, 3], [3, 0],
  [4, 5], [5, 6], [6, 7], [7, 4],
  [0, 4], [1, 5], [2, 6], [3, 7],
];

// The shape of a cube or block around the origin, as { corners, normals }, with the normals by
// the names of the sides. `size` holds the lengths of its edges. `distortion` is how far a
// corner can move along each edge, as a share of its length. Every side is shifted and tilted
// a little, and the corners lie where three sides meet, so sides stay flat and edges stay
// straight. The shape depends only on `seedValues`.
export function createCubeShape(size, distortion, seedValues) {
  if (distortion === 0) {
    return {
      corners: CUBE_LOCAL_VERTICES.map((vertex) => vertex.clone().multiply(size)),
      normals: Object.fromEntries(CUBE_FACE_DEFS.map(({ name, normal }) => [name, normal])),
    };
  }
  const random = createShapeRandom(seedValues);
  // Exactly 1 for a cube, so that its normals do not change in the last digit.
  const stretch = new THREE.Vector3(1, size.y / size.x, size.z / size.x);
  // Every side as the plane { x | normal * x = distance }, on a cube with edge length 1. The
  // corners are stretched to `size` at the end, and the normals with them.
  const planes = CUBE_FACE_DEFS.map(({ name, normal, indices }) => {
    const [a, b, , d] = indices.map((index) => CUBE_LOCAL_VERTICES[index]);
    const tilted = normal.clone()
      .addScaledVector(b.clone().sub(a), random() * TILT_SHARE * distortion)
      .addScaledVector(d.clone().sub(a), random() * TILT_SHARE * distortion);
    return { name, indices, normal: tilted, distance: 0.5 + random() * (1 - TILT_SHARE) * distortion };
  });
  return {
    corners: CUBE_LOCAL_VERTICES.map((_, index) => (
      meetingPoint(planes.filter(({ indices }) => indices.includes(index))).multiply(size)
    )),
    normals: Object.fromEntries(planes.map(({ name, normal }) => [name, normal.divide(stretch).normalize()])),
  };
}

// The edges of a block with the volume of a cube. Which of them is the long one, and how long
// it is, depends only on `seedValues`.
export function createBlockSize(edge, seedValues) {
  const random = createShapeRandom([...seedValues, BLOCK_SEED]);
  const between = ({ min, max }) => min + (max - min) * (random() + 1) / 2;
  const long = between(BLOCK_LENGTH);
  const wide = between(BLOCK_WIDTH);
  const lengths = [long, wide, 1 / (long * wide)].map((length) => length * edge);
  const first = Math.floor((random() + 1) * 1.5);
  return new THREE.Vector3(...[0, 1, 2].map((axis) => lengths[(axis + first) % 3]));
}

// Whether a cube becomes a block, if that happens to the share `share` of them.
export function isBlock(share, seedValues) {
  return (createShapeRandom([...seedValues, CHOICE_SEED])() + 1) / 2 < share;
}

function toWorld(points, { mesh }) {
  return points.map((point) => point.clone().applyQuaternion(mesh.quaternion).add(mesh.position));
}

export function cubeWorldVertices(cube) {
  return toWorld(cube.shape.corners, cube);
}

// Where the corners would be without distortion.
export function perfectWorldVertices(cube) {
  return toWorld(createCubeShape(cube.size, 0).corners, cube);
}

// The point that lies on all three planes.
function meetingPoint([p, q, r]) {
  const qr = q.normal.clone().cross(r.normal);
  const rp = r.normal.clone().cross(p.normal);
  const pq = p.normal.clone().cross(q.normal);
  return qr.multiplyScalar(p.distance).addScaledVector(rp, q.distance).addScaledVector(pq, r.distance)
    .divideScalar(p.normal.dot(q.normal.clone().cross(r.normal)));
}

// Random numbers from -1 to 1 that depend only on the given values, so that shapes follow
// from the hash without changing the random numbers of the start positions.
function createShapeRandom(values) {
  let state = values.reduce((bits, value) => Math.imul(bits ^ Math.round(value * 1e6), 2654435761) ^ (bits >>> 13), 1);
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let bits = Math.imul(state ^ (state >>> 15), state | 1);
    bits ^= bits + Math.imul(bits ^ (bits >>> 7), bits | 61);
    return ((bits ^ (bits >>> 14)) >>> 0) / 2147483648 - 1;
  };
}

export function projectWorldToSvg(point, camera, width, height) {
  const ndc = point.clone().project(camera);
  return {
    x: (ndc.x * 0.5 + 0.5) * width,
    y: (-ndc.y * 0.5 + 0.5) * height,
    z: ndc.z,
  };
}
