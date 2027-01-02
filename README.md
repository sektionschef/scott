# Camogli Cubes

Generative artwork: a pile of cubes dropped into a box by a physics simulation, then exported as a hatched, pencil-on-paper SVG. Each token hash produces one composition.

![A pile of hatched cubes on light textured paper](docs/camogli-cubes.jpg)

_Collector view for the hash `0x680f6a3126a1e6994f73c2d5849aeaf8d5d2a56eeebc3203571a52106258e3e5`._

Plain browser JavaScript with ES modules. There is no build step and nothing to install; all libraries are vendored.

## Quick start

Serve the project root:

```bash
python3 -m http.server 3301
```

- Collector view (the ABX entry document): `http://localhost:3301/index.html?hash=0x<64 hex characters>`
- Studio: `http://localhost:3301/camogli-3d.html`
- Release render inside the studio shell: `http://localhost:3301/camogli-3d.html?release=1&hash=0x<64 hex characters>`
- Framing debug page, several piles in every distance: `http://localhost:3301/debugFraming.html`
- Brightness debug view: `http://localhost:3301/debugBrightness.html?hash=0x<64 hex characters>`
- Paper lab: `http://localhost:3301/debugPaperBackground.html`
- Stroke studio: `http://localhost:3301/debugStrokes.html`
- Render time and reliability of many hashes: `http://localhost:3301/debugPerformance.html`

Without a `hash`, the page picks a random one on every load.

## Using the studio

1. Open `camogli-3d.html` and wait until the cubes settle. The scene freezes when they have come to rest, or after 18 seconds. The camera then moves closer, unless you have already moved it or saved a view.
2. Orbit, zoom and pan to choose the view. "Focus camera" returns to the standard framing or your saved view. "Set as default view" and "Save settled layout" keep the view and the pile in the browser's localStorage.
3. Press "Export SVG". This downloads an SVG and opens the "Sketch" tab, where paper, hatching, frame and background can be tuned. "Export SVG (no shadows)" opens the same tab without shadows and downloads nothing.
4. Press "Download SVG" in the "Sketch" tab to save the tuned result.

"Export SVG" and "Download SVG" in the "Sketch" tab write the same drawing, in the look of the collector view unless you have tuned it or set another default preset. "Export Grayscale SVG" draws the cube sides flat with an outline and without hatching.

The studio advances physics in real time, so the same hash can settle slightly differently there. Only release mode is reproducible.

## Randomness and release mode

- `seed.js` provides all randomness. It reads the ABX token data `seed` (`window.abxTokenData` or `?abx=`, resolved by `vendor/abx/abx.js`), else `window.tokenData.hash` (classic Art Blocks), else `?hash=0x...` locally, else generates a random hash. It seeds two sfc32 generators from the two halves of the 32-byte hash (`Seed.rand`) and publishes traits on `window.$features` and through `abx.traits()` (`Seed.setFeatures`).
- `Seed.rand` belongs to the cubes alone: `Scene` gets it for their start positions. `camogli-3d.js` replaces `Math.random` with a second generator from the hash, so Three.js and helper code are deterministic too but cannot change the pile.
- The simulation uses only arithmetic that every browser computes identically. `Math.sin`, `Math.cos` and `Math.pow` may differ in the last digit between browsers, and one such difference ends in another pile, so `scene.js` uses `portableMath.js` instead and does its own damping.
- The drawing itself does not continue that sequence. `Artwork` starts its own generator at `hatchSeed` (default 1) on every call, so the same cubes with the same look always give the same SVG, however often they are drawn.
- Release mode (`?release=1` or `window.CAMOGLI_RUNTIME_CONFIG = { releaseMode: true }`):
  - advances physics on a fixed 1/60 s step counter and spawns cubes by step count, so the settled layout depends only on the hash;
  - computes the whole pile and the drawing at once, in well under a second;
  - then replays the fall (`fallRecording.js`) if the device has a graphics card, from the same point of view and on the same paper and in the same frame as the drawing, and lets the drawing grow out of the model at the end (`drawingTransition.js`, about 6 seconds). Without a graphics card, or with `?liveView=0`, it shows the drawing right away and needs no WebGL. `?liveView=1` forces the replay. `?transition=cubes`, `light` or `spread` chooses the order in which the strokes appear, `none` shows the drawing at once. The SVG is the same in all cases;
  - skips recorded steps when the replay is slow;
  - lets an error during the final drawing reach the page as uncaught, because ABX then stores no image instead of a broken one;
  - renders and exports at the fixed size of the format, 900 x 900 or 1600 x 900, with pixel ratio 1 and only scales the result for display, so the artwork does not depend on window size or screen density;
  - disables the orbit controls, so dragging the live view cannot change the composition;
  - ignores studio presets saved in localStorage;
  - checks the settled pile for cubes that hang in the air because they stick to the invisible walls (`hangingCubes.js`, about 4 % of all hashes). In such a pile the walls lose their friction and the cubes get up to 6 more seconds to settle, at most three times;
  - renders the final SVG once the cubes settle (or after 18 simulated seconds) and calls `abx.done()` and `$renderPreview()`;
  - draws the artwork with the same class as the studio (`Artwork` in `artwork.js`), so the collector view and the studio's "Sketch" tab show the same look.
