// Small helpers shared by the drawing modules: seeded randomness, colours and
// SVG point lists.

const HATCH_SEED_MIN = 1;
const HATCH_SEED_MAX = 2147483646;

export function sanitizeIntegerSeed(value, fallback = HATCH_SEED_MIN) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    return fallback;
  }
  return Math.min(HATCH_SEED_MAX, Math.max(HATCH_SEED_MIN, Math.round(numeric)));
}

export function createMulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state += 0x6D2B79F5;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Runs `callback` with a generator that starts at `seed`, so that the same input
// always gives the same drawing. The helpers in utilsSVG.js and gaussian.js draw
// from Math.random, therefore it is replaced for the duration of the call.
export function withSeededMathRandom(seed, callback) {
  const originalRandom = Math.random;
  Math.random = createMulberry32(sanitizeIntegerSeed(seed));
  try {
    return callback();
  } finally {
    Math.random = originalRandom;
  }
}

export function clamp01(value) {
  return Math.min(1, Math.max(0, value));
}

export function sanitizeHexColor(value, fallback) {
  if (typeof value !== "string") {
    return fallback;
  }
  const normalized = value.trim();
  return /^#([0-9a-fA-F]{6})$/.test(normalized) ? normalized : fallback;
}

export function sanitizeSvgColor(value, fallback) {
  if (typeof value !== "string") {
    return fallback;
  }
  const normalized = value.trim();
  if (!normalized) {
    return fallback;
  }
  if (/^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(normalized)) {
    return normalized;
  }
  const rgbMatch = normalized.match(/^rgba?\(([^)]+)\)$/i);
  if (!rgbMatch) {
    return fallback;
  }
  const parts = rgbMatch[1].split(",").map((part) => part.trim());
  if (parts.length !== 3 && parts.length !== 4) {
    return fallback;
  }
  const r = Number(parts[0]);
  const g = Number(parts[1]);
  const b = Number(parts[2]);
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
    return fallback;
  }
  const red = Math.round(Math.min(255, Math.max(0, r)));
  const green = Math.round(Math.min(255, Math.max(0, g)));
  const blue = Math.round(Math.min(255, Math.max(0, b)));
  if (parts.length === 4) {
    const alpha = Number(parts[3]);
    if (!Number.isFinite(alpha)) {
      return fallback;
    }
    const a = Math.min(1, Math.max(0, alpha));
    return `rgba(${red}, ${green}, ${blue}, ${Number(a.toFixed(3))})`;
  }
  return `rgb(${red}, ${green}, ${blue})`;
}

export function grayHexFromTone(tone) {
  const value = Math.round(clamp01(tone) * 255);
  const hex = value.toString(16).padStart(2, "0");
  return `#${hex}${hex}${hex}`;
}

export function pointsToSvgString(points) {
  return points.map((point) => `${point.x.toFixed(2)},${point.y.toFixed(2)}`).join(" ");
}
