// The cube sides that the camera sees: how bright they are, and which parts of
// them are not covered by nearer sides.

import * as THREE from "./vendor/three/three.module.js";
import { clipPolygons, multiPolygonToScreenPolygons, pcRingToScreenPoints, pointsToPcPolygon, sanitizeScreenPolygon } from "./clipping.js";
import { clamp01 } from "./drawingUtils.js";
import { polygonArea, polygonBounds } from "./polygon.js";
import { CUBE_FACE_DEFS, cubeWorldVertices, projectWorldToSvg } from "./sceneGeometry.js";

function averagePoint(points) {
  const result = new THREE.Vector3();
  for (const point of points) {
    result.add(point);
  }
  return result.multiplyScalar(1 / points.length);
}

function buildFaceSamplePoints(worldFace, faceCenter) {
  const samples = [faceCenter.clone()];

  // Pull corner and edge samples slightly toward the center so rays do not fail on exact edges.
  for (let i = 0; i < worldFace.length; i += 1) {
    const a = worldFace[i];
    const b = worldFace[(i + 1) % worldFace.length];
    const cornerSample = a.clone().lerp(faceCenter, 0.16);
    const edgeMid = a.clone().add(b).multiplyScalar(0.5).lerp(faceCenter, 0.12);
    samples.push(cornerSample, edgeMid);
  }

  return samples;
}

function sampleLightVisibility(point, lightPosition, mesh, meshes, normal) {
  const bias = normal.clone().multiplyScalar(0.012);
  const origin = point.clone().add(bias);
  const toLight = lightPosition.clone().sub(origin);
  const maxDistance = toLight.length();
  if (maxDistance < 0.0001) {
    return 1;
  }

  const raycaster = new THREE.Raycaster(origin, toLight.normalize(), 0.001, Math.max(0.001, maxDistance - 0.004));
  const hits = raycaster.intersectObjects(meshes, false);
  if (hits.length === 0) return 1;

  for (const hit of hits) {
    // Ignore near-self intersections caused by sampling from the receiver face itself.
    if (hit.object === mesh && hit.distance < 0.04) {
      continue;
    }
    if (hit.object === mesh) {
      return 1;
    }
    return 0;
  }

  return 1;
}

function faceLightVisibility(worldFace, faceCenter, worldNormal, mesh, meshes, lightPosition) {
  const samples = buildFaceSamplePoints(worldFace, faceCenter);
  let visibleCount = 0;
  for (const sample of samples) {
    visibleCount += sampleLightVisibility(sample, lightPosition, mesh, meshes, worldNormal);
  }
  return visibleCount / samples.length;
}

function computeFaceBrightness(worldNormal, faceCenter, lightVisibilities, { ambient, key, fill, rim }) {
  const n = worldNormal.clone().normalize();
  const keyDir = key.position.clone().sub(faceCenter).normalize();
  const fillDir = fill.position.clone().sub(faceCenter).normalize();
  const rimDir = rim.position.clone().sub(faceCenter).normalize();
  const keyVisibility = lightVisibilities?.key ?? 1;
  const fillVisibility = lightVisibilities?.fill ?? 1;
  const rimVisibility = lightVisibilities?.rim ?? 1;

  const ambientTerm = 0.15 * ambient.intensity;
  const keyTerm = Math.max(0, n.dot(keyDir)) * key.intensity * 0.62 * keyVisibility;
  const fillTerm = Math.max(0, n.dot(fillDir)) * fill.intensity * 0.72 * fillVisibility;
  const rimTerm = Math.max(0, n.dot(rimDir)) * rim.intensity * 0.56 * rimVisibility;

  return clamp01((ambientTerm + keyTerm + fillTerm + rimTerm) / 2.75);
}

// Overlaps below this are only touching edges, in square pixels.
const MIN_OVERLAP_PX = 0.01;

// All visible cube sides, in drawing order: a side comes after every side that it
// covers. `clippedScreenPolygons` are the parts that no other side covers.
export function findVisibleSides(scene, width, height) {
  const sides = collectSidesFacingCamera(scene, width, height);
  const coveredBy = findCoveringSides(sides, scene.camera, width, height);
  const meshes = scene.cubes.map((cube) => cube.mesh);
  return orderFromBackToFront(sides, coveredBy).flatMap((side) => {
    const covers = coveredBy.get(side).map(({ screenPoints }) => pointsToPcPolygon(screenPoints));
    const outline = pointsToPcPolygon(side.screenPoints);
    const clippedScreenPolygons = multiPolygonToScreenPolygons(covers.length > 0 ? clipPolygons("difference", outline, ...covers) : outline);
    return clippedScreenPolygons.length > 0
      ? [{ ...side, ...computeSideLight(side, meshes, scene.lights), clippedScreenPolygons }]
      : [];
  });
}

function collectSidesFacingCamera({ cubes, camera }, width, height) {
  return cubes.flatMap((cube, cubeIndex) => {
    const vertices = cubeWorldVertices(cube);
    return CUBE_FACE_DEFS.flatMap(({ name, indices, normal }) => {
      const worldPoints = indices.map((index) => vertices[index]);
      const center = averagePoint(worldPoints);
      const worldNormal = normal.clone().applyQuaternion(cube.mesh.quaternion).normalize();
      if (worldNormal.dot(camera.position.clone().sub(center)) <= 0) {
        return [];
      }
      const screenPoints = sanitizeScreenPolygon(worldPoints.map((point) => projectWorldToSvg(point, camera, width, height)));
      return screenPoints
        ? [{ cubeIndex, mesh: cube.mesh, faceName: name, worldPoints, center, worldNormal, screenPoints, depth: center.distanceToSquared(camera.position) }]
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

function computeSideLight({ worldPoints, center, worldNormal, mesh }, meshes, lights) {
  const visibilityOf = (light) => faceLightVisibility(worldPoints, center, worldNormal, mesh, meshes, light.position);
  const visibility = { key: visibilityOf(lights.key), fill: visibilityOf(lights.fill), rim: visibilityOf(lights.rim) };
  return {
    brightness: computeFaceBrightness(worldNormal, center, visibility, lights),
    shadowStrength: clamp01(1 - (visibility.key * 0.82 + visibility.fill * 0.12 + visibility.rim * 0.06)),
  };
}
