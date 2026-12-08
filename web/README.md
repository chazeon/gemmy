# The viewer (web/)

The page that `gemmy view` and `gemmy serve` write is built from here. It has three parts: the Three.js scene, structure
compiler, and trajectory runtime in plain TypeScript (`src/`); the floating controls over the canvas in React with
shadcn/ui components on Tailwind v4 (`src/app/react/`, `src/app/react/ui/`, `tailwind.css`); and the page template and its
own stylesheet (`page.html`, `style.css`). `npm --prefix web run build` writes the built files to `src/gemmy/viewer/`,
which ships in the wheel; never edit or commit those outputs (`src/gemmy/viewer/` is gitignored, and
`scripts/worktree-setup.sh`, `scripts/check.sh`, `scripts/build_site.sh`, and `setup.py` build it on demand). `web/`
itself is dev-only and stays out of the wheel.

    npm --prefix web ci         # once
    npm --prefix web run build  # after a change here: writes to gitignored src/gemmy/viewer/
    npm --prefix web run check  # tsc
    npm --prefix web run lint   # Biome (biome.json): lint and format check; no writes
    npm --prefix web run format # Biome: writes formatting

Biome's `noNonNullAssertion` is off: the viewer reads IDs and points out of a scene that `gemmy` has already checked
(`validate_scene` / `validateScene`), so a `Map` lookup for one is expected to hit and per-lookup guards would hide a broken scene.
Biome's `organizeImports` is on: `npm --prefix web run lint` reports imports out of order, and `biome check --write` sorts them.

## Architecture and signals

`docs/architecture.md` defines the 14-layer DAG (`web/src/` layers `0`–`13`), enforced with no exceptions and no
import cycles by `tests/always/test_ts_boundaries.py`.

- **React (`src/app/react/`, layer 12)** draws the floating overlay mounted by `src/app/react/overlay.tsx` into `#overlay` in
  `page.html` (`display: contents`, so each island is a grid item of `#ui`): the top bar (file island and view
  toolbar), Export menu and theme button, lens/zoom row, player bar, dock (`View`, plus `Cell`, `Atoms`, `Bonds`,
  `Shapes`, and `Motion` for trajectories) with its edge tab or phone bottom sheet, details card, corner buttons,
  keyboard help, message line, start screen, and asking cards (format, LAMMPS type map, label elements).
- **Plain TypeScript (layers `0`–`10`)** never imports React. `src/main.ts` (layer 13) wires the pieces together:
  mounting the overlay, wiring picking/keyboard/fly keys/stage, calling `startFrames(() => presentFrame(presenter))`, connecting live
  status (`gemmy serve`) or file openers, handling capture mode (`?capture=1`), and revealing the page in one step once
  the first tab and document fonts are ready, or when the reveal deadline expires.
- **Signals bridge the two:** `@preact/signals-core` signals (`src/view/state.ts`, `src/view/playback/model.ts`, `src/view/page/`,
  `src/app/stage/`, `src/app/tab/`, `src/app/shell/`, and the graph's signals engine in `src/core/graph/`) are the source of truth. React components subscribe through `useSignal` (`src/app/react/use-signal.ts`, via
  `useSyncExternalStore`) and act by calling plain TypeScript functions. When a DOM step must wait for React to render,
  a signal requests focus and React consumes it once drawn (`inspectorFocus` in `src/view/page/panels.ts`, address focus in
  `src/app/shell/home.ts`); plain TypeScript never queries React elements by ID.

## Components and styles

- `src/app/react/ui/` holds vendored shadcn/ui components (`new-york-v4`, MIT), importing `cn()` from
  `src/core/lib/utils.ts` via `@/` (`tsconfig.json` `paths`). To add one, copy the component from the shadcn registry into
  `src/app/react/ui/<name>.tsx`, keep its header, point imports at `@/`, and run `npm --prefix web run check` and
  `build`.
- `tailwind.css` provides Tailwind v4 preflight, theme, and utilities. `build.mjs` declares
  `@layer theme, base, legacy, components, utilities;` and places `style.css` inside `legacy`, so `style.css` beats
  preflight and yields to utilities.
- `tailwind.css` maps shadcn color tokens (`--color-primary`, `--color-border`, etc.) onto the theme tokens in
  `style.css` (`--accent`, `--rule`, etc.), with `.dark` on `<html>` toggled by `src/view/page/theme.ts`.