- `?cubeCount=` (6 to 80, default from the pile, see below) overrides the cube count in release mode.

## Pile and format

The token decides which of two piles it gets, and with it the format of the picture, half of the tokens each (`WIDE_SHARE` in `pileRules.js`, where `PILES` holds the values of both). `?pile=` forces one of them in the collector view, the studio and the debug pages. The same hash gives a different pile in each. The choice has its own random number from the hash (`choosePile`), so it does not change how the pieces fall.

| Parameter | Format | Pile |
|---|---|---|
| `?pile=middle` | 1:1, 900 x 900 | 30 cubes. They fall into a square box that shows the camera a corner |
| `?pile=wide` | 16:9, 1600 x 900 | 30 pieces over the whole width, about a third of them blocks with unequal edges (`blockShare`) and the rest cubes. The box is wide and turned, so that it runs from left to right in the picture |

Both pictures have the same height, so strokes, paper, frame and cubes have the same size in them. Where the window has another aspect ratio, the colour of the frame fills the rest. The paper has the same density of fibres in every size, and the square shows the left part of the clouds of the wide sheet.

A block has the volume of the cube it replaces. Which cubes become blocks, and their proportions, follow from the hash (`isBlock` and `createBlockSize` in `sceneGeometry.js`) without a call of `Seed.rand`. `inkSkew` distorts blocks like cubes.

## Standard look

The default look is defined once and used by the studio and the release render: `STANDARD_LOOK` with its values in `INK_LOOKS` in `inkRules.js`, `STANDARD_PAPER` in `background.js`, and `DEFAULT_LOOK` in `camogli-3d.js`, which adds frame, background and noise and applies the URL parameters. The hatching of each side follows from its tone level (see below), so it works for every hash.

The parameters from the studio's "Copy Studio + Paper Params" button override these defaults when they are added to the URL. The exception is the per-face list (`studio=`): its ids belong to one composition, and the renderer takes face hatching from the tone levels instead.

The studio preset "Scott Default" is always built from these defaults. Save your own variants under another name.

## Framing

The camera stands so close that the pile fills the picture (`Scene.frameCubes()`, computed in `framing.js`). It keeps its direction and centres the cubes together with their floor shadows. The result depends only on where the cubes lie, so it is the same for a hash on every screen. The collector view computes it before the fall is shown, so the point of view never changes. The studio does not know the pile in advance; its camera moves closer once the cubes have settled.

`FRAMINGS` in `framing.js` holds three distances, and `STANDARD_FRAMING` names the one in use. `?framing=airy`, `?framing=full` or `?framing=close` tries another one in the studio and the collector view.

| Name | Share of the picture height | Effect |
|---|---|---|
| `airy` | 74 % | wide margin around the pile |
| `full` (standard) | 86 % | the pile almost touches the frame |
| `close` | 120 % | the pile runs out of the picture at the top and bottom |

