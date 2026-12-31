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
export const CUBE_EDGE_PAIRS = [
  [0, 1], [1, 2], [2, 3], [3, 0],
  [4, 5], [5, 6], [6, 7], [7, 4],
  [0, 4], [1, 5], [2, 6], [3, 7],
];

export function cubeWorldVertices(cube) {
  const { mesh, edge } = cube;
  return CUBE_LOCAL_VERTICES.map((vertex) => (
    vertex.clone().multiplyScalar(edge).applyQuaternion(mesh.quaternion).add(mesh.position)
  ));
}

// The shape that is drawn for a cube, as { vertices, normals }, with the normals by the names
// of the sides. `distortion` is how far a corner can move along each edge, as a share of the
// edge length. Every side is shifted and tilted a little, and the corners lie where three
// sides meet, so sides stay flat and edges stay straight. The same cube in the same place
// always gets the same shape.
export function cubeShape(cube, distortion = 0) {
  const { mesh, edge } = cube;
  const toWorldNormal = (normal) => normal.clone().applyQuaternion(mesh.quaternion).normalize();
  if (distortion === 0) {
    const normals = Object.fromEntries(CUBE_FACE_DEFS.map(({ name, normal }) => [name, toWorldNormal(normal)]));
    return { vertices: cubeWorldVertices(cube), normals };
  }
  const random = createPlaceRandom(mesh.position);
  // Every side as the plane { x | normal * x = distance }, on a cube with edge length 1.
  const planes = CUBE_FACE_DEFS.map(({ name, normal, indices }) => {
    const [a, b, , d] = indices.map((index) => CUBE_LOCAL_VERTICES[index]);
    const tilted = normal.clone()
      .addScaledVector(b.clone().sub(a), random() * TILT_SHARE * distortion)
      .addScaledVector(d.clone().sub(a), random() * TILT_SHARE * distortion);
    return { name, indices, normal: tilted, distance: 0.5 + random() * (1 - TILT_SHARE) * distortion };
  });
  const vertices = CUBE_LOCAL_VERTICES.map((_, index) => {
    const corner = meetingPoint(planes.filter(({ indices }) => indices.includes(index)));
    return corner.multiplyScalar(edge).applyQuaternion(mesh.quaternion).add(mesh.position);
  });
  return { vertices, normals: Object.fromEntries(planes.map(({ name, normal }) => [name, toWorldNormal(normal)])) };
}

// The point that lies on all three planes.
function meetingPoint([p, q, r]) {
  const qr = q.normal.clone().cross(r.normal);
  const rp = r.normal.clone().cross(p.normal);
  const pq = p.normal.clone().cross(q.normal);
  return qr.multiplyScalar(p.distance).addScaledVector(rp, q.distance).addScaledVector(pq, r.distance)
    .divideScalar(p.normal.dot(q.normal.clone().cross(r.normal)));
}

// Random numbers from -1 to 1 that depend only on a place, so they follow from the pile
// without changing any other random numbers.
function createPlaceRandom({ x, y, z }) {
  let state = [x, y, z].reduce((bits, value) => Math.imul(bits ^ Math.round(value * 1e6), 2654435761) ^ (bits >>> 13), 1);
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
