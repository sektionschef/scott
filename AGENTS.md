# AGENTS.md

## Quick Context

- The project is a single 3D piece: `camogli-3d.html` + `camogli-3d.js` (ES modules, Three.js + cannon-es, vendored under `vendor/`).
- The former 2D SVG runtime (`index.html`, `index.js` and its pipeline files) has been removed. Do not reintroduce it.
- Randomness must come from `seed.js` (`Seed.rand`, `tokenData.hash`) so outputs are reproducible per hash.
- Start a local server from the repo root: `python3 -m http.server 3301`

## Open These First

1. `README.md` for the overview and URLs.
2. `camogli-3d.js` for runtime constants, release mode and export logic.
3. `camogli-3d.html` for the script load order (`gaussian.js`, `utilsSVG.js` and `paperBackgroundTexture.js` are global scripts loaded before the module).

## Safe Editing Rules

- Prefer minimal, localized edits.
- After changes, verify `http://localhost:3301/camogli-3d.html` and the release render `?release=1` with a pinned `?hash=`.
