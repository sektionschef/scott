// The flat surfaces that the ink looks hatch, as plain data in drawing coordinates.
//
// A surface is { corners, shade }:
// - corners: the four projected corners of the whole surface, also where other cubes
//   cover it. Strokes run parallel to the line from corner 0 to corner 1, as they
//   would on the real surface, so they follow its perspective.
// - towardsLight: { corners, shade } for strokes that run the other way across the surface,
//   or null. It is given for the sides of a cube whose shading then lies more along the
//   strokes, so that the pressure of the pen can follow the light. All sides of a cube
//   turn together and so keep their different directions.
// - shade: where the surface gets darker, as { along, across }. Both are between -1
//   and 1: `along` counts from corner 0 to corner 1, `across` from corner 0 to corner 3.

import * as THREE from "./vendor/three/three.module.js";
import { keyLightDirection } from "./dropShadows.js";
import { cubeWorldVertices, FLOOR_Y, projectWorldToSvg } from "./sceneGeometry.js";

// The strokes on the left and right sides of a cube run along one of its three
// directions, on front and back along the second, on top and bottom along the third.
// So all sides of a cube that can be seen at once are hatched in different directions.
const TURNED_SIDES = new Set(["left", "right", "top", "bottom"]);
// Space around the shadows on the floor, in world units.
const FLOOR_MARGIN = 0.5;

const turn = ([a, b, c, d]) => [b, c, d, a];
const flip = ([a, b, c, d]) => [b, a, d, c];

// `sides` are the visible cube sides from findVisibleSides.
export function buildSurfaces(scene, sides, width, height) {
  const lightDirection = keyLightDirection(scene.lights.key);
  const project = (point) => {
    const { x, y } = projectWorldToSvg(point, scene.camera, width, height);
    return { x, y };
  };
  const sideCorners = ({ faceName, worldPoints }) => (TURNED_SIDES.has(faceName) ? turn(worldPoints) : worldPoints);

  const hatched = (corners, normal) => ({ corners: corners.map(project), shade: sideShade(corners, normal, lightDirection) });
  const turnedCubes = findTurnedCubes(sides, sideCorners, lightDirection);
  const shadowAlong = (corners) => {
    const leadsAway = corners[1].clone().sub(corners[0]).dot(lightDirection) >= 0;
    return { corners: (leadsAway ? corners : flip(corners)).map(project), shade: null };
  };

  return {
    side(side) {
      const corners = sideCorners(side);
      const towardsLight = turnedCubes.has(side.cubeIndex) ? hatched(turn(corners), side.worldNormal) : null;
      return { ...hatched(corners, side.worldNormal), towardsLight };
    },
    // The strokes of a shadow cross those of the side and lead away from the light.
    shadowOnSide(side) {
      const corners = sideCorners(side);
      const towardsLight = turnedCubes.has(side.cubeIndex) ? shadowAlong(corners) : null;
      return { ...shadowAlong(turn(corners)), towardsLight };
    },
    floor() {
      return { corners: floorCorners(scene.cubes, lightDirection).map(project), shade: null, towardsLight: null };
    },
  };
}

// The cubes whose shading lies more across the strokes than along them, by their index.
function findTurnedCubes(sides, sideCorners, lightDirection) {
  const balance = new Map();
  for (const side of sides) {
    const { along, across } = sideShade(sideCorners(side), side.worldNormal, lightDirection);
    balance.set(side.cubeIndex, (balance.get(side.cubeIndex) || 0) + Math.abs(along) - Math.abs(across));
  }
  return new Set([...balance].filter(([, value]) => value < 0).map(([cubeIndex]) => cubeIndex));
}

// A side in the light gets darker away from the light, a side in the shade gets darker
// towards it. So a light and a dark side contrast most at the edge where they meet, and
// the far end of a dark side seems to catch light from the surroundings.
function sideShade([a, b, , d], normal, lightDirection) {
  const isLit = normal.dot(lightDirection) < 0;
  const towardsDark = lightDirection.clone().multiplyScalar(isLit ? 1 : -1);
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
