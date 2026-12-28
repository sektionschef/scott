// The finished drawing: puts paper, drop shadows, cube sides and frame in order
// and writes them as SVG. Every image of the piece (collector view, studio
// sketch and all exports) comes from this one class.

import {
  buildFaceBrightnessNormalization,
  createDefaultBrightnessProfile,
  defaultShadowHatching,
  hatchingSettingsForArea,
  STANDARD_HATCHING,
} from "./hatchingRules.js";
import { pointsToSvgString, sanitizeHexColor, sanitizeSvgColor, withSeededMathRandom } from "./drawingUtils.js";

const EXPORT_FRAME_PX = 36;
export const EXPORT_FRAME_COLOR = "#f2f2f2";
export const EXPORT_BACKGROUND_COLOR = "#121212";
const EXPORT_CUBE_FILL_COLOR = "rgba(217, 217, 217, 1)";

// Standard paper look. Width and height are replaced by the actual frame size.
export const STANDARD_PAPER = {
  width: 1920,
  height: 1047,
  paperColor: "#f2f0e9",
  seedA: 398,
  seedB: 253,
  grainFreq: 2.2,
  grainOpacity: 0.73,
  stainFreq: 0.024,
  stainOpacity: 0.11,
  stainBlobFreq: 0.014,
  stainBlobOpacity: 0.04,
  stainBlobBlur: 9.2,
  stainMixMode: "overlay",
  softBlur: 0.4,
  contrast: 1.16,
};

// Shadows are flat dark areas, so that they stand apart from the hatched sides.
// The style "color" fills them green on the floor and red on cubes, "hatch"
// hatches them.
export const SHADOW_STYLES = ["dark", "color", "hatch"];
const SHADOW_FILL_OPACITY = 0.55;
const SHADOW_FILLS = {
  dark: { floor: "#141414", cube: "#141414" },
  color: { floor: "#1f8a4c", cube: "#c22f2a" },
};
// Outline of the sides in the face style "flat".
const FLAT_OUTLINE = { color: "#151515", opacity: 0.36, width: 0.85 };

// `look` holds everything that can be tuned; missing entries use the standard:
// - hatching: strokes and circles, including `hatchSeed`
// - brightnessProfile: hatch mode, spacing and colour per brightness range
// - paper: options of PaperBackgroundTexture
// - appearance: frame, background and noise
// - shadowStyle: one of SHADOW_STYLES
// - faceStyle: "hatched", or "flat" for plain sides with an outline
// - sides: hatching of single shadows, by the ids of their areas
//
// A `drawing` is what the scene hands over: { width, height, faces, shadows },
// where faces and shadows are lists of Area, with the farthest side first.
//
// All randomness starts at `hatchSeed` on every call, so the same drawing with
// the same look always gives the same SVG.
export class Artwork {
  constructor(look = {}) {
    this.hatching = { ...STANDARD_HATCHING, ...look.hatching };
    this.brightnessProfile = look.brightnessProfile || createDefaultBrightnessProfile();
    this.paper = { ...STANDARD_PAPER, ...look.paper };
    this.appearance = { ...look.appearance };
    this.shadowStyle = look.shadowStyle || "dark";
    this.faceStyle = look.faceStyle || "hatched";
    this.sideById = new Map((look.sides || []).map((side) => [side.id, side]));
  }

  // The complete SVG file as text.
  toSvg(drawing) {
    const svgNode = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    this.drawInto(svgNode, drawing);
    return new XMLSerializer().serializeToString(svgNode);
  }

  // Draws into an <svg> element of the page. With `selection`, which is
  // { selectedId, onSelect }, sides can be clicked and the selected one is
  // outlined; only the studio needs that.
  drawInto(svgNode, drawing, selection = null) {
    const { width, height } = drawing;
    svgNode.setAttribute("viewBox", `0 0 ${width} ${height}`);
    svgNode.setAttribute("width", String(width));
    svgNode.setAttribute("height", String(height));
    svgNode.innerHTML = withSeededMathRandom(this.hatching.hatchSeed, () => this.buildContent(drawing, selection));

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
    const paper = buildPaperBackground(width, height, this.paper);
    const paperTexture = buildPaperTextureOverlay(paper.content, paper.defs);
    const frame = buildSvgFrameParts(width, height, "artworkFrame", this.appearance);
    const noise = buildSvgNoiseLayer(width, height, "artwork", this.appearance);
    const normalization = buildFaceBrightnessNormalization(faces);
    const areas = orderAreas(faces, shadows)
      .map((area) => area.toSvg(this.lookOf(area, normalization), buildSelectionOverlay(area, selection)))
      .join("");

    return `<defs>${paper.defs}${frame.defs}${noise.defs}</defs>${frame.background}${frame.before}`
      + `<g id="paperAgedArtwork">${paper.content}${areas}${paperTexture}</g>`
      + `${noise.content}${frame.after}${frame.overlay}`;
  }

