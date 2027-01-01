// What falls into the invisible box, and how the box stands. Every entry gives every hash
// another pile, so this is a choice for all tokens.
//
// - count: number of cubes and blocks
// - box: { width, depth, turn } in world units and radians. With `turn` 0, the walls run
//   along the axes of the scene, and the camera looks at a corner of the box.
// - blockShare: how likely a cube becomes a block with unequal edges, 0 to 1

// With this turn, the width of the box runs from left to right in the picture.
const ACROSS_THE_PICTURE = 0.71;

export const PILES = {
  // Only cubes, in the middle of the picture.
  middle: { count: 30, box: { width: 4.8, depth: 4.8, turn: 0 }, blockShare: 0 },
  // Cubes and blocks over the whole width of the picture.
  wide: { count: 30, box: { width: 7.4, depth: 3.6, turn: ACROSS_THE_PICTURE }, blockShare: 0.35 },
};
// The pile of the artwork when the URL names none.
export const STANDARD_PILE = "middle";

// The pile that ?pile=NAME asks for, or the standard one.
export function readPile(searchParams) {
  const name = searchParams.get("pile");
  return PILES[Object.hasOwn(PILES, name) ? name : STANDARD_PILE];
}
