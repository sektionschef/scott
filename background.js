// The paper that the drawing lies on.

import { sanitizeHexColor } from "./drawingUtils.js";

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

// `options` are those of PaperBackgroundTexture; missing entries use the standard.
export class Background {
  constructor(options = {}) {
    this.options = { ...STANDARD_PAPER, ...options };
  }

  // The cubes are filled with it, so that they look cut from the same paper.
  get color() {
    return sanitizeHexColor(this.options.paperColor, STANDARD_PAPER.paperColor);
  }

  // SVG parts for an image of this size:
  // - defs: filters of the paper
  // - paper: the sheet, below the drawing
  // - texture: grain and stains without the sheet, on top of the drawing
  toSvgParts(width, height) {
    const { defs, content } = buildPaperBackground(width, height, this.options);
    return { defs, paper: content, texture: buildPaperTextureOverlay(content, defs) };
  }
}

function buildPaperBackground(width, height, paperOptions) {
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

function stripPaperBaseLayer(paperContent = "") {
  if (typeof paperContent !== "string" || !paperContent.trim()) {
    return "";
  }
  return paperContent
    .replace(/<rect\b(?:(?!filter=)[^>])*\/?>/i, "")
    .replace(/<rect\b(?:(?!filter=)[^>])*><\/rect>/i, "");
}

function buildPaperTextureOverlay(paperContent = "", defs = "") {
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
