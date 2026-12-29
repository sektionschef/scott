// One stroke, drawn as if by hand with a pen: a closed ribbon that is slightly
// bent, whose ends miss their targets a little.
//
// - width: half the thickness of the ribbon
// - jitter: how far the ends stray from `start` and `end`
// - bend: how much the ribbon bows; the side is random
//
// The helpers for vectors and random numbers are globals from utilsSVG.js and
// gaussian.js.
export class Stroke {
  constructor(start, end, { width, jitter, bend, color }) {
    this.start = start;
    this.end = end;
    this.width = width;
    this.jitter = jitter;
    this.bend = bend;
    this.color = color;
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
    const from = (point, direction, distance) => ({
      x: point.x + distance * Math.cos(direction),
      y: point.y + distance * Math.sin(direction),
    });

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