- The phone/desktop breakpoint `PHONE_MAX_WIDTH` (`640`) lives in `src/view/page/layout-modes.ts`, is read in React via
  `src/app/hooks/use-mobile.ts`, and is checked against `style.css` and `tailwind.css` by `tests/react/test_ui_breakpoints.py`.

## Build and delivery modes

**Language and browser floor.** esbuild lowers syntax to `target: "es2022"`, but it does not polyfill library methods,
so the standard library code may call is set by `tsconfig.json`'s `lib`: ES2023 plus iterator helpers
(`map.values().filter(…).toArray()`), `Map.groupBy` and `Object.groupBy`, and the new `Set` methods. Every browser the
viewer supports has these: Chrome 122, Firefox 131, Safari 18.4 and later. Node 22 or later runs the tests. Widen `lib`
only to features those browsers ship.

`build.mjs` writes seven files into `src/gemmy/viewer/`:

- `viewer.js` (`src/main.ts`, minified ESM, `NODE_ENV="production"`, `three` and `three/*` external via importmap)
- `compile.js` (`src/build/compiler/entry.ts`, self-contained structure compiler bundling vendored `fastatoms` WASM,
  `node:module` stubbed, `charset: "utf8"`)
- `motion.js` (`src/build/motion/entry.ts`, self-contained ES module worker for trajectory reading, parsing, and fragment compilation)
- `chemfiles.mjs` (copied from `vendor/chemfiles/chemfiles.mjs`, dynamically imported beside `motion.js` only for binary
  trajectories and PDB/GRO/TPR)
- `gzindex.mjs` (copied from `vendor/gzindex/gzindex.mjs`, loaded by the motion worker for seekable gzip trajectories; built from `native/gzindex/gzindex.c` by `scripts/build_gzindex.sh`)
- `style.css` (compiled Tailwind utilities plus `style.css` inside `@layer legacy`)
- `page.html` (with `assets/favicon.svg` inlined as a data URL, `/*__STYLE__*/` and `//__SCRIPT__` markers, and a
  generated-file header)

`src/core/config.ts` holds `__CONSTANTS_JSON__` and `__AXIS_FONTS_JSON__` placeholders filled by `src/gemmy/view.py` so the
viewer and Blender share render constants and axis font data.

Three delivery modes consume those outputs:

- **Single file (`gemmy view`):** `src/gemmy/view.py` inlines `style.css` and `viewer.js` directly into `page.html`. It
  uses no code splitting, no dynamic `import()`, and no `compile.js` or `motion.js`; external loads are only Google
  Fonts and the pinned CDN `three` build.
- **Live preview (`gemmy serve`):** sets `gemmy-mode="live"`, `gemmy-compiler`, and `gemmy-motion` metas; updates
  `scene.json` in place from server status events while the live tab is active.
- **Hosted site (`gemmy view --hosted`, `scripts/build_site.sh`, `src/gemmy/site.py`):** writes root `index.html`,
  content-hashed `viewer.<hash>.js`, `style.<hash>.css`, `compile.<hash>.js`, and `motion.<hash>.js` (first 10 hex
  digits of SHA-256), unhashed `chemfiles.mjs` and `gzindex.mjs` beside them, and, when a gallery is requested, `examples.json` (each gallery example has a `--structure` and opens as a `page-structure` compiled in-browser; non-gallery scenes without a structure are kept as `scene.json.gz`).

## How a scene reaches the page

Every open view is a tab backed by a `SceneSource` (`src/view/scene/source.ts`), loaded by `src/app/shell/loader.ts`. A load is a read of
its tab's read graph (`src/app/tab/read-graph.ts`, owned by the tab runtime `src/app/tab/tab-runtime.ts`), so a stale read shows
nothing:

- **Direct sources:** `embedded` (`#scene-data`), `live` (`gemmy serve`), `url` (`?scene=`), `gist` (`?gist=`), `file`
  (dropped/picked scene JSON via `src/view/scene/read.ts`), and `home` (start screen plus hosted `examples.json` gallery with
  thumbnails generated by `scripts/render_thumbnails.sh`).
- **Compiled and trajectory sources:** `structure` (dropped/picked structure or trajectory with sidecars grouped by
  `src/view/scene/drop.ts` and loaded by `src/app/tab/structure-load.ts` via `compile.js` and `motion.js`) and `page-structure`
  (hosted gallery example folder).