`debugFraming.html` shows the same piles in all distances and in the view before this framing, with the bounds of cubes and shadows and the margins to the frame. It measures them on the finished drawing. `?hashes=0x...,0x...` shows hashes of your choice.

## Ink looks

The hatching is one of the looks in `INK_LOOKS` (`inkRules.js`); `STANDARD_LOOK` names the one in use. `?look=NAME` draws another one in the collector view, the studio and the debug pages.

| Name | Effect |
|---|---|
| `lines` | whole lines; the thickness of the strokes makes the tone |
| `gradient` | the same, and every side gets darker towards one edge |
| `dashes` | short dashes with a gradient and almost no outlines |
| `hand` | `gradient` with strokes that swell and fade and differ in weight and ink (`inkSwell`, `inkTone`, `inkVariation`, `inkPressure`) |
| `open` | `gradient` with the lightest sides almost empty, held by a stronger outline (`inkOpen`, `inkOutline`) |
| `blue`, `rust` | `gradient` with a second ink under the black strokes of the shadows (`inkSecond`, `inkSecondColor`) |
| `hand-open` | `hand` and `open` together |
| `hand-open-blue` | `hand`, `open` and `blue` together |
| `layers` | `hand-open-blue` with tones built from thin layers at narrow angles, like in an etching (`inkAngle`, and `cross` and `layers` in `inkLevels`) |
| `layers-distorted` | `layers` with distorted cubes (`inkSkew`) |
| `deep-shadows` | `layers-distorted` with darker shadows that follow the tone of the side below them (`inkShadowStep`) |
| `three-tones` | `deep-shadows` with three tones instead of five: an almost empty, a medium and a dark side (`inkTones`) |
| `wobbly` | `three-tones` with lines that leave their way by about half a pixel (`inkWobble`) |
| `diagonals` (standard) | `wobbly` with strokes along the longer diagonal of every side (`inkCourse`) |
| `focus` | `hand-open-blue` with a focal point: fine strokes and strong contrast there, looser and more open strokes further out (`inkFocus`) |
| `layers-focus` | `layers` and `focus` together |
| `classic` | the earlier hatching of `hatching.js`, with flat dark shadows |

- In all looks but `diagonals`, the strokes of a side run parallel to one of its edges, in perspective (`surfaces.js`), and the visible sides of a cube always have three different directions.
- `?inkCourse=NAME` gives the strokes of the sides another way, from the real shape of each side (`createCourse` in `inkHatching.js`): `edges` from one real edge to the opposite one, `diagonal` parallel to the diagonal that leads to the corner nearest to the viewer, `long` (standard) along the longer diagonal in the picture, `fan` out of the nearest corner. `edge` keeps to an edge of the perfect cube. Drop shadows do not change.
- Only the darkest level has a crossing layer (`cross`), and `dashes` has none at all. In `layers`, the levels 2 to 4 have one and the darkest two; each further layer covers less of the light end of a side.
- `inkSkew` shifts and tilts the sides of every cube a little (`createCubeShape` in `sceneGeometry.js`), so that the corners move and the edges stay straight. Physics, 3D view, light and shadows all use this shape, so another value gives another pile. The shapes follow from the hash. Only the direction and the distance of the strokes keep to a perfect cube, and the strokes end at the real edges.
- The focal point (`focus.js`) is the cube that shows large sides with strong contrast near the middle of the picture. It depends only on the pile, so every hash has its own.
- The gradient follows the key light: sides in the light get darker away from it, sides in the shade get darker towards it. So a light and a dark side contrast most at the edge they share.
- Drop shadows are strokes, too. On the floor they lead away from the light, and they get thinner with the distance from their start. On a cube they cross the strokes of the side.
- All strokes of one layer and one tone of ink are a single SVG path, so strokes that touch do not get darker, while crossing layers do.

`?shadowStyle=strokes` draws these shadows with the classic hatching, and `?look=NAME&shadowStyle=dark` keeps flat shadows with an ink look. Single values can be changed by the names in `INK_CONTROLS`, and with `inkLevels` and `inkShadow`.

Ink looks are tuned in the stroke studio. The controls for the hatching in `camogli-3d.html` belong to the classic hatching and appear only with `?look=classic`.

