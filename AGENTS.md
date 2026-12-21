# AGENTS.md

## Quick Context

- One runtime: the 3D cube piece, `camogli-3d.html` + `camogli-3d.js` (ES modules, Three.js + cannon-es). The former 2D stroke system was removed; the root `index.html` only redirects to the studio.
- Start a local server from the repo root: `python3 -m http.server 3301`

## Open These First

1. `README.md` for structure, release mode and known Art Blocks gaps.
2. `seed.js` for hash handling and the PRNG.
3. `camogli-3d.js` (large single file): constants and release-mode switches are near the top.

## Important Reality Checks

- `camogli-3d.html` loads `gaussian.js`, `utilsSVG.js`, `paperBackgroundTexture.js` and `polygon-clipping.umd.min.js` as classic scripts; `camogli-3d.js` relies on their globals.
- Release output must stay deterministic per hash: no wall-clock time, `setTimeout` timing or localStorage may influence it.

## Safe Editing Rules

- Prefer minimal, localized edits.
- After changing physics, geometry or export code, render the same `?release=1&hash=...` URL twice at the same viewport and compare `window.lastCamogliSvgMarkup`.
