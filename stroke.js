// One stroke, drawn as if by hand with a pen: a closed ribbon that is slightly
// bent, whose ends miss their targets a little.
//
// - width: half the thickness of the ribbon
// - jitter: how far the ends stray from `start` and `end`
// - bend: how much the ribbon bows; the side is random
// - wholePixels: whether the corners of the ribbon keep whole pixels of distance from
//   its ends. That is the standard look, but width and bend then change in jumps, and
//   the thickness depends on the direction of the stroke. Without it, both follow
//   their values exactly.
//
// The helpers for vectors and random numbers are globals from utilsSVG.js and
// gaussian.js.
export class Stroke {
  constructor(start, end, { width, jitter, bend, color, wholePixels = true }) {
    this.start = start;
    this.end = end;
    this.width = width;
    this.jitter = jitter;
    this.bend = bend;
    this.color = color;
    this.wholePixels = wholePixels;
  }

  // Draws random numbers, so every call gives another stroke.
  toSvg() {
    const bend = Math.abs(this.bend) * (Math.random() < 0.5 ? -1 : 1);
    const angle = angleBetweenPoints(this.start, this.end);
    const controlLength = vectorLength(vectorSub(this.start, this.end)) / 6;
    const start = jitterPoint(this.start, this.jitter);
    const end = jitterPoint(this.end, this.jitter);
    // These numbers are not used, but every later stroke depends on how many were
    // drawn. Without this loop, the image of every hash changes.
    for (let i = 0; i < 4; i += 1) {
      gaussianRand();
    }
    // vectorFromAngle rounds to whole pixels.
    const offset = this.wholePixels
      ? vectorFromAngle
      : (direction, distance) => ({ x: distance * Math.cos(direction), y: distance * Math.sin(direction) });
    const from = (point, direction, distance) => vectorAdd(point, offset(direction, distance));

    // Corners of the ribbon: A and D at the start, B and C at the end.
    const A = from(start, angle - Math.PI * 0.70, this.width);
    const B = from(end, angle + Math.PI * 1.1, this.width);
    const C = from(end, angle - Math.PI * 1.1, this.width);
    const D = from(start, angle + Math.PI * 0.80, this.width);

    // Control points; cAB belongs to A on the curve from A to B.
    const cAB = from(A, angle - Math.PI * bend, controlLength);
    const cBA = from(B, angle - Math.PI + Math.PI * bend, controlLength);
    const cCD = from(C, angle - Math.PI + Math.PI * bend, controlLength);
    const cDC = from(D, angle - Math.PI * bend, controlLength);
    const cBC = from(B, angle - Math.PI * 0.04, 1);
    const cCB = from(C, angle + Math.PI * 0.04, 1);
    const cDA = from(D, angle - Math.PI * 0.82, 1);
    const cAD = from(A, angle + Math.PI * 0.82, 1);

    const xy = (point) => `${point.x.toFixed(2)} ${point.y.toFixed(2)}`;
    const curve = (control1, control2, end) => `C${xy(control1)},${xy(control2)},${xy(end)}`;
    const d = `M${xy(A)} ${curve(cAB, cBA, B)} ${curve(cBC, cCB, C)} ${curve(cCD, cDC, D)} ${curve(cDA, cAD, A)} Z`;
    return `<path d="${d}" fill="${this.color}" stroke="none" />`;
  }
}