- **Asking cards (a question is a `NeedsInput`, `src/app/tab/read-input.ts`; the tab's read answers it):** format selection
  (`src/app/shell/show-tab.ts` askCard, `src/app/react/format-form.tsx`), LAMMPS type mapping (`src/app/react/type-map-form.tsx`,
  `src/app/tab/type-preset-store.ts` with auto-apply on unique informative signatures, Undo note, and JSON preset
  import/export), and unknown label elements (`src/app/react/labels-form.tsx`).
- Camera state in the URL hash (`#view=`) is encoded by `src/view/camera/viewhash.ts` and restored/copied via
  `src/app/stage/share.ts`; `src/app/stage/stage.ts` mounts scenes onto the Three.js stage.

## Drawing

The browser's default atom and bond renderer uses [impostors](src/view/render/impostor.ts). Groups in
[`slot-meshes.ts`](src/view/scene/slot-meshes.ts) instance a quad per sphere or cylinder. The fragment shader
intersects the view ray with the surface and writes its depth, normal-based toon shading, and outline. The vertex
shader places trajectory instances from the sampled frame textures. Polyhedra, clusters, and arrows use meshes.
[The presenter design](../docs/design/presenter.md#drawing) describes the shared slot and sample path.

## Directory map

### Sub-areas with their own README

| Area                    | Layer | README                                                           | Scope                                                                                                 |
| ----------------------- | ----- | ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `src/read/scan/`        | 1     | [src/read/scan/README.md](src/read/scan/README.md)               | Resumable text frame scanners (`extxyz`, LAMMPS dump, `XDATCAR`)                                      |
| `src/read/structure/`   | 2     | [src/read/structure/README.md](src/read/structure/README.md)     | Structure readers (`fastatoms` WASM), type maps, unwrapping, neighbor search                          |
| `src/build/compile/`    | 3     | [src/build/compile/README.md](src/build/compile/README.md)       | Static structure-to-scene compiler                                                                    |
| `src/build/engine/`     | 4     | [src/build/engine/README.md](src/build/engine/README.md)         | One compile for a structure and a run: frame facts, run assembly, sampling                            |
| `src/build/trajectory/` | 4     | [src/build/trajectory/README.md](src/build/trajectory/README.md) | Streaming trajectory read pipeline (`TrajectoryRead`, `FrameStore`)                                   |
| `src/view/draw-data/`   | 5     | [src/view/draw-data/README.md](src/view/draw-data/README.md)     | Slot layout and update, polyhedron winding/edges, instance forms                                      |
| `src/build/derived/`    | 5     | [docs/design/graph.md](../docs/design/graph.md)                  | A tab's derived values: the trajectory's nodes, config projections, and their effects                 |
| `src/build/session/`    | 5     | [docs/design/session.md](../docs/design/session.md)              | The tab session's pure parts: config history and stable rule IDs                                      |
| `src/app/stage/`        | 8     | [src/app/stage/README.md](src/app/stage/README.md)               | The shown tab: stage, presenter, picking, selection, readout, views, pivot, share                     |
| `src/app/tab/`          | 9     | [src/app/tab/README.md](src/app/tab/README.md)                   | One tab and what it owns: runtime, read graph, load, structure model, trajectory session, panel state |
| `src/app/shell/`        | 10    | [src/app/shell/README.md](src/app/shell/README.md)               | The page shell: loading and the tab list, keys, export, start screen, capture, live page              |

### Other directories and top-level files

| Path                                       | Layer | Role                                                                                                                                                 |
| ------------------------------------------ | ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/core/bytes/`                          | 0     | `ByteSource` for plain `Blob` slices and streaming `gzip` decompression                                                                              |
| `src/core/geom/`                           | 0     | Vector, lattice, cell, flatness, and dash/dot math (shared logic with Blender)                                                                       |
| `src/core/lib/`                            | 0     | Small pure helpers (`cn()`, `storage.ts`, `clone-json.ts`, `growable.ts`, `same-value.ts`, `task-queue.ts`)                                          |
| `src/core/graph/`                          | 0     | The derived-value engine: spec, port, run, signals engine (`@preact/signals-core` only in `signals-engine.ts`); imports nothing above layer 0        |
| `src/core/model/`                          | 0     | Shared data shapes and validators: `Scene`, atoms, frames, trajectory, config, session, elements, schema version                                     |
| `src/read/binary/`                         | 2     | Lazy `chemfiles.mjs` wrapper for `DCD`/`XTC`/`TRR` and `PDB`/`GRO`/`TPR`                                                                             |
| `src/build/schemes/`                       | 2     | Element color schemes from `src/gemmy/schemes/`, dropdown registry, color math, and Auto structure kind                                              |
| `src/build/config/`                        | 3     | Compile config Zod schemas, defaults resolution, TOML/JSON export, sidecar lookup, and style-panel edits (`config-edit-*.ts`)                        |
| `src/build/rules/`                         | 3     | Geometry and style rule book shared by `compile/` and `engine/` (sites, bonds, polyhedra, hulls, lattice, style resolution)                          |
| `src/build/detect/`                        | 4     | Default bond, polyhedron, and ring rules, Detect lists, and style-panel pair distances                                                               |
| `src/build/motion/`                        | 4     | `motion.js` worker entry, parse/compile pools, `RunDriver`, paced `RangeDelivery`, and worker protocols                                              |
| `src/build/selection/`                     | 5     | Selection address encoding (`sel=`) and live entity lookup over a scene document                                                                     |
| `src/build/compiler/`                      | 5     | `compile.js` worker/script entry registering `__gemmyCompiler`                                                                                       |
| `src/view/camera/`                         | 5     | Orbit/trackball rig, fly/glide animation, framing bounds, `#view=` hash                                                                              |
| `src/view/playback/`                       | 5     | `Playback` signals (`t`, `playing`, `speed`, `endMode`, buffer hold) and exact block coverage (`exact-blocks.ts`)                                    |
| `src/view/page/`                           | 5     | Page-wide theme, `PHONE_MAX_WIDTH` layout mode, outline scale, `?capture=1`                                                                          |
| `src/view/scene/`                          | 6     | Scene loading (fetch/gist/file/drop), framing bounds, `slot-meshes.ts`, `slot-pick.ts`, `gpu-buffers.ts`, `motion-client.ts`                         |
| `src/view/render/`                         | 6     | WebGL renderer, frame loop, materials/toon shading, GPU placement shaders, triad, moving-quality controller                                          |
| `src/view/trace/`, `src/view/export/`      | 7     | Analytic and traced SVG vector exports (`d3-contour`, `d3-polygon`, `fit-curve`)                                                                     |
| `src/app/hooks/`                           | 11    | React `useIsMobile` breakpoint hook                                                                                                                  |
| `src/app/react/`                           | 12    | Overlay islands, `inspector/` dock, `style-panel/` (`pane-model.ts`, `tweakpane-adapter.ts`), `ui/` (vendored shadcn/ui primitives)                  |
| `src/main.ts`, `src/globals.d.ts`          | 13    | Page entrypoint; `globals.d.ts` holds the page's global types (the two injected constants, `__gemmyCompiler`)                                        |
| `src/view/state.ts`                        | 5     | The viewer's shared state as signals (`loaded` the scene among them)                                                                                 |
| `src/core/config.ts`, `src/core/errors.ts` | 0     | Constants shared by the viewer modules (`GEMMY`, `AXIS_FONT`, read from the injected placeholders); the error text the page shows                    |
| `vendor/`, `native/`, `assets/`, `bench/`  | —     | Vendored `fastatoms`, `chemfiles`, and `gzindex`, native C source for `gzindex`, `favicon.svg`, scan/motion/gzip benchmarks                          |
| `test/`                                    | —     | Vitest unit tests (`test/<area>/*.test.ts`), node parity entries (`test/entries/`), shared helpers (`test/support/`), binary fixtures, `scan-cli.ts` |

## Tests

Unit tests for TypeScript modules live under `test/<area>/*.test.ts` and run directly with Vitest (`npm --prefix web test`),
sharing helpers via `test/support/`, binary fixtures in `test/fixtures/binary/`, and CLI helpers like `test/scan-cli.ts`.
Python parity tests bundle area entries under `test/entries/` on demand:

- **`ts_entry(...)` (`tests/ts_bundle.py`, 7 entries):** `binary`, `colors`, `compile`, `config`, `engine`, `geometry`, `structure`.
- **`viewer_entry(...)` (`tests/viewer_bundle.py`, 1 entry):** `camera`.

Each entry belongs to exactly one bundler; `tests/always/test_test_entries.py` checks the names against the entry files.

Layer boundaries and layout breakpoints are verified in `tests/always/test_ts_boundaries.py` and `tests/react/test_ui_breakpoints.py`.
DOM and end-to-end interactions run in headless Chrome via `scripts/check.sh --browser` (`web/e2e/`, the Playwright suite).
