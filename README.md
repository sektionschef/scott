# Camogli Cubes

Generative artwork: a pile of cubes dropped into a box by a physics simulation, then exported as a hatched, pencil-on-paper SVG. Each token hash produces one composition.

Plain browser JavaScript with ES modules. No build step.

## Quick start

Serve the project root:

```bash
python3 -m http.server 3301
```

- Collector view (the ABX entry document): `http://localhost:3301/index.html?hash=0x<64 hex characters>`
- Studio: `http://localhost:3301/camogli-3d.html`
- Release render inside the studio shell: `http://localhost:3301/camogli-3d.html?release=1&hash=0x<64 hex characters>`
- Paper texture lab: `http://localhost:3301/debugPaperBackground.html`

## Randomness and release mode

- `seed.js` provides all randomness. It reads the ABX token data `seed` (`window.abxTokenData` or `?abx=`, resolved by `vendor/abx/abx.js`), else `window.tokenData.hash` (classic Art Blocks), else `?hash=0x...` locally, else generates a random hash. It seeds two sfc32 generators from the two halves of the 32-byte hash (`Seed.rand`) and publishes traits on `window.$features` and through `abx.traits()` (`Seed.setFeatures`).
- `camogli-3d.js` sets `Math.random = Seed.rand`, so helper code that calls `Math.random` is deterministic too.
- Release mode (`?release=1` or `window.CAMOGLI_RUNTIME_CONFIG = { releaseMode: true }`):
  - advances physics on a fixed 1/60 s step counter and spawns cubes by step count, so the settled layout depends only on the hash;
  - runs several fixed steps per drawn frame when the device is slow, so headless capture workers finish in about real time with the same result;
  - renders and exports at a fixed 1600 x 900 with pixel ratio 1 and only scales the result for display, so the artwork does not depend on window size or screen density;
  - disables the orbit controls, so dragging the live view cannot change the composition;
  - ignores studio presets saved in localStorage;
  - renders the final SVG once the cubes settle (or after 18 simulated seconds) and calls `abx.done()` and `$renderPreview()`.
  - draws the artwork with the studio's sketch renderer (`buildReleaseArtworkSvg`), so the collector view and the studio show the same look.
- `?cubeCount=` (6 to 80, default 30) overrides the cube count in release mode.

## Standard look

The default look is defined once in `camogli-3d.js` and used by the studio and the release render: `SVG_EXPORT_STUDIO_DEFAULT_GLOBALS` (hatching), `LAB_DEFAULT_PAPER_OPTIONS` (paper) and `exportVisualSettings` (frame, background, noise). Hatch mode and spacing of each face follow from its brightness (`studioDefaultHatchMode`, `studioDefaultSpacingForBrightness`), so they work for every hash.

The parameters from the studio's "Copy Studio + Paper Params" button override these defaults when they are added to the URL. The exception is the per-face list (`studio=`): its ids belong to one composition, and the renderer takes face hatching from the brightness bins instead.

The studio preset "Scott Default" is always built from these defaults. Save your own variants under another name.

## Files

- `index.html`: collector view and ABX entry document (release mode, no UI).
- `camogli-3d.html`: studio shell and controls UI.
- `camogli-3d.js`: physics, camera, studio UI, shadow and hatching SVG export.
- `seed.js`: hash, PRNG, features.
- `utilsSVG.js`, `gaussian.js`: math, random and SVG helpers loaded as globals.
- `paperBackgroundTexture.js`: configurable paper background generator; `debugPaperBackground.html` + `debugPaperBackground.js` is its tuning lab.
- `polygon-clipping.umd.min.js`: polygon union and difference for face and shadow clipping.
- `vendor/three/`, `vendor/cannon-es/`: Three.js r164 and cannon-es, vendored.
- `vendor/abx/abx.js`: the ABX runtime helper (MIT), copied from github.com/ArtBlocks/abx.
- `examples/`: sample SVG exports.
- `noisy_paper_spike/`, `neno*.html`, `sketch.svg`, `stroke.svg`: paper and stroke experiments, not loaded by the studio.

## Publishing on ABX

ABX (Art Blocks' open publishing toolkit, https://docs.abx.io) can publish this repo as a directory build: `abx deploy-code --code-dir <dir> --backend arweave` (or `ipfs` with a dedicated gateway). The resolver serves `index.html` with `window.abxTokenData` injected, so the vendored Three.js r164 and cannon-es work as they are.

- Upload only the runtime files: `index.html`, `favicon.ico`, `seed.js`, `camogli-3d.js`, `gaussian.js`, `utilsSVG.js`, `paperBackgroundTexture.js`, `polygon-clipping.umd.min.js` and `vendor/`.
- A render takes about 15 to 20 seconds in headless Chromium without a GPU. The ABX still capture waits 10 seconds by default, so set the collection parameter `render.captureDelay` to at least `60000`.
- Set `render.aspectRatio` to `1.7778` (16:9) so stills are not letterboxed.
- Traits: only `Cube Count`, which is always 30 unless the URL overrides it.

## Known gaps

- Raster shadow detection reads back WebGL pixels. Different GPUs or software renderers may antialias edges slightly differently, which can move a shadow outline by a pixel between machines. Same machine, same hash gives an identical SVG.
- Classic Art Blocks (Engine/Studio) allows one library from its registry. It offers Three.js 0.124, 0.160 and 0.167; this repo vendors r164. cannon-es is not in the registry and would have to be bundled into the script. ABX directory builds do not have this limit.

## Verifying changes

1. Start the local server and open `camogli-3d.html`; let the cubes settle and export an SVG.
2. Open the same `index.html?hash=...` URL at two different window sizes; the final SVG (`window.lastCamogliSvgMarkup`) must be identical.

## License

See `LICENSE`.
