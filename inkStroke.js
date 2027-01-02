// Distance of the points where the pressure of the hand changes.
const KNOT_DISTANCE_PX = 38;
// At the swell 1, the thickness changes by this share, the end can lift by this share,
// and the stroke trembles sideways by this many pixels.
const SWELL_CHANGE = 0.6;
const SWELL_LIFT = 0.8;
const SWELL_TREMBLE_PX = 0.6;

// The wobble consists of two waves of about these lengths, and a stroke that wobbles needs
// a knot at least this often to follow them.
const WOBBLE_LENGTHS_PX = [46, 19];
const WOBBLE_SHARES = [0.68, 0.32];
const WOBBLE_KNOT_PX = 10;

// One stroke of an ink pen: a slightly bowed ribbon with round ends that can have
// another width at its end than at its start.
//
// - stray: how far the ends miss `start` and `end`, in pixels
// - bow: height of the bow as a share of the length; the side is random
// - pressure: how much thinner the ends are than the middle, 0 to 1
// - swell: how much the hand presses and lifts along the stroke, 0 to 1
// - wobble: how far the stroke leaves its way to both sides, in pixels
// - rough: how far each of its borders is uneven, in pixels
// - wobbleRandom: random numbers for these two, so that the rest of the stroke stays the same
export class InkStroke {
  constructor(start, end, startWidth, endWidth, { stray, bow, pressure, swell = 0, wobble = 0, rough = 0, wobbleRandom = Math.random }) {
    this.start = start;
    this.end = end;
    this.startWidth = startWidth;
    this.endWidth = endWidth;
    this.stray = stray;
    this.bow = bow;
    this.pressure = pressure;
    this.swell = swell;
    this.wobble = wobble;
    this.rough = rough;
    this.wobbleRandom = wobbleRandom;
  }

  // Path data. Draws random numbers, so every call gives another stroke.
  toPath() {
    const miss = () => (Math.random() * 2 - 1) * this.stray;
    const length = Math.max(1e-6, Math.hypot(this.end.x - this.start.x, this.end.y - this.start.y));
    const along = { x: (this.end.x - this.start.x) / length, y: (this.end.y - this.start.y) / length };
    // Strokes miss their aim mostly along their direction; sideways, they would touch.
    const side = miss() * 0.25;
    const bow = (Math.random() * 2 - 1) * this.bow * length;
    const point = (distance, offset) => {
      const x = this.start.x + along.x * distance - along.y * offset;
      const y = this.start.y + along.y * distance + along.x * offset;
      return `${x.toFixed(2)} ${y.toFixed(2)}`;
    };

    const startHalf = (this.startWidth * (1 - this.pressure)) / 2;
    const endHalf = (this.endWidth * (1 - this.pressure)) / 2;
    // The round ends lie between start and end, too.
    const from = startHalf / 2 + miss();
    const to = length - endHalf / 2 + miss();
    if (this.swell > 0 || this.wobble > 0 || this.rough > 0) {
      return this.buildSwelling(point, { from, to, side, bow });
    }
    // Control points lie this far out so that the ribbon has its full width in the middle.
    const middleHalf = ((this.startWidth + this.endWidth) / 2) * this.pressure * (2 / 3);
    const firstHalf = (startHalf * 2 + endHalf) / 3 + middleHalf;
    const secondHalf = (startHalf + endHalf * 2) / 3 + middleHalf;
    const middle = side + bow * (4 / 3);
    const first = from + (to - from) / 3;
    const second = to - (to - from) / 3;
    return `M${point(from, side - startHalf)}`
      + `C${point(first, middle - firstHalf)} ${point(second, middle - secondHalf)} ${point(to, side - endHalf)}`
      + `Q${point(to + endHalf, side)} ${point(to, side + endHalf)}`
      + `C${point(second, middle + secondHalf)} ${point(first, middle + firstHalf)} ${point(from, side + startHalf)}`
      + `Q${point(from - startHalf, side)} ${point(from, side - startHalf)}Z`;
  }

