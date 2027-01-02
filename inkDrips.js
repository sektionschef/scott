// Drips of ink that run down from the lower edge of a dark area.

import { pointInPolygon } from "./polygon.js";

// Steeper edges hold no ink; the value is the rise relative to the length.
const MAX_RISE = 0.85;
// Drips keep away from the corners by this share of the edge.
const CORNER_SHARE = 0.06;
// Half of the width of a drip, in pixels.
const HALF_WIDTH = { min: 0.8, max: 2.8 };
// Most drips are short, few are long: the shortest as a share of the longest.
const SHORTEST_SHARE = 0.08;
const FLOOR_MARGIN_PX = 50;

// Path data of all drips on the edge from `start` to `end`, empty if it is no lower edge.
export function createDripsOnEdge(start, end, polygon, { drips, dripLength, height, random }) {
  const length = Math.hypot(end.x - start.x, end.y - start.y);
  const below = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 + 1 };
  if (length < 1 || Math.abs(end.y - start.y) / length > MAX_RISE || pointInPolygon(below, polygon)) {
    return "";
  }
  // The rest of the division decides by chance about one more drip.
  const count = Math.floor((length * drips) / 100 + random());
  let path = "";
  for (let i = 0; i < count; i += 1) {
    const share = CORNER_SHARE + random() * (1 - 2 * CORNER_SHARE);
    const top = { x: start.x + (end.x - start.x) * share, y: start.y + (end.y - start.y) * share };
    const size = random() ** 2;
    const wanted = dripLength * (SHORTEST_SHARE + (1 - SHORTEST_SHARE) * size * (0.6 + 0.4 * random()));
    // Long drips carry more ink.
    const half = HALF_WIDTH.min + (HALF_WIDTH.max - HALF_WIDTH.min) * (0.5 * size + 0.5 * random());
    path += buildDrip(top, Math.min(wanted, height - FLOOR_MARGIN_PX - top.y), half, random);
  }
  return path;
}

// One drip: wide where it leaves the edge, thin on its way, with a drop at its end.
function buildDrip({ x, y }, length, half, random) {
  if (length < 4) {
    return "";
  }
  const drop = Math.min(half * (1.5 + random() * 0.5), length / 3);
  const flare = half * 2.4;
  // It starts a little above the edge, inside the ink, and sways on its way down.
  const top = y - 3;
  const neck = top + Math.min(length * 0.4, flare * 1.6);
  const bottom = top + length;
  const shoulder = Math.max(neck, bottom - drop * 4);
  const sway = (random() * 2 - 1) * Math.min(1.6, length * 0.03);
  const at = (px, py) => `${px.toFixed(2)} ${py.toFixed(2)}`;
  return `M${at(x - flare, top)}`
    + `Q${at(x - half, top + 1)} ${at(x - half, neck)}`
    + `Q${at(x - half * 0.7 + sway, (neck + shoulder) / 2)} ${at(x - half * 0.8, shoulder)}`
    + `C${at(x - half * 0.8, bottom - drop * 2.4)} ${at(x - drop, bottom - drop * 2)} ${at(x - drop, bottom - drop)}`
    + `A${drop.toFixed(2)} ${drop.toFixed(2)} 0 0 0 ${at(x + drop, bottom - drop)}`
    + `C${at(x + drop, bottom - drop * 2)} ${at(x + half * 0.8, bottom - drop * 2.4)} ${at(x + half * 0.8, shoulder)}`
    + `Q${at(x + half * 0.7 + sway, (neck + shoulder) / 2)} ${at(x + half, neck)}`
    + `Q${at(x + half, top + 1)} ${at(x + flare, top)}Z`;
}
