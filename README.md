# Camogli Cubes

Generative artwork: a pile of cubes dropped into a box by a physics simulation, then exported as a hatched, pencil-on-paper SVG. Each token hash produces one composition.

Plain browser JavaScript with ES modules. No build step.

## Quick start

Serve the project root:

```bash
python3 -m http.server 3301
```

- Studio: `http://localhost:3301/camogli-3d.html` (the root URL redirects here)
- Release render for one hash: `http://localhost:3301/camogli-3d.html?release=1&hash=0x<64 hex characters>`
- Paper texture lab: `http://localhost:3301/debugPaperBackground.html`

## Randomness and release mode

- `seed.js` provides all randomness. It reads `window.tokenData.hash` (injected by Art Blocks), or `?hash=0x...` locally, or generates a random hash. It seeds two sfc32 generators from the two halves of the 32-byte hash (`Seed.rand`) and publishes traits on `window.$features` (`Seed.setFeatures`).
- `camogli-3d.js` sets `Math.random = Seed.rand`, so helper code that calls `Math.random` is deterministic too.
- Release mode (`?release=1` or `window.CAMOGLI_RUNTIME_CONFIG = { releaseMode: true }`):
  - advances physics on a fixed 1/60 s step counter and spawns cubes by step count, so the settled layout depends only on the hash;
  - ignores studio presets saved in localStorage;
  - renders the final SVG once the cubes settle (or after 18 simulated seconds) and calls `$renderPreview()`.
- `?cubeCount=` (6 to 80, default 30) overrides the cube count in release mode.

## Files

- `camogli-3d.html`: studio shell and controls UI.
- `camogli-3d.js`: physics, camera, studio UI, shadow and hatching SVG export.
- `seed.js`: hash, PRNG, features.
- `utilsSVG.js`, `gaussian.js`: math, random and SVG helpers loaded as globals.
- `paperBackgroundTexture.js`: configurable paper background generator; `debugPaperBackground.html` + `debugPaperBackground.js` is its tuning lab.
- `polygon-clipping.umd.min.js`: polygon union and difference for face and shadow clipping.
- `vendor/three/`, `vendor/cannon-es/`: Three.js r164 and cannon-es, vendored.
- `examples/`: sample SVG exports.
- `noisy_paper_spike/`, `neno*.html`, `sketch.svg`, `stroke.svg`: paper and stroke experiments, not loaded by the studio.

## Known gaps for Art Blocks

- The exported SVG still depends on the viewport size in pixels: the same hash can give a slightly different face count at a different window size.
- Art Blocks allows one library from its registry. It offers Three.js 0.124, 0.160 and 0.167; this repo vendors r164. cannon-es is not in the registry and would have to be bundled into the script.

## Verifying changes

1. Start the local server and open `camogli-3d.html`; let the cubes settle and export an SVG.
2. Open the same `?release=1&hash=...` URL twice at the same window size; the final SVG (`window.lastCamogliSvgMarkup`) must be identical.

## License

See `LICENSE`.