## Unsteady lines and ink effects

Two values of the ink looks make the strokes less mechanical. The standard look has `inkWobble` 0.6 and `inkRough` 0. Both can be tuned in the stroke studio and work in the URL. They have their own random numbers, so they change no stroke otherwise.

- `inkWobble`: how far every stroke of the hatching leaves its way, in pixels. Each one wobbles on its own. The outlines stay straight.
- `inkRough`: how uneven the borders of all strokes are, in pixels.

`?inkEffect=NAME` adds what the liquid ink does afterwards (`INK_EFFECTS` in `inkEffects.js`), in the collector view and the studio; `STANDARD_INK_EFFECT` names the one in use. Where the effects appear follows from the hash (`createInkSeed`).

| Name | Effect |
|---|---|
| `none` | nothing |
| `drips` | tiny drips below the lower edges of dark sides and shadows (`inkDrips.js`) |
| `warm` (standard) | thin ink turns to sepia in places, thick ink stays black |
| `cool` | the same towards indigo |
| `subtle-separated`, `subtle-colours` | half the strength of the next two |
| `separated` | thin ink separates into blue and rust, thick ink stays black |
| `colours` | the same with teal, violet, red and ochre |

The classic hatching and the grayscale export have no effect. The colours are one SVG filter over the whole drawing, because a filter for every stroke would be far too slow.

## Tuning the strokes

Open `debugStrokes.html` and choose a look. It draws with the classes of the collector view and shows the values on three views at once:

- Three single strokes, enlarged, next to the line they aim at. "Untuned strokes in red" lays the strokes of the look without your changes over them.
- One side of every tone level and a drop shadow in original size, with the measured darkness. A level that is too close to the one before is marked. Line type and spacings can be set for every level.
- A real pile. It follows the sliders directly on fast computers, otherwise as soon as a slider rests. Click into it to look closer.

The settings are in the address of the page: the name of the look and its values, and for the classic hatching the entries of `STANDARD_HATCHING` and the tone levels as `levels`. The collector view, the studio and the brightness debug view read the same parameters. To make values the standard, move them from "Copy values" to `INK_LOOKS` in `inkRules.js`.

## Tuning the paper

Open `debugPaperBackground.html`. It draws the background without cubes, with the code of the collector view.

- "Separate layers" shows paper colour, clouds, grain, the specks of paper in the strokes and worn paper one by one, exaggerated so that faint layers can be judged.
- The standard is a worn paper: broad clouds, with grain and fibres that grow with them. "Start from even grain" loads the earlier, plainer paper.
- "Show cubes" loads the collector view once and then redraws it on the paper you tune. Add `&hash=0x...` to the address for another pile.
- "Measured" compares the paper colour you set with the average colour that is drawn. The clouds and the grain darken the worn paper, so a gap is normal there: #f2f0e9 as set is #dfdcd5 as drawn.
- The settings are in the address of the page. The links to the collector view and the studio pass them on as `preset`. To make them the standard, paste the values from "Copy values" into `STANDARD_PAPER` in `background.js`.

The noise is the slowest part of painting the SVG. Layers with strength 0 are left out of the file.

## Drop shadows

Drop shadows are computed from the geometry and the key light (`buildSceneShadows` in `dropShadows.js`); no rendered pixels are read. Move the key light in `scene.js` and the shadows follow.

1. The receivers are the floor and every visible cube side that faces the light. Sides facing away are already in shade.
2. Each cube is projected along the light onto the plane of the receiver. Only the part above the plane counts. The shadow is the convex hull of the projected corners.
3. The shadows on one receiver are merged and clipped to its outline, then projected onto the drawing and clipped to what the camera sees.

The result is a list of plain areas: `{ target, polygon, holes }`, which `Scene.capture()` hands over as `Area` objects; `target` is the floor or one side of one cube. A shadow on a cube is drawn right after its side, so nearer cubes still cover it. The ink looks draw them with strokes. `?shadowStyle=dark` fills the areas dark (`SHADOW_FILLS`), as the classic hatching does. `?shadowStyle=color` fills them green on the floor and red on cubes, `?shadowStyle=hatch` hatches them like sides, `?shadowStyle=strokes` draws them with the strokes of the ink looks. The style applies to every export. In the studio, the checkbox "green and red" under "Drop shadows" switches to the coloured style.

