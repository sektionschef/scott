// The flat surfaces that the ink looks hatch, as plain data in drawing coordinates.
//
// A surface is { corners, shade, aspect, margin }:
// - corners: the four projected corners of the whole surface, also where other cubes
//   cover it. Strokes run parallel to the line from corner 0 to corner 1, as they
//   would on the real surface, so they follow its perspective.
// - shade: where the surface gets darker, as { along, across }. Both are between -1
//   and 1: `along` counts from corner 0 to corner 1, `across` from corner 0 to corner 3.
// - contrast: the same as `shade`, but each side of a cube gets darker towards the lighter
//   sides next to it and lighter towards the darker ones. Missing where there is no other side.
// - aspect: the real distance from corner 0 to corner 3, relative to that from corner 0 to
//   corner 1. It is missing for the sides of cubes, which are squares.
// - margin: how far strokes go on beyond the surface, as a share of its size. The hatching
//   keeps to the perfect cube, so on a distorted one it must reach the moved edges.

import * as THREE from "./vendor/three/three.module.js";
import { keyLightDirection } from "./dropShadows.js";
import { polygonArea } from "./polygon.js";
import { cubeWorldVertices, FLOOR_Y, projectWorldToSvg } from "./sceneGeometry.js";

// The strokes on the left and right sides of a cube run along one of its three
// directions, on front and back along the second, on top and bottom along the third.
// So all sides of a cube that can be seen at once are hatched in different directions.
const TURNED_SIDES = new Set(["left", "right", "top", "bottom"]);
// Space around the shadows on the floor, in world units.
const FLOOR_MARGIN = 0.5;

// A corner can move a little further than the distortion says, because tilts add up.
const MARGIN_SCALE = 1.3;
// A side that is hardly visible on the perfect cube cannot guide the strokes on the
// distorted one. It needs at least this share of the area.
const MIN_PERFECT_SHARE = 0.5;

const turn = ([a, b, c, d]) => [b, c, d, a];
const flip = ([a, b, c, d]) => [b, a, d, c];

export function buildSurfaces(scene, width, height) {
  const lightDirection = keyLightDirection(scene.lights.key);
  const project = (point) => {
    const { x, y } = projectWorldToSvg(point, scene.camera, width, height);
    return { x, y };
  };
  const margin = scene.distortion * MARGIN_SCALE;
  const drawnArea = (points) => polygonArea(points.map(project));
  const sideCorners = ({ faceName, worldPoints, perfectPoints }) => {
    const corners = drawnArea(perfectPoints) < MIN_PERFECT_SHARE * drawnArea(worldPoints) ? worldPoints : perfectPoints;
    return TURNED_SIDES.has(faceName) ? turn(corners) : corners;
  };

  return {
    // `sides` are all visible sides.
    side(side, sides) {
      const corners = sideCorners(side);
      return {
        corners: corners.map(project),
        shade: sideShade(corners, side.worldNormal, lightDirection),
        contrast: sideContrast(corners, side, sides),
        margin,
      };
    },
    // The strokes of a shadow cross those of the side and lead away from the light.
    shadowOnSide(side) {
      const corners = turn(sideCorners(side));
      const leadsAway = corners[1].clone().sub(corners[0]).dot(lightDirection) >= 0;
      return { corners: (leadsAway ? corners : flip(corners)).map(project), shade: null, margin };
    },
    floor() {
      const corners = floorCorners(scene.cubes, lightDirection);
      const aspect = corners[0].distanceTo(corners[3]) / corners[0].distanceTo(corners[1]);
      return { corners: corners.map(project), shade: null, aspect };
    },
  };
}

// A side in the light gets darker away from the light, a side in the shade gets darker
// towards it. So a light and a dark side contrast most at the edge where they meet, and
// the far end of a dark side seems to catch light from the surroundings.
function sideShade(corners, normal, lightDirection) {
  const isLit = normal.dot(lightDirection) < 0;
  return shadeTowards(lightDirection.clone().multiplyScalar(isLit ? 1 : -1), corners);
}

// From every side, the one next to it lies in the direction of that side's normal.
function sideContrast(corners, side, sides) {
  const others = sides.filter(({ cubeIndex, faceName }) => cubeIndex === side.cubeIndex && faceName !== side.faceName);
  if (others.length === 0) {
    return null;
  }
  const towardsDark = new THREE.Vector3();
  others.forEach(({ worldNormal, brightness }) => towardsDark.addScaledVector(worldNormal, brightness > side.brightness ? 1 : -1));
  return shadeTowards(towardsDark.normalize(), corners);
}

function shadeTowards(towardsDark, [a, b, , d]) {
  return {
    along: b.clone().sub(a).normalize().dot(towardsDark),
    across: d.clone().sub(a).normalize().dot(towardsDark),
  };
}

// A rectangle on the floor around all cubes and their shadows. Its first edge runs along
// the light, so every stroke of a shadow starts near the cube that casts it.
function floorCorners(cubes, lightDirection) {
  const along = new THREE.Vector3(lightDirection.x, 0, lightDirection.z).normalize();
  const across = new THREE.Vector3(-along.z, 0, along.x);
  const points = cubes.flatMap(cubeWorldVertices).flatMap((vertex) => [
    vertex,
    vertex.clone().addScaledVector(lightDirection, (vertex.y - FLOOR_Y) / -lightDirection.y),
  ]);
  const range = (axis) => {
    const values = points.map((point) => point.dot(axis));
    return [Math.min(...values) - FLOOR_MARGIN, Math.max(...values) + FLOOR_MARGIN];
  };
  const [near, far] = range(along);
  const [left, right] = range(across);
  return [[near, left], [far, left], [far, right], [near, right]].map(([u, v]) => (
    new THREE.Vector3(0, FLOOR_Y, 0).addScaledVector(along, u).addScaledVector(across, v)
  ));
}
