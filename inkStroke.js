// Distance of the points where the pressure of the hand changes.
const KNOT_DISTANCE_PX = 38;
// At the swell 1, the thickness changes by this share, the end can lift by this share,
// and the stroke trembles sideways by this many pixels.
const SWELL_CHANGE = 0.6;
const SWELL_LIFT = 0.8;
const SWELL_TREMBLE_PX = 0.6;

// One stroke of an ink pen: a slightly bowed ribbon with round ends that can have
// another width at its end than at its start.
//
// - stray: how far the ends miss `start` and `end`, in pixels
// - bow: height of the bow as a share of the length; the side is random
// - pressure: how much thinner the ends are than the middle, 0 to 1
// - swell: how much the hand presses and lifts along the stroke, 0 to 1
// - warp: moves every point of the finished stroke (see warp.js), or null
export class InkStroke {
  constructor(start, end, startWidth, endWidth, { stray, bow, pressure, swell = 0, warp = null }) {
    this.start = start;
    this.end = end;
    this.startWidth = startWidth;
    this.endWidth = endWidth;
    this.stray = stray;
    this.bow = bow;
    this.pressure = pressure;
    this.swell = swell;
    this.warp = warp;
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
      const flat = {
        x: this.start.x + along.x * distance - along.y * offset,
        y: this.start.y + along.y * distance + along.x * offset,
      };
      const { x, y } = this.warp ? this.warp(flat) : flat;
      return `${x.toFixed(2)} ${y.toFixed(2)}`;
    };

    const startHalf = (this.startWidth * (1 - this.pressure)) / 2;
    const endHalf = (this.endWidth * (1 - this.pressure)) / 2;
    // The round ends lie between start and end, too.
    const from = startHalf / 2 + miss();
    const to = length - endHalf / 2 + miss();
    if (this.swell > 0) {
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
    const step = (to - from) / count;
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
    // One long side of the ribbon; every piece starts and ends in the direction of the
    // line between the neighbouring knots.
    const buildSide = (sign) => {
      const offsets = middles.map((middle, knot) => middle + sign * halves[knot]);
      const slope = (knot) => {
        const before = Math.max(0, knot - 1);
        const after = Math.min(count, knot + 1);
        return (offsets[after] - offsets[before]) / (after - before);
      };
      return { offsets, slope };
    };
    const first = buildSide(-1);
    const second = buildSide(1);
    const at = (knot) => from + step * knot;
    let path = `M${point(from, first.offsets[0])}`;
    for (let knot = 0; knot < count; knot += 1) {
      path += `C${point(at(knot + 1 / 3), first.offsets[knot] + first.slope(knot) / 3)}`
        + ` ${point(at(knot + 2 / 3), first.offsets[knot + 1] - first.slope(knot + 1) / 3)}`
        + ` ${point(at(knot + 1), first.offsets[knot + 1])}`;
    }
    path += `Q${point(to + halves[count], middles[count])} ${point(to, second.offsets[count])}`;
    for (let knot = count; knot > 0; knot -= 1) {
      path += `C${point(at(knot - 1 / 3), second.offsets[knot] - second.slope(knot) / 3)}`
        + ` ${point(at(knot - 2 / 3), second.offsets[knot - 1] + second.slope(knot - 1) / 3)}`
        + ` ${point(at(knot - 1), second.offsets[knot - 1])}`;
    }
    return `${path}Q${point(from - halves[0], middles[0])} ${point(from, first.offsets[0])}Z`;
  }
}
