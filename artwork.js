// The finished drawing: puts paper, drop shadows, cube sides and frame in order
// and writes them as SVG. Every image of the piece (collector view, studio
// sketch and all exports) comes from this one class.

import { Background } from "./background.js";
import {
  assignToneLevels,
  createDefaultBrightnessProfile,
  defaultShadowHatching,
  hatchingSettings,
  STANDARD_HATCHING,
  TONE_LEVELS,
} from "./hatchingRules.js";
import { createLooseness } from "./focus.js";
import { createInkValues, focusSettings, inkShadowSettings, inkSideSettings } from "./inkRules.js";
import { InkEffect, NO_INK_EFFECT } from "./inkEffects.js";
import { measure } from "./timings.js";
import { createMulberry32, pointsToSvgString, sanitizeHexColor, withSeededMathRandom } from "./drawingUtils.js";

// Width of the white frame around the picture.
export const FRAME_WIDTH_PX = 36;
export const EXPORT_FRAME_COLOR = "#f2f2f2";
export const EXPORT_BACKGROUND_COLOR = "#121212";

// Shadows are flat dark areas, so that they stand apart from the hatched sides.
// The style "color" fills them green on the floor and red on cubes, "hatch"
// hatches them like sides, "strokes" draws them with the strokes of the ink looks.
export const SHADOW_STYLES = ["dark", "color", "hatch", "strokes"];
// The classic hatching has no ink values of its own for the style "strokes".
const DEFAULT_SHADOW_LOOK = "lines";
const SHADOW_FILLS = {
  // Opaque enough to be darker than the darkest side, even on the lightest one.
  dark: { floor: "#141414", cube: "#141414", opacity: 0.85 },
  color: { floor: "#1f8a4c", cube: "#c22f2a", opacity: 0.55 },
};
// Outline of the sides in the face style "flat".
const FLAT_OUTLINE = { color: "#151515", opacity: 0.36, width: 0.85 };

// `look` holds everything that can be tuned; missing entries use the standard:
// - hatching: strokes and circles, including `hatchSeed`
// - brightnessProfile: hatch mode, spacing and colour per tone level
// - paper: options of Background
// - appearance: frame, background and noise
// - ink: values of an ink look (see inkRules.js), null for the classic hatching
// - inkEffect: name of an entry of INK_EFFECTS, what the liquid ink does on the paper;
//   the classic hatching has none
// - inkSeed: where it does so, a whole number
// - shadowStyle: one of SHADOW_STYLES; without it, "strokes" for an ink look, else "dark"
// - faceStyle: "hatched", or "flat" for plain sides with an outline
// - sides: hatching of single shadows, by the ids of their areas
//
// A `drawing` is what Scene.capture() hands over: { width, height, faces, shadows },
// where faces and shadows are lists of Area, with the farthest side first.
//
// All randomness starts at `hatchSeed` on every call, so the same drawing with
// the same look always gives the same SVG.
export class Artwork {
  constructor(look = {}) {
    this.hatching = { ...STANDARD_HATCHING, ...look.hatching };
    this.brightnessProfile = look.brightnessProfile || createDefaultBrightnessProfile();
    this.background = new Background(look.paper);
    this.appearance = { ...look.appearance };
    this.ink = look.ink || null;
    this.inkEffect = new InkEffect(this.ink ? look.inkEffect : NO_INK_EFFECT, look.inkSeed);
    this.shadowStyle = look.shadowStyle || (this.ink ? "strokes" : "dark");
    this.faceStyle = look.faceStyle || "hatched";
    this.sideById = new Map((look.sides || []).map((side) => [side.id, side]));
  }

  // The complete SVG file as text.
  toSvg(drawing) {
    const svgNode = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    this.drawInto(svgNode, drawing);
    return measure("svg output", () => new XMLSerializer().serializeToString(svgNode));
  }

