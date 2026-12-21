# Scott (Camogli 3D)

Scott is a browser-first generative artwork. A stack of cubes settles under physics (cannon-es), is rendered with Three.js, and is exported as a hand-hatched SVG drawing with paper texture and shadows.

The project used to contain a second, 2D SVG stroke runtime (`index.html` + `index.js`). It was removed so that the repository holds only the 3D piece.

## Quick Start

Serve the project root (no build step required):

```bash
python3 -m http.server 3301
```

URLs:

- 3D studio: `http://localhost:3301/camogli-3d.html`
- Release render (one final artwork per hash): `http://localhost:3301/camogli-3d.html?release=1`
- Paper texture lab: `http://localhost:3301/debugPaperBackground.html`
- Paper filter experiments: `neno.html`, `neno_2.html` and the pages in `noisy_paper_spike/`

## Tech Stack

- Plain JavaScript in the browser, ES modules, no bundler.
- Three.js and cannon-es are vendored under `vendor/` so the piece is self-contained.
- Deterministic randomness via `seed.js` (`Seed.rand`, sfc32 seeded from a 32-byte hex hash, Art Blocks style).
- Pin a hash locally with `?hash=0x` + 64 hex characters; without it a random hash is generated. If `window.tokenData` exists (as on Art Blocks), its `hash` wins.
- Release mode (`?release=1`) runs the physics on a fixed step clock, renders one final artwork per hash and publishes `window.$features`.

## Source Map

- `camogli-3d.html`: studio shell and sidebar controls.
- `camogli-3d.js`: physics, camera, controls, shadow extraction, hatching lab and SVG export.
- `seed.js`: hash handling and the seeded PRNG.
- `utilsSVG.js`: math, random and SVG helpers (global script).
- `gaussian.js`: Gaussian random helpers (global script).
- `paperBackgroundTexture.js`: configurable paper background generator used in the SVG export.
- `polygon-clipping.umd.min.js`: polygon boolean operations for shadow clipping.
- `debugPaperBackground.html` + `debugPaperBackground.js`: UI lab for tuning the paper texture.
- `vendor/three/*`, `vendor/cannon-es/*`: vendored runtime libraries.
- `examples/`: exported sample SVGs.

## How To Verify Changes Quickly

1. Start the local server.
2. Open `camogli-3d.html`, let the cubes settle and export an SVG.
3. Open `camogli-3d.html?release=1&hash=0x...` twice with the same hash and confirm the output is identical.

## License

See `LICENSE`.
