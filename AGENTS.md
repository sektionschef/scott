# AGENTS.md

## Quick Context

- One runtime: the 3D cube piece, `camogli-3d.html` + `camogli-3d.js` (ES modules, Three.js + cannon-es). The former 2D stroke system was removed. The root `index.html` is the collector view and ABX entry document (release mode, no UI).
- Start a local server from the repo root: `python3 -m http.server 3301`

## Open These First

1. `README.md` for structure, release mode and known Art Blocks gaps.
2. `seed.js` for hash handling and the PRNG.
3. `artwork.js` for the drawing order and the SVG output, then `area.js`, `hatching.js` and `stroke.js` for what it draws, and `hatchingRules.js` for the look.
4. `scene.js` for cubes, physics, camera and light, with `visibleSides.js` and `dropShadows.js`.
5. `camogli-3d.js` (large): animation loop, release mode and studio UI; the release-mode switches are near the top.

## Important Reality Checks

- `camogli-3d.html` loads `gaussian.js`, `utilsSVG.js`, `paperBackgroundTexture.js` and `polygon-clipping.umd.min.js` as classic scripts; `camogli-3d.js`, `artwork.js`, `hatching.js` and `stroke.js` rely on their globals.
- Release output must stay deterministic per hash: no wall-clock time, `setTimeout` timing or localStorage may influence it.

## Safe Editing Rules

- Three.js draws from the seeded `Math.random` for every object it creates. Creating more or fewer Three.js objects before the last cube changes the pile of every hash; see the comment in `scene.js`.
- Prefer minimal, localized edits.
- After changing physics, geometry or export code, render the same `index.html?hash=...` URL at two different viewport sizes and compare `window.lastCamogliSvgMarkup`; it must be identical.
