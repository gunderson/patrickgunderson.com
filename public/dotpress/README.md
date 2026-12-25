# Dotpress

Dotpress builds an image from layers of ink dots or pen strokes and plans how a plotter can print it. The browser handles image processing, playback and file generation locally.

## Run locally

From the website repository root, start a static server.

```sh
python3 -m http.server 8080 --bind 127.0.0.1 --directory public
```

Open [Dotpress locally](http://127.0.0.1:8080/dotpress/). No build step is required. The full website also serves this directory through Express. Its static middleware redirects `/dotpress` to `/dotpress/` so relative URLs resolve correctly.

The intended public address is [patrickgunderson.com/dotpress/](https://patrickgunderson.com/dotpress/). Make changes here in Git. The original [CodePen](https://codepen.io/editor/gunderson/pen/01a29741-757c-7395-840c-c3d2093d73fa) is a historical copy.

## Make a print

1. Pause the default portrait and choose a local reference image, or drag one onto the page.
2. Set paper dimensions, margins and mark sizes. The printable area is derived from the paper and margins.
3. Arrange inks with the front layer at the top. It prints last. Compare dried samples with the test pattern to calibrate **Density**.
4. Adjust **Chance** to control how often each ink is proposed. The other sliders share the remaining percentage proportionally. **Reset chances** restores the bias toward back layers.
5. Run the generator. Each candidate adds a batch of marks. Dotpress evaluates changes to affected pixels across the complete layered image and keeps the best batch only when it reduces error.
6. Pause and scrub the timeline. Save before branching from an earlier generation if you want to retain later dots. Changing generation settings starts a new print on Run. Adjusting the plotter profile preserves the marks.

## Pen strokes

Select **Pen strokes** above Run. Switching pauses generation and stages the new settings. Export the current drawing before clicking **Run new print** if you want to keep it. **Revert** returns to the active print. The pen system uses the same ink density, chance, playback, branching and playhead export controls as dots.

- **Directions** defaults to eight headings spaced by 45°. Custom angles are comma or space separated. Rotation offsets the headings clockwise from the right. Nib angle stays fixed relative to the paper.
- Equal minimum and maximum lengths produce fixed-length strokes. Grid zero is continuous placement. Other values snap starts relative to the printable area's top left. Endpoints follow the chosen length and direction. **Match grid to nib width** keeps the spacing linked.
- All inks share one implement. The ballpoint has constant width. A chisel uses the broad edge as its nominal width. A flex nib uses resting width and samples one pressure per stroke up to Peak. The preview approximates width with round-ended strokes. Real pens need calibration.
- **Calibrate** opens the test pattern for a selected ink. The 200 mm square guide compares direction, overdraw, hatch spacing, short strokes and either crosshatching or pressure. **Plot SVG** contains ordered centerlines without labels. Preserve duplicates and direction. Test G-code is available when the square fits inside the margins. It centers the test and uses the current machine settings.
- Set **Contact Z** and **Drawing** feed separately from travel. For flex, adjust **Full pressure Z** only after testing the actual mount. Both heights default to paper level, so the plotter initially draws at constant Z. Pressure interpolates between these heights. This models displacement, not measured force.
- Routes group strokes by ink and sort starts in alternating bands without reversing strokes. Each stroke travels lifted, plunges, draws to the endpoint, optionally dwells, and lifts. Dot spacing and drying overlays are specific to the dauber. Partial plot exports include completed strokes.

## Save and restore

**Use SVG as the project file.** Export at the desired playhead position. Leave **Include reference image in SVG** checked to carry the source image between browsers or domains. Pause and open or drop the SVG to restore a project, including saves from CodePen.

The SVG contains a rendered PNG, hidden circle or line geometry with generation order and timing, and JSON in `<metadata id="dotpress">`. The metadata stores the ink recipe, page, generation and view settings, and the plotter profile in `machine`. This includes Z calibration, feeds, dwell, drying, fan sweeps, origin, parking and pass spacing. Keep the original SVG intact. SVG optimizers can remove metadata or hidden geometry needed for replay.

Dot projects retain the version 1 format. Pen SVGs use version 2 with the pen settings, line endpoints, simulated widths and per-stroke pressure. Use the artwork SVG to resume a project. Calibration SVGs are separate files.

Browser preferences apply only on the current origin. No account or settings transfer service is required.

## Plotting

Artwork playback follows accepted generations. The plot preview and G-code use optimized passes in physical ink order. The ZIP contains one G-code file per nonempty ink. Inspect the motion preview and verify the loaded profile against the actual machine before plotting. Heights in the controls are relative to paper. The controller coordinate is the requested height minus the reference block height.

## Development

Serve the directory over HTTP so the browser can load native JavaScript modules. The application needs no bundler or additional runtime dependency.

- `index.html` and `style.css` own the interface. `script.js` coordinates the UI, active run, playback, machine preview, dialogs and SVG project format.
- `core/generation.mjs` scores one proposal batch at a time. Only a winning batch enters `DrawingHistory` in `core/history.mjs`. Its playhead selects an artwork prefix. A partial machine route filters a copy of that prefix and preserves the original drawing.
- `core/pigment.mjs` handles ink buildup, antialiasing, trial rollback, fitness and recoloring. The same surface renders candidates, the artwork, plot playback and video frames.
- `core/plotter.mjs` groups marks by ink and generates the commands used by G-code, motion previews and OBJ paths. Page helpers and ZIP creation live in `core/page.mjs` and `core/archive.mjs`.
- `systems/dots.mjs` implements dauber marks. It owns dot proposals, circle coverage, candidate highlights, SVG circles, pass spacing, radius-to-Z calibration and plunge/dwell moves.
- `systems/pen.mjs` implements the pen generator, scan conversion, non-reversing route, pressure-controlled moves and project geometry. `systems/pen-chart.mjs` builds the guide and calibration paths.

### Adding a drawing system

The entry module chooses a system for each active page independently of pending sidebar edits. Use the line fixture in `test/dotpress.test.mjs` to check how a different mark moves through the engine.

1. Implement `propose(page, ink, random)`. Return a fresh mark with an ink ID, starting point `x,y` and the system's geometry in paper millimeters. History adds step, attempt and elapsed time to accepted marks.
2. Implement `coverage(surface, mark, dest, variant)`. Send each covered pixel to `surface.cover(dest, index, fraction, variant)` once per mark. Use unrounded artwork coordinates for playback. Supply `bounds` and `highlight` for candidate thumbnails.
3. Add `machineSettings`, `checkMachine`, `preparePlot` and `draw`. Prepare the layer ordering and contact Z for each mark. The shared planner handles travel, lifting, drying and parking. Emit exactly one move with `complete: true` per mark. A dot completes on plunge. A pen stroke completes at the last drawing move.
4. Supply `writeLayer` and `readMarks` for SVG geometry. Wire system-specific controls, calibration, validation, motion visualization and project identification into the app before enabling another system. Existing version 1 SVGs are dot projects.

### Checks

Run from the website repository root.

```sh
node --input-type=module --check < public/dotpress/script.js
node --test test/dotpress.test.mjs
```

Check the default portrait and local image loading, pause and resume, confirm chances total 100%, and open an older SVG. Export an SVG and G-code at a paused generation with a custom plotter profile, change the profile, then reload the saved SVG. Confirm the artwork, profile and G-code match the original export.
