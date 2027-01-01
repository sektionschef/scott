// The cube sides that the camera sees: how bright they are, and which parts of
// them are not covered by nearer sides.

import * as THREE from "./vendor/three/three.module.js";
import { clipPolygons, multiPolygonToScreenPolygons, pcRingToScreenPoints, pointsToPcPolygon, sanitizeScreenPolygon } from "./clipping.js";
import { clamp01 } from "./drawingUtils.js";
import { polygonArea, polygonBounds } from "./polygon.js";
import { CUBE_FACE_DEFS, cubeWorldVertices, perfectWorldVertices, projectWorldToSvg } from "./sceneGeometry.js";

function averagePoint(points) {
  const result = new THREE.Vector3();
  for (const point of points) {
    result.add(point);
  }
  return result.multiplyScalar(1 / points.length);
}

// Overlaps below this are only touching edges, in square pixels.
const MIN_OVERLAP_PX = 0.01;

// All visible cube sides, in drawing order: a side comes after every side that it
// covers. `clippedScreenPolygons` are the parts that no other side covers. `perfectPoints` are
// the corners that the side has on a cube without distortion; the hatching keeps to them.
// `covers` are the outlines of the sides in front of it.
export function findVisibleSides(scene, width, height) {
  const sides = collectSidesFacingCamera(scene, width, height);
  const coveredBy = findCoveringSides(sides, scene.camera, width, height);
  return orderFromBackToFront(sides, coveredBy).flatMap((side) => {
    const covers = coveredBy.get(side).map(({ screenPoints }) => screenPoints);
    const outline = pointsToPcPolygon(side.screenPoints);
    const clippedScreenPolygons = multiPolygonToScreenPolygons(covers.length > 0 ? clipPolygons("difference", outline, ...covers.map(pointsToPcPolygon)) : outline);
    return clippedScreenPolygons.length > 0
      ? [{ ...side, brightness: sideBrightness(side, scene.lights.key), covers, clippedScreenPolygons }]
      : [];
  });
}

function collectSidesFacingCamera({ cubes, camera }, width, height) {
  return cubes.flatMap((cube, cubeIndex) => {
    const vertices = cubeWorldVertices(cube);
    const perfectVertices = perfectWorldVertices(cube);
    return CUBE_FACE_DEFS.flatMap(({ name, indices }) => {
      const worldPoints = indices.map((index) => vertices[index]);
      const perfectPoints = indices.map((index) => perfectVertices[index]);
      const center = averagePoint(worldPoints);
      const worldNormal = cube.shape.normals[name].clone().applyQuaternion(cube.mesh.quaternion).normalize();
      if (worldNormal.dot(camera.position.clone().sub(center)) <= 0) {
        return [];
      }
      const screenPoints = sanitizeScreenPolygon(worldPoints.map((point) => projectWorldToSvg(point, camera, width, height)));
      return screenPoints
        ? [{ cubeIndex, faceName: name, worldPoints, center, worldNormal, perfectPoints, screenPoints, depth: center.distanceToSquared(camera.position) }]
        : [];
    });
  });
}

// For every side, the sides that cover a part of it. The distance of the centres
// does not tell which of two sides is in front, because a large near side can
// have the farther centre. Therefore the depth is compared where they overlap.
function findCoveringSides(sides, camera, width, height) {
  const coveredBy = new Map(sides.map((side) => [side, []]));
  const bounds = new Map(sides.map((side) => [side, polygonBounds(side.screenPoints)]));
  sides.forEach((a, index) => {
    for (const b of sides.slice(index + 1)) {
      // The sides of one cube never cover each other.
      if (a.cubeIndex === b.cubeIndex || !boundsOverlap(bounds.get(a), bounds.get(b))) {
        continue;
      }
      const overlap = clipPolygons("intersection", pointsToPcPolygon(a.screenPoints), pointsToPcPolygon(b.screenPoints));
      const corners = overlap.length > 0 ? pcRingToScreenPoints(overlap[0][0]) : [];
      if (corners.length < 3 || polygonArea(corners) < MIN_OVERLAP_PX) {
        continue;
      }
      // Touching sides are equally deep at some corners, and cubes can sink into
      // each other a little, so the corner with the largest gap decides.
      const gaps = corners.map((corner) => {
        const ray = rayThroughPoint(corner, camera, width, height);
        return distanceAlongRay(ray, b) - distanceAlongRay(ray, a);
      });
      const gap = gaps.reduce((largest, value) => (Math.abs(value) > Math.abs(largest) ? value : largest));
      const [front, back] = gap > 0 ? [a, b] : [b, a];
      coveredBy.get(back).push(front);
    }
  });
  return coveredBy;
}

function boundsOverlap(a, b) {
  return a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY;
}

function rayThroughPoint({ x, y }, camera, width, height) {
  const target = new THREE.Vector3((x / width) * 2 - 1, 1 - (y / height) * 2, 0.5).unproject(camera);
  return { origin: camera.position, direction: target.sub(camera.position).normalize() };
}

function distanceAlongRay({ origin, direction }, { center, worldNormal }) {
  return center.clone().sub(origin).dot(worldNormal) / direction.dot(worldNormal);
}

// Always takes the farthest side that covers nothing that is still to be drawn.
// Three or more sides can cover each other in a circle; then the farthest one is
// taken. Its covered parts are cut away anyway.
function orderFromBackToFront(sides, coveredBy) {
  const remaining = sides.slice().sort((a, b) => b.depth - a.depth);
  const ordered = [];
  while (remaining.length > 0) {
    const free = remaining.findIndex((side) => !remaining.some((other) => coveredBy.get(other).includes(side)));
    ordered.push(...remaining.splice(Math.max(0, free), 1));
  }
  return ordered;
}

// How far the side is turned to the key light: 1 faces it, 0.5 is parallel to its
// rays, 0 faces away. What other cubes cast on the side is not part of it, because
// that is drawn as a drop shadow.
function sideBrightness({ worldNormal }, keyLight) {
  const toLight = keyLight.getWorldPosition(new THREE.Vector3())
    .sub(keyLight.target.getWorldPosition(new THREE.Vector3()))
    .normalize();
  return clamp01((1 + worldNormal.dot(toLight)) / 2);
}
