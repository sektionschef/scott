// What falls into the invisible box, how the box stands, and the format of the picture. The
// token chooses one of the entries. The same hash gives a different pile in each.
//
// - format: aspect ratio of the picture, as the trait names it
// - picture: { width, height } of the drawing. Both pictures have the same height, so that
//   strokes, paper and cubes have the same size in them
// - count: number of cubes and blocks
// - box: { width, depth, turn } in world units and radians. With `turn` 0, the walls run
//   along the axes of the scene, and the camera looks at a corner of the box.
// - blockShare: how likely a cube becomes a block with unequal edges, 0 to 1

import { createMulberry32 } from "./drawingUtils.js";

// With this turn, the width of the box runs from left to right in the picture.
const ACROSS_THE_PICTURE = 0.71;

export const PILES = {
  // Only cubes, in a square picture.
  middle: { format: "1:1", picture: { width: 900, height: 900 }, count: 30, box: { width: 4.8, depth: 4.8, turn: 0 }, blockShare: 0 },
  // Cubes and blocks over the whole width of a wide picture.
  wide: { format: "16:9", picture: { width: 1600, height: 900 }, count: 30, box: { width: 7.4, depth: 3.6, turn: ACROSS_THE_PICTURE }, blockShare: 0.35 },
};
// The share of all tokens that get the wide pile.
const WIDE_SHARE = 0.5;

// The name of the pile that the token gets. The choice has its own random number, so it does
// not change how the pieces fall. It uses the end of the hash, because Math.random starts from
// the beginning.
export function choosePile(hash) {
  return createMulberry32(parseInt(hash.slice(-8), 16))() < WIDE_SHARE ? "wide" : "middle";
}

// The name of the pile that ?pile=NAME asks for, or the one that the hash chooses.
export function readPileName(searchParams, hash) {
  const name = searchParams.get("pile");
  return Object.hasOwn(PILES, name) ? name : choosePile(hash);
}