  // The ribbon with a new thickness and a small tremble at every knot, joined smoothly.
  buildSwelling(point, { from, to, side, bow }) {
    const count = Math.max(2, Math.round((to - from) / KNOT_DISTANCE_PX));
    const change = () => (Math.random() * 2 - 1) * this.swell;
    const lift = Math.random() * this.swell * SWELL_LIFT;
    const middles = [];
    const halves = [];
    for (let knot = 0; knot <= count; knot += 1) {
      const share = knot / count;
      const fromMiddle = Math.abs(2 * share - 1);
      const width = this.startWidth + (this.endWidth - this.startWidth) * share;
      halves.push((width / 2) * (1 - this.pressure * fromMiddle ** 2) * (1 - lift * share ** 2) * (1 + change() * SWELL_CHANGE));
      middles.push(side + bow * (1 - fromMiddle ** 2) + change() * SWELL_TREMBLE_PX);
    }
    return this.buildRibbon(point, { from, to, ...this.unsettle(middles, halves, to - from) });
  }

  // Adds wobble and uneven borders to the knots: { middles, borders }, where borders are
  // the distances of both long sides from the middle.
  unsettle(middles, halves, length) {
    if (!(this.wobble > 0 || this.rough > 0)) {
      return { middles, borders: [halves, halves] };
    }
    const random = this.wobbleRandom;
    const waves = WOBBLE_LENGTHS_PX.map((wave, index) => ({
      turns: (2 * Math.PI) / (wave * (0.75 + random() * 0.5)),
      phase: random() * 2 * Math.PI,
      height: this.wobble * WOBBLE_SHARES[index] * (0.5 + random() * 0.5),
    }));
    const wobbleAt = (distance) => waves.reduce((sum, { turns, phase, height }) => sum + Math.sin(distance * turns + phase) * height, 0);
    const count = Math.max(middles.length - 1, Math.round(length / WOBBLE_KNOT_PX));
    const shares = Array.from({ length: count + 1 }, (_entry, knot) => knot / count);
    const uneven = (half) => Math.max(half * 0.3, half + (random() * 2 - 1) * this.rough);
    return {
      middles: shares.map((share) => valueAt(middles, share) + wobbleAt(share * length)),
      borders: [0, 1].map(() => shares.map((share) => uneven(valueAt(halves, share)))),
    };
  }

  // The closed outline around the knots, which lie at equal distances.
  buildRibbon(point, { from, to, middles, borders }) {
    const count = middles.length - 1;
    const step = (to - from) / count;
    // One long side of the ribbon; every piece starts and ends in the direction of the
    // line between the neighbouring knots.
    const buildSide = (sign, halves) => {
      const offsets = middles.map((middle, knot) => middle + sign * halves[knot]);
      const slope = (knot) => {
        const before = Math.max(0, knot - 1);
        const after = Math.min(count, knot + 1);
        return (offsets[after] - offsets[before]) / (after - before);
      };
      return { offsets, slope };
    };
    const first = buildSide(-1, borders[0]);
    const second = buildSide(1, borders[1]);
    const at = (knot) => from + step * knot;
    let path = `M${point(from, first.offsets[0])}`;
    for (let knot = 0; knot < count; knot += 1) {
      path += `C${point(at(knot + 1 / 3), first.offsets[knot] + first.slope(knot) / 3)}`
        + ` ${point(at(knot + 2 / 3), first.offsets[knot + 1] - first.slope(knot + 1) / 3)}`
        + ` ${point(at(knot + 1), first.offsets[knot + 1])}`;
    }
    path += `Q${point(to + borders[0][count], middles[count])} ${point(to, second.offsets[count])}`;
    for (let knot = count; knot > 0; knot -= 1) {
      path += `C${point(at(knot - 1 / 3), second.offsets[knot] - second.slope(knot) / 3)}`
        + ` ${point(at(knot - 2 / 3), second.offsets[knot - 1] + second.slope(knot - 1) / 3)}`
        + ` ${point(at(knot - 1), second.offsets[knot - 1])}`;
    }
    return `${path}Q${point(from - borders[0][0], middles[0])} ${point(from, first.offsets[0])}Z`;
  }
}

// The value at `share` of the way along a list of values at equal distances, on a smooth curve.
function valueAt(values, share) {
  const last = values.length - 1;
  const place = share * last;
  const before = Math.min(last - 1, Math.floor(place));
  const t = place - before;
  const slope = (index) => {
    const [low, high] = [Math.max(0, index - 1), Math.min(last, index + 1)];
    return (values[high] - values[low]) / (high - low);
  };
  const [a, b] = [values[before], values[before + 1]];
  return a + (b - a) * t * t * (3 - 2 * t) + slope(before) * t * (1 - t) ** 2 - slope(before + 1) * t * t * (1 - t);
}
