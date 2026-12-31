// Bends the drawing a little, so that cubes lose their perfect shape. The whole picture is
// bent like a sheet of rubber: sides, strokes and shadows that touch still fit together.

// Distance of the bends in pixels and their share of the strength. The long ones move the
// corners of a cube against each other, the short ones make its edges uneven.
const WAVES = [{ size: 210, share: 1 }, { size: 64, share: 0.22 }];
// Straight edges need this many points to bend.
const STEP_PX = 12;

// Returns a function that moves a point { x, y } by up to about `strength` pixels.
export function createWarp(strength, seed) {
  return ({ x, y }) => {
    const shift = (axis) => WAVES.reduce((sum, { size, share }, index) => (
      sum + share * strength * smoothNoise(x / size, y / size, seed * 8 + index * 2 + axis)
    ), 0);
    return { x: x + shift(0), y: y + shift(1) };
  };
}

// The outline of an area after `warp`.
export function warpRing(ring, warp) {
  return ring.flatMap((start, index) => {
    const end = ring[(index + 1) % ring.length];
    const count = Math.max(1, Math.ceil(Math.hypot(end.x - start.x, end.y - start.y) / STEP_PX));
    return Array.from({ length: count }, (_, step) => warp({
      x: start.x + ((end.x - start.x) * step) / count,
      y: start.y + ((end.y - start.y) * step) / count,
    }));
  });
}

// Between -1 and 1, with random values at whole numbers and smooth ways between them.
function smoothNoise(x, y, seed) {
  const [column, row] = [Math.floor(x), Math.floor(y)];
  const ease = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  const [u, v] = [ease(x - column), ease(y - row)];
  const mix = (a, b, share) => a + (b - a) * share;
  return mix(
    mix(latticeValue(column, row, seed), latticeValue(column + 1, row, seed), u),
    mix(latticeValue(column, row + 1, seed), latticeValue(column + 1, row + 1, seed), u),
    v,
  );
}

// Whole numbers only, so that every browser gives the same value.
function latticeValue(column, row, seed) {
  let bits = Math.imul(column, 374761393) ^ Math.imul(row, 668265263) ^ Math.imul(seed + 1, 1274126177);
  bits = Math.imul(bits ^ (bits >>> 15), 2246822519);
  bits = Math.imul(bits ^ (bits >>> 13), 3266489917);
  return ((bits ^ (bits >>> 16)) >>> 0) / 2147483648 - 1;
}
