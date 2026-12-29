// Page that draws many hashes with index.html and shows time, size and problems
// of each. Hash number N is sha256("scott-3d-N"), so every run and every person
// gets the same hashes. All other URL parameters are passed on to the drawing,
// for example debugPerformance.html?shadowStyle=hatch.

const STEPS = ["physics", "visibility", "shadows", "background", "hatching", "svg output", "painting"];
const RENDER_TIMEOUT_MS = 30000;
// A hash that takes this many times as long as the median is marked as slow.
const SLOW_FACTOR = 2;
// Difference between the lightest and the darkest tenth of the pixels, of 255.
// Below it, the picture is practically one flat colour.
const MIN_TONE_RANGE = 12;
const PICTURE_SIZE = { width: 1600, height: 900 };

const byId = (id) => document.getElementById(id);
const pageParams = new URLSearchParams(window.location.search);
let results = [];
let stopRequested = false;
let pictureUrl = null;

async function hashOfNumber(number) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`scott-3d-${number}`));
  return `0x${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

function collectorUrl(hash, extra = {}) {
  const params = new URLSearchParams(pageParams);
  Object.entries({ hash, ...extra }).forEach(([key, value]) => params.set(key, value));
  return `index.html?${params}`;
}

// Loads the collector view and waits for abx.done().
async function drawInFrame(hash) {
  const frame = document.createElement("iframe");
  let error = "";
  try {
    frame.src = collectorUrl(hash, { liveView: "0" });
    document.body.appendChild(frame);
    await new Promise((resolve) => frame.addEventListener("load", resolve, { once: true }));
    const view = frame.contentWindow;
    view.addEventListener("error", (event) => {
      error = event.message;
    });
    const giveUpAt = performance.now() + RENDER_TIMEOUT_MS;
    while (!view.abx?.__done && !error) {
      if (performance.now() > giveUpAt) {
        throw new Error("no picture after 30 seconds");
      }
      await new Promise((resolve) => window.setTimeout(resolve, 20));
    }
    if (error) {
      throw new Error(error);
    }
    return {
      svg: view.lastCamogliSvgMarkup,
      timings: view.camogliTimings,
      pieces: view.lastCamogliDrawing.faces.length,
      shadows: view.lastCamogliDrawing.shadows.length,
    };
  } finally {
    frame.remove();
  }
}

// Turns the SVG into pixels: gives the time that takes and shows empty pictures.
async function paint(svg) {
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const startedAt = performance.now();
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = new OffscreenCanvas(PICTURE_SIZE.width, PICTURE_SIZE.height);
    const context = canvas.getContext("2d", { willReadFrequently: true });
    context.drawImage(image, 0, 0, PICTURE_SIZE.width, PICTURE_SIZE.height);
    // The middle half, without frame and margins.
    const { data } = context.getImageData(PICTURE_SIZE.width / 4, PICTURE_SIZE.height / 4, PICTURE_SIZE.width / 2, PICTURE_SIZE.height / 2);
    const time = performance.now() - startedAt;
    const tones = [];
    for (let index = 0; index < data.length; index += 4 * 37) {
      tones.push(data[index + 1]);
    }
    tones.sort((a, b) => a - b);
    const range = tones[Math.floor(tones.length * 0.9)] - tones[Math.floor(tones.length * 0.1)];
    return { time, isEmpty: range < MIN_TONE_RANGE };
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function measureHash(number, repeat) {
  const hash = await hashOfNumber(number);
  const result = { number, hash, steps: {}, total: 0, problems: [], note: "" };
  try {
    const drawn = await drawInFrame(hash);
    const painted = await paint(drawn.svg);
    result.steps = { ...drawn.timings.steps, painting: painted.time };
    result.total = STEPS.reduce((sum, step) => sum + (result.steps[step] || 0), 0);
    result.svg = drawn.svg;
    result.pieces = drawn.pieces;
    result.shadows = drawn.shadows;
    if (drawn.timings.reason === "time limit") {
      result.note = "ok, time limit";
    }
    if (painted.isEmpty) {
      result.problems.push("empty picture");
    }
    if (repeat && (await drawInFrame(hash)).svg !== drawn.svg) {
      result.problems.push("second drawing differs");
    }
  } catch (error) {
    result.problems.push(error.message);
  }
  return result;
}

function median(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] || 0;
}

function kilobytes(svg) {
  return Math.round(new Blob([svg]).size / 1000);
}

function cell(text, className = "") {
  const node = document.createElement("td");
  node.textContent = text;
  node.className = className;
  return node;
}

function buildBar(result, longest) {
  const node = document.createElement("td");
  const bar = document.createElement("div");
  bar.className = "bar";
  STEPS.forEach((step, index) => {
    const part = document.createElement("span");
    const time = result.steps[step] || 0;
    part.style.width = `${(time / longest) * 100}%`;
    part.style.background = `var(--step-${index})`;
    part.title = `${step}: ${Math.round(time)} ms`;
    bar.appendChild(part);
  });
  node.appendChild(bar);
  return node;
}

function showResults() {
  const drawn = results.filter((result) => result.svg);
  const typical = median(drawn.map((result) => result.total));
  const longest = Math.max(1, ...drawn.map((result) => result.total));
  const rows = results.map((result) => {
    const row = document.createElement("tr");
    const isSlow = drawn.length >= 5 && result.total > typical * SLOW_FACTOR;
    const remarks = [...result.problems, ...(isSlow ? ["slow"] : [])];
    row.append(
      cell(`${result.number}: ${result.hash.slice(0, 8)}…`),
      remarks.length > 0 ? cell(`⚠ ${remarks.join(", ")}`, "problem") : cell(result.note || "ok"),
    );
    if (result.svg) {
      row.append(
        ...STEPS.map((step) => cell(Math.round(result.steps[step] || 0))),
        cell(Math.round(result.total)),
        buildBar(result, longest),
        cell(kilobytes(result.svg)),
        cell(result.pieces),
        cell(result.shadows),
      );
    } else {
      row.append(...Array.from({ length: STEPS.length + 5 }, () => cell("")));
    }
    row.addEventListener("click", () => showPicture(result, row));
    return row;
  });
  byId("rows").replaceChildren(...rows);

  const sizes = drawn.map((result) => kilobytes(result.svg));
  const problems = results.filter((result) => result.problems.length > 0).length;
  byId("summary").textContent = drawn.length > 0
    ? `${results.length} hashes, ${problems} with problems. Typical time ${Math.round(typical)} ms, longest ${Math.round(longest)} ms. SVG ${median(sizes)} KB, largest ${Math.max(...sizes)} KB.`
    : `${results.length} hashes, ${problems} with problems.`;
}

function showPicture(result, row) {
  byId("rows").querySelectorAll(".selected").forEach((node) => node.classList.remove("selected"));
  row.classList.add("selected");
  URL.revokeObjectURL(pictureUrl);
  pictureUrl = result.svg ? URL.createObjectURL(new Blob([result.svg], { type: "image/svg+xml" })) : "";
  byId("picture").hidden = !result.svg;
  byId("picture").src = pictureUrl;
  byId("picture").alt = `Drawing for hash number ${result.number}`;
  const link = document.createElement("a");
  link.href = collectorUrl(result.hash);
  link.target = "_blank";
  link.textContent = "Open in the collector view";
  byId("caption").replaceChildren(`Number ${result.number}. `, link);
}

async function run() {
  const first = Number(byId("first").value) || 0;
  const count = Math.max(1, Number(byId("count").value) || 1);
  results = [];
  stopRequested = false;
  byId("start").disabled = true;
  byId("stop").disabled = false;
  for (let number = first; number < first + count && !stopRequested; number += 1) {
    results.push(await measureHash(number, byId("repeat").checked));
    showResults();
  }
  byId("start").disabled = false;
  byId("stop").disabled = true;
}

STEPS.forEach((step, index) => {
  const entry = document.createElement("span");
  const swatch = document.createElement("span");
  swatch.className = "swatch";
  swatch.style.background = `var(--step-${index})`;
  entry.append(swatch, step);
  byId("legend").appendChild(entry);
});
["hash", "result", ...STEPS, "total", "", "KB", "pieces", "shadows"].forEach((title) => {
  const node = document.createElement("th");
  node.textContent = title;
  byId("head").appendChild(node);
});
byId("controls").addEventListener("submit", (event) => {
  event.preventDefault();
  run();
});
byId("stop").addEventListener("click", () => {
  stopRequested = true;
});
