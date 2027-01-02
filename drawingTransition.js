// Turns the live view of the settled pile into the finished drawing. The strokes grow
// one by one over the shaded model, and its shading recedes into the paper under them.
//
// This is only the way from one picture to the other: it reads the finished SVG and never
// changes it. The strokes are not animated one by one, which would be slow on a phone.
// Two pictures are made once, before the first frame: the ink of the drawing, and a map
// that says for every pixel when its stroke arrives and when the shading leaves. A small
// program on the graphics card then only compares the map with the time.

import * as THREE from "./vendor/three/three.module.js";
import { clamp01, createMulberry32 } from "./drawingUtils.js";

// Order in which the strokes appear:
// - cubes: one cube after another, in the order in which they fell
// - light: shadows and dark sides first, the sides in the light last
// - spread: outwards from the cube that fell last, like ink on wet paper
export const TRANSITION_ORDERS = ["cubes", "light", "spread"];

// - order: one of TRANSITION_ORDERS
// - seconds: length of the whole transition
// - overlap: how much of the drawing is in work at the same time, 0 to 1
// - strokeSeconds: how long it takes to draw one stroke
// - fadeSeconds: how long the shading needs to recede at one place
export const STANDARD_TRANSITION = { order: "cubes", seconds: 6, overlap: 0.35, strokeSeconds: 0.45, fadeSeconds: 1.6 };

// The ink is painted at the size of the screen, within these limits. 1 is the size of the
// drawing.
const INK_SCALE = { min: 1, max: 1.5 };
// The map also covers the soft borders of the strokes.
const MAP_MARGIN_PX = 1.6;
// How irregular the front of the order "spread" is, as a share of its way.
const FRONT_WOBBLE = 0.16;

const VERTEX_SHADER = `
  varying vec2 place;
  void main() {
    place = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }`;

// The ink darkens what lies under it. So a stroke has no light border while the shading
// is still there, and the result is exactly the drawing when the shading has gone.
const FRAGMENT_SHADER = `
  uniform sampler2D model;
  uniform sampler2D ink;
  uniform sampler2D timeMap;
  uniform vec3 paper;
  uniform vec2 size;
  uniform float time;
  uniform float fade;
  varying vec2 place;

  float random(vec2 cell) {
    return fract(sin(dot(cell, vec2(127.1, 311.7))) * 43758.5453);
  }

  float noise(vec2 point) {
    vec2 cell = floor(point);
    vec2 part = smoothstep(0.0, 1.0, point - cell);
    return mix(
      mix(random(cell), random(cell + vec2(1.0, 0.0)), part.x),
      mix(random(cell + vec2(0.0, 1.0)), random(cell + vec2(1.0, 1.0)), part.x),
      part.y);
  }

  void main() {
    vec2 times = texture2D(timeMap, place).rg;
    vec2 point = place * size / 100.0;
    float patches = 0.4 * noise(point * 3.0) + 0.3 * noise(point * 14.0) + 0.3 * noise(point * 60.0);
    // The shading recedes in patches, and is gone everywhere at the end.
    float leavesAt = min(times.g + (patches - 0.5) * fade, 1.0 - fade);
    float receded = smoothstep(leavesAt, leavesAt + fade, time);
    float drawn = smoothstep(times.r - 0.004, times.r + 0.008, time);
    vec3 ground = mix(texture2D(model, place).rgb, paper, receded);
    vec3 stroke = min(texture2D(ink, place).rgb / paper, 1.0);
    gl_FragColor = vec4(ground * mix(vec3(1.0), stroke, drawn), 1.0);
  }`;

export class DrawingTransition {
  // `renderer` shows the model and then the transition, `scene` is the Scene with the
  // settled pile in the view of the drawing, and `drawing` is what it captured for `svg`.
  constructor({ renderer, scene, drawing, svg, paperColor, settings = {} }) {
    this.renderer = renderer;
    this.scene = scene;
    this.drawing = drawing;
    this.svg = new DOMParser().parseFromString(svg, "image/svg+xml").documentElement;
    this.paperColor = paperColor;
    this.settings = { ...STANDARD_TRANSITION, ...settings };
  }

