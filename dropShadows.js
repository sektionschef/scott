// Drop shadows from the key light of the scene.
//
// A drop shadow is the part of a receiving surface (the floor or one side of a
// cube) that other cubes hide from the key light. It is computed exactly:
// every casting cube is projected along the light onto the plane of the
// receiver. A cube is convex, so its shadow is the convex hull of the projected
// corners. The rest is polygon clipping, first in the 2D coordinates of the
// receiver's plane, then on the drawing.

import * as THREE from "./vendor/three/three.module.js";
import { clipPolygons, getPolygonClipping, pcRingToScreenPoints, pointsToPcPolygon, sanitizeScreenPolygon } from "./clipping.js";
import { polygonArea } from "./polygon.js";
import { CUBE_EDGE_PAIRS, cubeShape, cubeWorldVertices, FLOOR_HALF_SIZE, FLOOR_Y, projectWorldToSvg } from "./sceneGeometry.js";

// Heights above a receiver plane below this count as contact, in world units.
const SHADOW_CONTACT_EPSILON = 1e-3;
// Surfaces that the light only grazes (sine of the angle) count as shaded.
const SHADOW_GRAZING_LIMIT = 1e-3;
const SHADOW_MIN_AREA_PX = 4;

export function keyLightDirection(keyLight) {
  // The key light is directional: all its rays run parallel to this vector.
  const lightPosition = keyLight.getWorldPosition(new THREE.Vector3());
  return keyLight.target.getWorldPosition(new THREE.Vector3()).sub(lightPosition).normalize();
}

// Where the light throws the corners of all cubes on the floor. The floor shadow,
// including the parts that cubes hide from the camera, lies between these points.
export function floorShadowPoints(scene) {
  const lightDirection = keyLightDirection(scene.lights.key);
  return scene.cubes.flatMap(cubeWorldVertices).map((vertex) => (
    vertex.addScaledVector(lightDirection, (vertex.y - FLOOR_Y) / -lightDirection.y)
  ));
}

// Convex hull of 2D points (monotone chain).
function convexHull2D(points) {
  const sorted = points.slice().sort((a, b) => (a.x === b.x ? a.y - b.y : a.x - b.x));
  const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const halfHull = (ordered) => {
    const half = [];
    for (const point of ordered) {
      while (half.length >= 2 && cross(half[half.length - 2], half[half.length - 1], point) <= 0) {
        half.pop();
      }
      half.push(point);
    }
    half.pop();
    return half;
  };
  return halfHull(sorted).concat(halfHull(sorted.reverse()));
}

// A receiver is a flat convex surface with its own 2D coordinate system.
function buildShadowReceiver(target, worldPoints, normal) {
  const origin = worldPoints[0];
  const axisU = worldPoints[1].clone().sub(origin).normalize();
  const axisV = normal.clone().cross(axisU);
  const toPlane = (point) => {
    const offset = point.clone().sub(origin);
    return { x: offset.dot(axisU), y: offset.dot(axisV) };
  };
  return {
    target,
    normal,
    heightOf: (point) => point.clone().sub(origin).dot(normal),
    toPlane,
    toWorld: ([u, v]) => origin.clone().addScaledVector(axisU, u).addScaledVector(axisV, v),
    outline: worldPoints.map(toPlane),
  };
}

function buildFloorShadowReceiver() {
  const { x, z } = FLOOR_HALF_SIZE;
  const corners = [[-x, -z], [-x, z], [x, z], [x, -z]].map(([cornerX, cornerZ]) => new THREE.Vector3(cornerX, FLOOR_Y, cornerZ));
  return buildShadowReceiver({ kind: "floor" }, corners, new THREE.Vector3(0, 1, 0));
}

function buildFaceShadowReceiver(face) {
  const [a, b, c, d] = face.worldPoints.map((point) => new THREE.Vector3(point.x, point.y, point.z));
  const normal = b.clone().sub(a).cross(d.clone().sub(a)).normalize();
  return buildShadowReceiver({ kind: "cube", cubeIndex: face.cubeIndex, faceName: face.faceName }, [a, b, c, d], normal);
}