## Brightness of the sides

Every cube side gets one of five tone levels (`TONE_LEVELS` in `hatchingRules.js`), and the drop shadows are darker than all of them.

1. The brightness of a side says only how far it is turned to the key light, so sides in the shade differ from each other, too. Shadows of other cubes are not part of it; they are drawn as drop shadows.
2. `assignToneLevels` picks the level from fixed limits, so a level means the same in every drawing. The visible sides of one cube never share a level: if two would, the one that is turned away further gets the next darker level.
3. A level sets the thickness and the distance of the strokes in pixels, independent of the size of the side, because their ratio decides the tone. In the classic hatching, the distance grows with `hatchWidth`.
4. Looks with `inkTones` 3, such as the standard, use only the levels 1, 3 and 5, with limits of their own (`THREE_TONES`). A cube with three visible sides then always shows all three. Distorted cubes can show a narrow fourth side, which gets level 2 or 4.
5. The two lightest levels also have their outline drawn, so that they stay visible on the paper.

`debugBrightness.html?hash=0x...` shows the result for a hash: the drawing, the level of every side, the darkness that sides and shadows really have in the finished drawing, and checks whether the steps are clear. It passes all URL parameters on to the collector view. Use it after every change of levels, strokes or paper.

## Files

- `index.html`: collector view and ABX entry document (release mode, no UI).
- `camogli-3d.html`: studio shell and controls UI.
- `camogli-3d.js`: the application: animation loop, collector view, studio UI, exports and saved settings.
- `scene.js`: the class `Scene` with the cubes, physics, camera and lights. `capture()` returns what the camera sees as a list of areas.
- `fallRecording.js`: the fall of the cubes, step by step, for the replay in the collector view.
- `drawingTransition.js`: the class `DrawingTransition`, which turns the model into the drawing at the end of the live view, and its standard timing (`STANDARD_TRANSITION`). It reads the finished SVG and never changes it.
- `debugTransition.html`, `debugTransition.js`: plays the transition in every order, with sliders for its timing.
- `framing.js`: where the camera has to stand so that the pile fills the picture, and the distances to choose from.
- `debugFraming.html`, `debugFraming.js`: debug page for the framing.
- `visibleSides.js`, `dropShadows.js`: which parts of the cube sides are visible and how far they are turned to the light, and where shadows fall.
- `sceneGeometry.js`, `clipping.js`: shape and projection of the cubes, and polygon clipping, for the two files above.
- `artwork.js`: the class `Artwork`, the only renderer. It puts paper, shadows, sides and frame in order and writes the SVG.
- `background.js`: the class `Background`, the paper: its colour, grain and clouds, with the standard values and the limits of every parameter.
- `area.js`: the class `Area`, a visible piece of a cube side or a drop shadow. Both are the same class with different data.
- `hatching.js`: the class `Hatching`, which fills one polygon with strokes and small circles.
- `stroke.js`: the class `Stroke`, one stroke as if drawn by hand.
- `inkRules.js`: the ink looks and their values.
- `inkEffects.js`, `inkDrips.js`: colours in the ink and drips.
- `inkHatching.js`, `inkStroke.js`: the classes `InkHatching` and `InkStroke`, which draw the ink looks.
- `focus.js`: the focal point of a pile, for the looks that have one.
- `surfaces.js`: the cube sides and the floor in perspective, for the direction and the gradient of the ink strokes.
- `hatchingRules.js`: the values of the classic hatching, the scale of tone levels, and the rule that picks a level for every side.
- `debugBrightness.html` + `debugBrightness.js`: shows and measures the brightness of sides and shadows.
- `hangingCubes.js`: finds cubes that hang in the air after the simulation.
- `portableMath.js`: sine and cosine with the same result in every browser, for the simulation.
- `timings.js`: measures the steps of a render; the result is in `window.camogliTimings`.
- `debugPerformance.html`, `debugPerformance.js`: draws many hashes and lists time per step, SVG size, errors, empty pictures and differences between two drawings of one hash.
- `polygon.js`: plane geometry for the hatching.
- `drawingUtils.js`: seeded randomness, colour checks and SVG point lists for the drawing modules.
- `seed.js`: hash, PRNG, features.
- `utilsSVG.js`, `gaussian.js`: math, random and SVG helpers loaded as globals.
- `debugPaperBackground.html`, `debugPaperBackground.js`: the paper lab, see "Tuning the paper".
- `debugStrokes.html`, `debugStrokes.js`: the stroke studio, see "Tuning the strokes".
- `polygon-clipping.umd.min.js`: polygon union, intersection and difference for face and shadow clipping.
- `vendor/three/`, `vendor/cannon-es/`: Three.js r164 and cannon-es, vendored.
- `vendor/abx/abx.js`: the ABX runtime helper (MIT), copied from github.com/ArtBlocks/abx.
- `docs/`: the image in this README.
- `examples/`: SVG exports from May 2026, made before the current standard look.
- `noisy_paper_spike/`, `neno*.html`, `sketch.svg`, `stroke.svg`: paper and stroke experiments, not loaded by the studio.