  // Draws into an <svg> element of the page. With `selection`, which is
  // { selectedId, onSelect }, sides can be clicked and the selected one is
  // outlined; only the studio needs that.
  drawInto(svgNode, drawing, selection = null) {
    const { width, height } = drawing;
    svgNode.setAttribute("viewBox", `0 0 ${width} ${height}`);
    svgNode.setAttribute("width", String(width));
    svgNode.setAttribute("height", String(height));
    const content = withSeededMathRandom(this.hatching.hatchSeed, () => this.buildContent(drawing, selection));
    measure("svg output", () => {
      svgNode.innerHTML = content;
    });

    if (selection) {
      svgNode.querySelectorAll("[data-face-hit='1']").forEach((node) => {
        node.addEventListener("click", () => selection.onSelect(node.getAttribute("data-face-id")));
      });
    }
  }

  // Drawing order: background, paper, floor shadows, sides from far to near with
  // their shadows, paper texture, noise, frame.
  buildContent(drawing, selection) {
    const { width, height, faces, shadows } = drawing;
    const background = measure("background", () => this.background.toSvgParts(width, height));
    const frame = buildSvgFrameParts(width, height, "artworkFrame", this.appearance);
    const noise = buildSvgNoiseLayer(width, height, "artwork", this.appearance);
    const levelBySide = assignToneLevels(faces, this.ink?.inkTones);
    const loosenessOf = this.ink?.inkFocus > 0 ? createLooseness(drawing, levelBySide) : null;
    // The wobble has its own random numbers, so that it changes no stroke otherwise.
    const wobbleRandom = createMulberry32(this.hatching.hatchSeed);
    const areas = measure("hatching", () => orderAreas(faces, shadows)
      .map((area) => area.toSvg(this.lookOf(area, levelBySide, loosenessOf, wobbleRandom), buildSelectionOverlay(area, selection)))
      .join(""));

    const darkest = (this.ink?.levels.length ?? TONE_LEVELS.length) - 1;
    const inked = this.inkEffect.apply(background.paper + areas, {
      width,
      height,
      areas: [...faces, ...shadows],
      isDark: (area) => area.layer === "shadow" || levelBySide.get(area) === darkest,
    });

    return `<defs>${background.defs}${inked.defs}${frame.defs}${noise.defs}</defs>${frame.background}${frame.before}`
      + `<g id="paperAgedArtwork">${inked.content}${background.texture}</g>`
      + `${noise.content}${frame.after}${frame.overlay}`;
  }

  lookOf(area, levelBySide, loosenessOf, wobbleRandom) {
    const look = area.layer === "shadow" ? this.shadowLook(area, levelBySide) : this.sideLook(levelBySide.get(area));
    if (!look.ink) {
      return look;
    }
    const ink = loosenessOf ? focusSettings(look.ink, this.ink.inkFocus, loosenessOf(area)) : look.ink;
    return { ...look, ink: { ...ink, wobbleRandom } };
  }

  sideLook(level) {
    const fill = { color: this.background.color, opacity: 1 };
    if (this.faceStyle === "flat") {
      return { fill, outline: FLAT_OUTLINE };
    }
    if (this.ink) {
      return { fill, ink: inkSideSettings(this.ink, this.ink.levels[level]) };
    }
    const row = { ...this.brightnessProfile.bins[level], edges: TONE_LEVELS[level].edges };
    return { fill, hatching: hatchingSettings(row, this.hatching) };
  }

  shadowLook(shadow, levelBySide) {
    if (this.shadowStyle === "strokes") {
      const side = [...levelBySide.keys()].find((face) => face.liesOnSameSurface(shadow));
      return { ink: inkShadowSettings(this.ink || createInkValues(DEFAULT_SHADOW_LOOK), side ? levelBySide.get(side) : null) };
    }
    if (this.shadowStyle !== "hatch") {
      const fills = SHADOW_FILLS[this.shadowStyle];
      return { fill: { color: fills[shadow.target.kind], opacity: fills.opacity } };
    }
    const row = this.sideById.get(shadow.id) || defaultShadowHatching(shadow);
    return { hatching: hatchingSettings(row, this.hatching) };
  }
}

