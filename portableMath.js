// Sine and cosine that give the same result in every browser.
//
// The language leaves the last digit of Math.sin, Math.cos and Math.pow to the
// browser. For a drawing that is invisible, but in the simulation a difference
// in the last digit grows with every collision and ends in another pile. So
// everything that feeds the simulation uses only +, -, *, / and Math.sqrt, which
// are exactly defined, or these two functions.
//
// They compute with whole numbers: a value v stands for v / 2^FRACTION_BITS.

const FRACTION_BITS = 120n;
const FRACTION_SCALE = 2 ** Number(FRACTION_BITS);
const ONE = 1n << FRACTION_BITS;

// Taylor series, from its first term on. It converges for every angle, and the
// angles of the cubes are small enough for the whole numbers to stay exact.
function sumSeries(firstTerm, firstIndex, angle) {
  const square = (angle * angle) >> FRACTION_BITS;
  let sum = 0n;
  let term = firstTerm;
  for (let index = firstIndex; term !== 0n && term !== -1n; index += 2n) {
    sum += term;
    term = -((term * square) >> FRACTION_BITS) / ((index + 1n) * (index + 2n));
  }
  return Number(sum) / FRACTION_SCALE;
}

function toFixedPoint(angle) {
  return BigInt(Math.round(angle * FRACTION_SCALE));
}

export function portableSin(angle) {
  const value = toFixedPoint(angle);
  return sumSeries(value, 1n, value);
}

export function portableCos(angle) {
  return sumSeries(ONE, 0n, toFixedPoint(angle));
}