## Publishing on ABX

ABX (Art Blocks' open publishing toolkit, https://docs.abx.io) can publish this repo as a directory build: `abx deploy-code --code-dir <dir> --backend arweave` (or `ipfs` with a dedicated gateway). The resolver serves `index.html` with `window.abxTokenData` injected, so the vendored Three.js r164 and cannon-es work as they are.

- Upload only the runtime files: `index.html`, `favicon.ico`, `seed.js`, `camogli-3d.js`, `scene.js`, `hangingCubes.js`, `fallRecording.js`, `drawingTransition.js`, `inkEffects.js`, `inkDrips.js`, `framing.js`, `portableMath.js`, `timings.js`, `visibleSides.js`, `dropShadows.js`, `sceneGeometry.js`, `clipping.js`, `artwork.js`, `background.js`, `area.js`, `hatching.js`, `hatchingRules.js`, `stroke.js`, `inkRules.js`, `inkHatching.js`, `inkStroke.js`, `surfaces.js`, `focus.js`, `polygon.js`, `drawingUtils.js`, `gaussian.js`, `utilsSVG.js`, `polygon-clipping.umd.min.js` and `vendor/`.
- Without a graphics card, as on the managed ABX renderer, the drawing is ready about 0.6 seconds after loading starts. The ABX capture waits for `abx.done()`, 10 seconds at most by default, so `render.captureDelay` can stay unset. A capture worker with a graphics card shows the live view, which can take up to 43 seconds; set `render.captureDelay` to `60000` for such a worker.
- The page loads ES modules. If it is served in a sandbox without its own origin, the server must send `Access-Control-Allow-Origin`, otherwise nothing is drawn.
- ABX has one `render.aspectRatio` for the whole project, not one per token. Leave it at `1`, its default: squares then fill their stored still, and wide pictures have the full width with the colour of the frame above and below. With `1.7778`, the squares would be stored at little more than half the width, and square gallery tiles could crop the wide ones. Stills in the exact format of every token have to be rendered by yourself and published through `POST /v1/effect-artifacts`. The live view always shows the exact format.
- Traits: `Format` (`1:1` or `16:9`), and `Cube Count`, which is always 30 unless the URL overrides it.

## Known gaps

- Classic Art Blocks (Engine/Studio) allows one library from its registry. It offers Three.js 0.124, 0.160 and 0.167; this repo vendors r164. cannon-es is not in the registry and would have to be bundled into the script. ABX directory builds do not have this limit.

## Verifying changes

1. Start the local server and open `camogli-3d.html`; let the cubes settle and export an SVG.
2. Open the same `index.html?hash=...` URL at two different window sizes; the final SVG (`window.lastCamogliSvgMarkup`) must be identical.
3. Open `debugPerformance.html`, tick "Draw every hash twice and compare" and run at least 50 hashes; none may show a problem.

## License

MIT, see `LICENSE`. The vendored libraries keep their own licenses.