  lookOf(area, normalization) {
    return area.layer === "shadow" ? this.shadowLook(area) : this.sideLook(area, normalization);
  }

  sideLook(side, normalization) {
    const fill = { color: resolveCubeFillColorFromPaper(this.paper), opacity: 1 };
    if (this.faceStyle === "flat") {
      return { fill, outline: FLAT_OUTLINE };
    }
    return { fill, hatching: hatchingSettingsForArea(side, this.hatching, { normalization, profile: this.brightnessProfile }) };
  }

  shadowLook(shadow) {
    if (this.shadowStyle !== "hatch") {
      return { fill: { color: SHADOW_FILLS[this.shadowStyle][shadow.target.kind], opacity: SHADOW_FILL_OPACITY } };
    }
    const override = this.sideById.get(shadow.id) || defaultShadowHatching(shadow);
    return { hatching: hatchingSettingsForArea(shadow, this.hatching, { override, profile: this.brightnessProfile }) };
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

function buildSvgFrameParts(width, height, idPrefix = "exportFrame", visualOptions = {}) {
  const frameColor = sanitizeHexColor(visualOptions.frameColor, EXPORT_FRAME_COLOR);
  const backgroundColor = sanitizeHexColor(visualOptions.backgroundColor, EXPORT_BACKGROUND_COLOR);
  const frame = Math.max(0, Math.min(EXPORT_FRAME_PX, Math.floor(Math.min(width, height) * 0.12)));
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

export function buildPaperBackground(width, height, paperOptions) {
  const fallback = {
    defs: "",
    content: `<rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff" />`,
  };
  if (typeof window === "undefined" || typeof window.PaperBackgroundTexture !== "function") {
    return fallback;
  }
  try {
    const tempSvg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const texture = new window.PaperBackgroundTexture(tempSvg, {
      ...(paperOptions || {}),
      width,
      height,
    });
    texture.render();
    const defsNode = tempSvg.querySelector("defs");
    const rootGroup = tempSvg.querySelector("#paperTextureRoot");
    if (!rootGroup) {
      return fallback;
    }
    return {
      defs: defsNode ? defsNode.innerHTML : "",
      content: rootGroup.outerHTML,
    };
  } catch (_error) {
    return fallback;
  }
}

export function resolvePaperColor(paperOptions, fallback = "#d8d6ce") {
  return sanitizeHexColor(paperOptions?.paperColor, fallback);
}

function resolveCubeFillColorFromPaper(paperOptions, fallback = EXPORT_CUBE_FILL_COLOR) {
  const paperColor = resolvePaperColor(paperOptions, "");
  if (paperColor) {
    return paperColor;
  }
  return sanitizeSvgColor(fallback, "#d8d6ce");
}

function stripPaperBaseLayer(paperContent = "") {
  if (typeof paperContent !== "string" || !paperContent.trim()) {
    return "";
  }
  return paperContent
    .replace(/<rect\b(?:(?!filter=)[^>])*\/?>/i, "")
    .replace(/<rect\b(?:(?!filter=)[^>])*><\/rect>/i, "");
}

export function buildPaperTextureOverlay(paperContent = "", defs = "") {
  const textureOnlyContent = stripPaperBaseLayer(paperContent);
  if (!textureOnlyContent.trim()) {
    return "";
  }
  const hasDirtyFilter = typeof defs === "string" && defs.includes("id=\"paperDirtyObjectFilter\"");
  const overlayContent = textureOnlyContent.replace("id=\"paperTextureRoot\"", "id=\"paperTextureOverlayContent\"");
  const directPass = `<g opacity="0.82">${overlayContent}</g>`;
  const filteredPass = hasDirtyFilter
    ? `<g opacity="0.9" filter="url(#paperDirtyObjectFilter)">${overlayContent}</g>`
    : "";
  return `<g id="paperTextureOverlay" pointer-events="none">${directPass}${filteredPass}</g>`;
}
