// One stroke of an ink pen: a slightly bowed ribbon with round ends that can have
// another width at its end than at its start.
//
// - stray: how far the ends miss `start` and `end`, in pixels
// - bow: height of the bow as a share of the length; the side is random
// - pressure: how much thinner the ends are than the middle, 0 to 1
export class InkStroke {
  constructor(start, end, startWidth, endWidth, { stray, bow, pressure }) {
    this.start = start;
    this.end = end;
    this.startWidth = startWidth;
    this.endWidth = endWidth;
    this.stray = stray;
    this.bow = bow;
    this.pressure = pressure;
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
}
