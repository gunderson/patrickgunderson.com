# Dotpress

Dotpress builds an image from layers of ink dots and plans how a plotter can print it. The browser handles image processing, playback and file generation locally.

## Run locally

From the website repository root, start a static server.

```sh
python3 -m http.server 8080 --bind 127.0.0.1 --directory public
```

Open [Dotpress locally](http://127.0.0.1:8080/dotpress/). No build step is required. The full website also serves this directory through Express. Its static middleware redirects `/dotpress` to `/dotpress/` so relative URLs resolve correctly.

The intended public address is [patrickgunderson.com/dotpress/](https://patrickgunderson.com/dotpress/). Make changes here in Git. The original [CodePen](https://codepen.io/editor/gunderson/pen/01a29741-757c-7395-840c-c3d2093d73fa) is a historical copy.

## Make a print

1. Pause the default portrait and choose a local reference image, or drag one onto the page.
2. Set paper dimensions, margins and dot sizes. The printable area is derived from the paper and margins.
3. Arrange inks with the front layer at the top. It prints last. Compare dried samples with the test pattern to calibrate **Density**.
4. Adjust **Chance** to control how often each ink is proposed. The other sliders share the remaining percentage proportionally. **Reset chances** restores the bias toward back layers.
5. Run the generator. Each candidate adds a batch of dots. Dotpress evaluates changes to affected pixels across the complete layered image and keeps the best batch only when it reduces error.
6. Pause and scrub the timeline. Save before branching from an earlier generation if you want to retain later dots. Changing generation settings starts a new print on Run. Adjusting the plotter profile preserves the dots.

## Save and restore

**Use SVG as the project file.** Export at the desired playhead position. Leave **Include reference image in SVG** checked to carry the source image between browsers or domains. Pause and open or drop the SVG to restore a project, including saves from CodePen.

The SVG contains a rendered PNG, hidden dot geometry with generation order and timing, and JSON in `<metadata id="dotpress">`. The metadata stores the ink recipe, page, generation and view settings, and the plotter profile in `machine`. This includes Z calibration, feeds, dwell, drying, fan sweeps, origin, parking and pass spacing. Keep the original SVG intact. SVG optimizers can remove metadata or hidden geometry needed for replay.

Browser preferences apply only on the current origin. No account or settings transfer service is required.

## Plotting

Artwork playback follows accepted generations. The plot preview and G-code use optimized passes in physical ink order. The ZIP contains one G-code file per nonempty ink. Inspect the motion preview and verify the loaded profile against the actual machine before plotting. Heights in the controls are relative to paper. The controller coordinate is the requested height minus the reference block height.

## Development

- `index.html` contains the interface and dialogs. `style.css` controls layout and styling.
- `script.js` contains the application. Search for `// ===` to jump between sections. Start with `chances` and `compete` for selection, `Print` for compositing and scoring, and `plotPlan` for plotter moves.
- For project compatibility, keep `svgFile`, `readSvg` and `parseSettings` in sync. Add defaults for fields missing from earlier saves.
- `assets/default-portrait.png` is the bundled reference. A procedural sample is available if loading fails.

Before shipping, run `node --check public/dotpress/script.js`. Check the default portrait and local image loading, pause and resume, confirm chances total 100%, and open an older SVG. Export an SVG and G-code with a custom plotter profile, change the profile, then reload the saved SVG. Confirm the profile, artwork and G-code match the original export.