  // Makes the pictures. They need the view of the scene as it is now.
  async prepare() {
    const model = this.paintModel();
    const ink = await this.paintInk();
    this.uniforms = {
      model: { value: createTexture(model) },
      ink: { value: createTexture(ink) },
      timeMap: { value: createTexture(this.paintTimeMap()) },
      paper: { value: new THREE.Vector3(...[1, 3, 5].map((start) => parseInt(this.paperColor.slice(start, start + 2), 16) / 255)) },
      size: { value: new THREE.Vector2(this.drawing.width, this.drawing.height) },
      time: { value: 0 },
      fade: { value: this.fadeShare },
    };
    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      depthTest: false,
      depthWrite: false,
    });
    this.sheet = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
    this.sheet.frustumCulled = false;
    this.camera = new THREE.Camera();
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(ink.width, ink.height, false);
    this.show(0);
  }

  get fadeShare() {
    return Math.min(0.6, this.settings.fadeSeconds / this.settings.seconds);
  }

  // `time` runs from 0, the model, to 1, the drawing.
  show(time) {
    this.uniforms.time.value = time;
    this.renderer.render(this.sheet, this.camera);
  }

  // Shows the whole transition. The promise is fulfilled after its last picture.
  play() {
    return new Promise((resolve) => {
      let time = 0;
      let previous = null;
      const showFrame = (now) => {
        // A tab in the background does not miss the transition.
        time = Math.min(1, time + Math.min(100, now - (previous ?? now)) / 1000 / this.settings.seconds);
        previous = now;
        this.show(time);
        if (time < 1 && !this.isStopped) {
          window.requestAnimationFrame(showFrame);
        } else {
          resolve();
        }
      };
      window.requestAnimationFrame(showFrame);
    });
  }

  stop() {
    this.isStopped = true;
  }

  dispose() {
    this.stop();
    if (this.material) {
      [this.uniforms.model, this.uniforms.ink, this.uniforms.timeMap].forEach(({ value }) => value.dispose());
      this.material.dispose();
      this.sheet.geometry.dispose();
    }
  }

  paintModel() {
    this.renderer.render(this.scene.scene, this.scene.camera);
    const { width, height } = this.renderer.domElement;
    const { canvas, context } = createCanvas(width, height);
    context.drawImage(this.renderer.domElement, 0, 0);
    return canvas;
  }

  // The drawing without the texture of the paper, which lies on top of the whole
  // transition and would be slow to paint again.
  async paintInk() {
    const svg = this.svg.cloneNode(true);
    svg.querySelector("#paperTexture")?.remove();
    const { clientWidth, clientHeight } = this.renderer.domElement;
    const fit = Math.min(clientWidth / this.drawing.width, clientHeight / this.drawing.height);
    const scale = Math.min(INK_SCALE.max, Math.max(INK_SCALE.min, fit * (window.devicePixelRatio || 1)));
    const width = Math.round(this.drawing.width * scale);
    const height = Math.round(this.drawing.height * scale);
    svg.setAttribute("width", String(width));
    svg.setAttribute("height", String(height));
    const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: "image/svg+xml" }));
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      const { canvas, context } = createCanvas(width, height);
      context.drawImage(image, 0, 0, width, height);
      return canvas;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  // Red is the time at which the ink of a pixel arrives, green the time at which the
  // shading starts to recede. Both run from 0 to 255 for the whole transition.
  paintTimeMap() {
    const { width, height, faces, shadows } = this.drawing;
    const { canvas, context } = createCanvas(width, height);
    const strokeShare = Math.min(0.5, this.settings.strokeSeconds / this.settings.seconds);
    // The last strokes leave enough time for the shading under them to recede.
    const lastStart = 1 - Math.max(strokeShare, this.fadeShare * 0.8) - 0.02;
    const plan = this.planOrder();
    const toColor = (arrives, leaves) => `rgb(${Math.round(clamp01(arrives) * 255)},${Math.round(clamp01(leaves) * 255)},0)`;
    // The shading stays until the strokes at its place are on their way.
    const leavesAt = (start) => start * lastStart + strokeShare / 2;

    context.lineJoin = "round";
    context.fillStyle = toColor(1, leavesAt(plan.floor));
    context.fillRect(0, 0, width, height);
    for (const area of [...shadows, ...faces]) {
      const shape = new Path2D([area.polygon, ...area.holes]
        .map((ring) => `M${ring.map(({ x, y }) => `${x} ${y}`).join("L")}Z`).join(""));
      context.fillStyle = plan.fillFor(area, context, (start) => toColor(1, leavesAt(start)));
      context.strokeStyle = context.fillStyle;
      context.lineWidth = 2;
      context.fill(shape, "evenodd");
      context.stroke(shape);
    }

    // At crossings, the first stroke counts. Blue and green of the strokes are full, so
    // that they leave the green of the areas as it is.
    context.globalCompositeOperation = "darken";
    context.lineWidth = MAP_MARGIN_PX * 2;
    const areaById = new Map([...faces, ...shadows].map((area) => [area.id, area]));
    const random = createMulberry32(1);
    for (const group of this.svg.querySelectorAll("[data-face-id]")) {
      const area = areaById.get(group.getAttribute("data-face-id"));
      const strokes = readStrokes(group);
      strokes.forEach((stroke, index) => {
        const start = clamp01(plan.startOf(area, stroke, (index + random()) / strokes.length)) * lastStart;
        const gradient = context.createLinearGradient(stroke.from.x, stroke.from.y, stroke.to.x, stroke.to.y);
        gradient.addColorStop(0, `rgb(${Math.round(start * 255)},255,255)`);
        gradient.addColorStop(1, `rgb(${Math.round((start + strokeShare) * 255)},255,255)`);
        context.fillStyle = gradient;
        context.strokeStyle = gradient;
        const shape = new Path2D(stroke.path);
        context.fill(shape);
        context.stroke(shape);
      });
    }
    return canvas;
  }

  // When strokes start, from 0 to 1, in the chosen order:
  // - startOf(area, stroke, share): `share` is the place of the stroke in its area, 0 to 1
  // - fillFor(area, context, toColor): the same for the surface of an area, as a colour
  // - floor: the same for the floor outside the shadows
  planOrder() {
    const { order, overlap } = this.settings;
    if (order === "spread") {
      return this.planSpread();
    }
    const lastCube = Math.max(1, this.scene.cubes.length - 1);
    const rankOf = order === "light"
      // Shadows lie in full darkness.
      ? (area) => (area.layer === "shadow" ? 0 : 0.15 + 0.85 * Math.sqrt(clamp01(area.brightness)))
      : (area) => area.target.cubeIndex / lastCube;
    const startOfArea = (area) => (area.target.kind === "floor" ? 0 : rankOf(area) * (1 - overlap));
    return {
      floor: 0.3,
      // The large floor shadow takes its time, so that it grows along with the pile.
      startOf: (area, _stroke, share) => startOfArea(area) + share * (area.target.kind === "floor" ? 0.8 : overlap),
      fillFor: (area, _context, toColor) => toColor(area.target.kind === "floor" ? 0.3 : startOfArea(area) + overlap * 0.5),
    };
  }

  planSpread() {
    const { width, height, faces, shadows } = this.drawing;
    const last = this.scene.cubes[this.scene.cubes.length - 1].mesh.position.clone().project(this.scene.camera);
    const origin = { x: ((last.x + 1) / 2) * width, y: ((1 - last.y) / 2) * height };
    const distanceTo = ({ x, y }) => Math.hypot(x - origin.x, y - origin.y);
    const reach = Math.max(...[...faces, ...shadows].flatMap(({ polygon }) => polygon.map(distanceTo)));
    // Waves around the origin, so that the front has bays and tongues.
    const wobbleAt = ({ x, y }) => {
      const angle = Math.atan2(y - origin.y, x - origin.x);
      return (Math.sin(angle * 3 + 1) + Math.sin(angle * 7 + 4) * 0.6 + Math.sin(x / 47) * Math.sin(y / 39) * 0.8) / 2.4;
    };
    const { overlap } = this.settings;
    const startAt = (distance) => (distance / reach) * (1 - overlap * 0.5);
    return {
      floor: 0.5,
      startOf: (_area, { from, to }, share) => {
        const middle = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
        return startAt(distanceTo(middle)) + wobbleAt(middle) * FRONT_WOBBLE + share * overlap * 0.5;
      },
      fillFor: (_area, context, toColor) => {
        const gradient = context.createRadialGradient(origin.x, origin.y, 0, origin.x, origin.y, reach);
        gradient.addColorStop(0, toColor(startAt(0)));
        gradient.addColorStop(1, toColor(startAt(reach)));
        return gradient;
      },
    };
  }
}

// The strokes of an area as { path, from, to }. A path of the drawing holds many of them,
// and each one starts with M. The plain surface under them has a fill rule.
function readStrokes(group) {
  return [...group.querySelectorAll("path:not([fill-rule])")]
    .flatMap((node) => node.getAttribute("d").split(/(?=M)/))
    .map((path) => {
      const numbers = path.match(/-?[\d.]+/g).map(Number);
      const from = { x: numbers[0], y: numbers[1] };
      // The far end is the point with the largest distance from the start.
      let to = from;
      let length = 0;
      for (let i = 2; i + 1 < numbers.length; i += 2) {
        const distance = Math.hypot(numbers[i] - from.x, numbers[i + 1] - from.y);
        if (distance > length) {
          to = { x: numbers[i], y: numbers[i + 1] };
          length = distance;
        }
      }
      return { path, from, to };
    });
}

function createCanvas(width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return { canvas, context: canvas.getContext("2d") };
}

// The program works with the colours as they are on the screen, so nothing converts them.
function createTexture(canvas) {
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.NoColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  return texture;
}