// Shadow of one cube on the receiver's infinite plane, or null if the cube does
// not rise above that plane. Only the part of the cube on the lit side casts a
// shadow, so edges that pass through the plane are cut there.
function projectCubeShadow(vertices, receiver, lightDirection) {
  const heights = vertices.map((vertex) => receiver.heightOf(vertex));
  if (Math.max(...heights) < SHADOW_CONTACT_EPSILON) {
    return null;
  }

  const descent = -lightDirection.dot(receiver.normal);
  const points = [];
  vertices.forEach((vertex, index) => {
    if (heights[index] >= 0) {
      points.push(vertex.clone().addScaledVector(lightDirection, heights[index] / descent));
    }
  });
  for (const [a, b] of CUBE_EDGE_PAIRS) {
    if ((heights[a] < 0) !== (heights[b] < 0)) {
      points.push(vertices[a].clone().lerp(vertices[b], heights[a] / (heights[a] - heights[b])));
    }
  }

  const hull = convexHull2D(points.map(receiver.toPlane));
  return hull.length >= 3 ? hull : null;
}

// All shadows on one receiver, merged and clipped to its outline, in plane
// coordinates. Merging keeps overlapping shadows from being hatched twice.
function buildReceiverShadow(receiver, cubes, lightDirection) {
  if (-lightDirection.dot(receiver.normal) < SHADOW_GRAZING_LIMIT) {
    return [];
  }
  const hulls = [];
  for (const cube of cubes) {
    // A cube is convex and never casts a shadow on its own lit sides.
    if (cube.cubeIndex === receiver.target.cubeIndex) {
      continue;
    }
    const hull = projectCubeShadow(cube.vertices, receiver, lightDirection);
    if (hull) {
      hulls.push(pointsToPcPolygon(hull));
    }
  }
  if (hulls.length === 0) {
    return [];
  }
  return clipPolygons("intersection", pointsToPcPolygon(receiver.outline), clipPolygons("union", ...hulls));
}

// Drops slivers and returns plain areas: { target, polygon, holes }.
function multiPolygonToShadowAreas(multiPolygon, target) {
  const areas = [];
  for (const [outer, ...inner] of multiPolygon) {
    const polygon = sanitizeScreenPolygon(pcRingToScreenPoints(outer));
    if (!polygon || polygonArea(polygon) < SHADOW_MIN_AREA_PX) {
      continue;
    }
    const holes = inner.map((ring) => sanitizeScreenPolygon(pcRingToScreenPoints(ring))).filter(Boolean);
    areas.push({ target, polygon, holes });
  }
  return areas;
}

// Visible drop shadows of the current scene in drawing coordinates. `faces` are
// the visible cube sides from findVisibleSides, with the same `distortion`.
export function buildSceneShadows(scene, width, height, faces, distortion = 0) {
  if (!getPolygonClipping()) {
    throw new Error("Drop shadows need polygon-clipping.umd.min.js, which is not loaded.");
  }
  const lightDirection = keyLightDirection(scene.lights.key);
  const cubes = scene.cubes.map((cube, cubeIndex) => ({ cubeIndex, vertices: cubeShape(cube, distortion).vertices }));
  // Straight lines stay straight in the camera projection, so corners suffice.
  const toDrawing = (receiver, multiPolygon) => multiPolygon.map((polygon) => polygon.map((ring) => ring.map((point) => {
    const { x, y } = projectWorldToSvg(receiver.toWorld(point), scene.camera, width, height);
    return [x, y];
  })));

  const shadows = [];
  const floor = buildFloorShadowReceiver();
  const floorShadow = buildReceiverShadow(floor, cubes, lightDirection);
  if (floorShadow.length > 0) {
    const silhouettes = cubes.map(({ vertices }) => pointsToPcPolygon(convexHull2D(vertices.map((vertex) => projectWorldToSvg(vertex, scene.camera, width, height)))));
    const visible = clipPolygons("difference", toDrawing(floor, floorShadow), ...silhouettes);
    shadows.push(...multiPolygonToShadowAreas(visible, floor.target));
  }

  for (const face of faces) {
    const receiver = buildFaceShadowReceiver(face);
    const faceShadow = buildReceiverShadow(receiver, cubes, lightDirection);
    if (faceShadow.length === 0) {
      continue;
    }
    const drawnShadow = toDrawing(receiver, faceShadow);
    for (const polygon of face.clippedScreenPolygons) {
      const visible = clipPolygons("intersection", drawnShadow, pointsToPcPolygon(polygon));
      shadows.push(...multiPolygonToShadowAreas(visible, receiver.target));
    }
  }
  return shadows;
}