// Floor shadows first, then the sides from far to near, each with its shadows.
function orderAreas(faces, shadows) {
  const ordered = shadows.filter((shadow) => shadow.target.kind === "floor");
  faces.forEach((side, index) => {
    ordered.push(side);
    // A side can consist of several visible pieces. Its shadows follow the last
    // one, so that they lie on the side and nearer cubes still cover them.
    const next = faces[index + 1];
    if (!next || !next.liesOnSameSurface(side)) {
      ordered.push(...shadows.filter((shadow) => shadow.liesOnSameSurface(side)));
    }
  });
  return ordered;
}

// Outline of the selected side and an invisible click target.
function buildSelectionOverlay({ id, polygon }, selection) {
  if (!selection) {
    return "";
  }
  const points = pointsToSvgString(polygon);
  const isSelected = selection.selectedId === id;
  return `<polygon points="${points}" fill="none" stroke="${isSelected ? "#d6a65f" : "none"}" stroke-width="${isSelected ? "2.2" : "0"}" pointer-events="none" /><polygon points="${points}" fill="rgba(0,0,0,0.001)" stroke="none" data-face-hit="1" data-face-id="${id}" style="cursor:pointer;" />`;
}

function buildSvgNoiseLayer(width, height, idPrefix, visualOptions = {}) {
  const enabled = Boolean(visualOptions.noiseEnabled);
  if (!enabled) {
    return {
      defs: "",
      content: "",
    };
  }
  const opacity = Math.min(0.6, Math.max(0, Number(visualOptions.noiseOpacity ?? 0.06)));
  const frequency = Math.min(3, Math.max(0.05, Number(visualOptions.noiseFrequency ?? 0.9)));
  const octaves = Math.min(5, Math.max(1, Math.round(Number(visualOptions.noiseOctaves ?? 2))));
  const seed = Math.min(9999, Math.max(1, Math.round(Number(visualOptions.noiseSeed ?? 17))));
  const filterId = `${idPrefix}SvgNoiseFilter`;
  return {
    defs: `<filter id="${filterId}" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="${frequency.toFixed(3)}" numOctaves="${octaves}" seed="${seed}" result="n" /><feColorMatrix in="n" type="saturate" values="0" result="g" /></filter>`,
    content: `<rect x="0" y="0" width="${width}" height="${height}" filter="url(#${filterId})" opacity="${opacity.toFixed(3)}" pointer-events="none" />`,
  };
}

export function buildSvgFrameParts(width, height, idPrefix = "exportFrame", visualOptions = {}) {
  const frameColor = sanitizeHexColor(visualOptions.frameColor, EXPORT_FRAME_COLOR);
  const backgroundColor = sanitizeHexColor(visualOptions.backgroundColor, EXPORT_BACKGROUND_COLOR);
  const frame = Math.max(0, Math.min(FRAME_WIDTH_PX, Math.floor(Math.min(width, height) * 0.12)));
  if (frame <= 0 || width <= 2 || height <= 2) {
    return {
      defs: "",
      background: `<rect x="0" y="0" width="${width}" height="${height}" fill="${backgroundColor}" />`,
      before: "",
      after: "",
      overlay: "",
    };
  }
  const innerWidth = Math.max(1, width - frame * 2);
  const innerHeight = Math.max(1, height - frame * 2);
  const clipId = `${idPrefix}InnerClip`;
  return {
    defs: `<clipPath id="${clipId}"><rect x="${frame}" y="${frame}" width="${innerWidth}" height="${innerHeight}" /></clipPath>`,
    background: `<rect x="0" y="0" width="${width}" height="${height}" fill="${backgroundColor}" />`,
    before: `<g id="framedArtwork" clip-path="url(#${clipId})">`,
    after: "</g>",
    overlay: `<g id="canvasFrame" pointer-events="none"><rect x="0" y="0" width="${width}" height="${height}" fill="none" stroke="${frameColor}" stroke-width="${frame * 2}" /><rect x="${frame + 0.5}" y="${frame + 0.5}" width="${Math.max(0, innerWidth - 1)}" height="${Math.max(0, innerHeight - 1)}" fill="none" stroke="rgba(25,30,36,0.11)" stroke-width="1" /></g>`,
  };
}
