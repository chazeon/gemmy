# Architecture

The map of gemmy: what it is made of, how the parts may depend on each other, and where each kind of change belongs.
Each area's details live in its README or design page, linked from the change map below.

## Shape

gemmy is two actions around one contract in the middle: reading and compiling produce the scene, and renderers read it.
No renderer reaches back into the structure or a file. The stage reads only the installed `RunPublication` (`app/stage/run-install.ts`).

```mermaid
flowchart LR
  FILES[("files<br/>text · binary · gzip")]
  CONFIG[("config<br/>choices only, over defaults.json")]
  TRAJ[("structure / trajectory<br/>atom table + frames")]
  RULES[("rules<br/>geometry rules · style cascade")]
  SCENE[("scene / motion<br/>scene document · exact blocks")]
  OUT[("output<br/>canvas · PNG · SVG · Blender render")]

  FILES -- "read (open · scan · cut · decode · normalize)" --> TRAJ
  CONFIG -- resolve --> RULES
  TRAJ -- compile --> SCENE
  RULES -- compile --> SCENE
  SCENE -- render --> OUT
```

Three rules hold everywhere:
- **One producer per data item.** Each item is made by one action from upstream data only.
- **Identity is defined once, where the thing is born, and carried:** an atom's at the read (its file index), a
  primitive's at the compile.
- **Choices are stored; derived values are computed.** The config holds what the user wrote. The viewer fills the rule lists it omits with detection at load, as ordinary
  entries of the tab's config; resolved styles are computed from it.

## Pipeline

```mermaid
flowchart LR
  file["structure or trajectory file"] --> scan["scan<br/>(byte state machines:<br/>text frames as byte ranges)"]
  scan --> decode["decode<br/>(fastatoms / chemfiles,<br/>batches of bytes or steps)"]
  file --> steps["chemfiles trajectory:<br/>index frame numbers"] --> decode
  decode --> normalize["normalize<br/>(ids, positions, unwrap,<br/>far-atom mask)"]
  normalize --> structure["frame 1 / Structure"]
  normalize --> frames["frames (trajectory)"]
  config["config + defaults.json"] --> compile
  config --> run
  structure --> compile["compile<br/>(sites, rules, bonds,<br/>polyhedra, styles)"]
  structure --> run
  compile --> scene["scene document"]
  frames --> run["run compile<br/>(fragments with pre-roll:<br/>pairs, links, intervals)"]
  run -- "paced delivery" --> exact["exact store<br/>(per-frame exact blocks,<br/>typed columns)"]
  exact --> presenter
  config -- "geometry edit" --> preview["single-frame preview"]
  exact -- "compatible block holds" --> preview
  preview --> presenter
  scene --> presenter["presenter + renderer<br/>(page)"]
  frames --> coords["decoded window +<br/>playback"] --> presenter
  scene --> blender["Blender render (CLI)"]
```

One page per part, each with its own diagram:

| Part | Page |
|---|---|
| The data model: atoms, frames, trajectory, the read's hand-offs, the scene document | [design/data-model.md](design/data-model.md) |
| The read: the scanner's state machines, the byte path, decoders, normalizer, workers | [design/read.md](design/read.md) (scanner rules: [web/src/read/scan/README.md](../web/src/read/scan/README.md)) |
| Rules: geometry draws additively, style cascades | [design/cascade.md](design/cascade.md) |
| The page: tabs, loader, store, presenter, drawing | [design/presenter.md](design/presenter.md) (UI rules: [ui.md](ui.md)) |
| The session: who owns a tab's state, jobs, what an edit runs again | [design/session.md](design/session.md) |
| The graph: derived values, recomputed when their inputs change | [design/graph.md](design/graph.md) |
| Testing | [testing.md](testing.md) |

## Import layers

A module may import from its own layer or a lower one, never a higher one. Type-only imports count too, and modules
may not form a cycle. [`tests/always/test_ts_boundaries.py`](../tests/always/test_ts_boundaries.py) reads this table and fails on a breach; it has no exceptions
list. A name ending in `.ts` is a file directly in its band's folder (`core/errors.ts`); any other name is a folder in `web/src`.

| Layer | Areas | Holds |
|---|---|---|
| 0 | `model`, [`errors.ts`](../web/src/core/errors.ts), [`config.ts`](../web/src/core/config.ts), `lib`, `bytes`, `geom`, `graph` | data shapes, math; the derived-value engine ([design/graph.md](design/graph.md)): spec, port, run, the signals engine (it imports nothing above this layer) |
| 1 | `scan`, `gzip` | text frame scanners and seekable gzip indexing and restarts via `gzindex.mjs` |
| 2 | `structure`, `binary`, [`schemes`](../web/src/build/schemes) | readers: file text or bytes to a `Structure`; the element color schemes and Auto's rule (they import the model and the `Structure` type only) |
| 3 | `compile`, [`config`](../web/src/build/config), [`rules`](../web/src/build/rules) | the static compile: `Structure` + config to a `Scene`; the config's schema, parse, export and edits (`config` reads `schemes`' kind and scheme files, so it sits on this layer, not below); the rule book `compile` and `engine` share (sites, bonds, polyhedra, styles), which reads the config's rule types and is never imported by `config` |
| 4 | `detect`, `trajectory`, `motion`, `engine` | detection: the default bond, shape and ring rules and the pair distances (the page at load, the Detect buttons, the panel); frames and the run's workers; the engine that compiles a structure and a run ([phase 4 contract](plans/phase-4-contract.md) §8) |
| 5 | `compiler`, `camera`, `playback`, `page`, `draw-data`, `session`, `derived`, `selection`, [`state.ts`](../web/src/view/state.ts) | bundle entries, app state, the page's settings, the drawn numbers; the tab session's config history ([design/session.md](design/session.md)); a tab's derived values: the trajectory's nodes and their effects ([design/graph.md](design/graph.md)); a selection's address and entity lookup over a scene document (`selection`, [phase 4 contract](plans/phase-4-contract.md) §6.3) |
| 6 | `scene`, `render` | three.js |
| 7 | `trace`, `export` | outputs |
| 8 | [`stage`](../web/src/app/stage) | what draws the shown tab: the stage and its pointer, picking, the selection, the presenter, the readout, the views and the pivot; it reads a tab's shown run, never its session |
| 9 | [`tab`](../web/src/app/tab) | one tab and what it owns: its runtime and read graph, its load, its structure model, its trajectory session, its panels' state, its type presets and color scheme |
| 10 | [`shell`](../web/src/app/shell) | the page shell: loading and the tab list, the keyboard, export, the start screen, capture and the live page |
| 11 | `hooks` | |
| 12 | `react` | the overlay, and its `ui/` folder of vendored shadcn/ui components |
| 13 | [`main.ts`](../web/src/main.ts) | |

Where a lower layer needs something a higher one owns, the piece moves down (the camera rig is in [`camera/`](../web/src/view/camera), the theme in
[`page/`](../web/src/view/page), the instance matrices in [`draw-data/`](../web/src/view/draw-data)), or the higher layer passes it in when it wires the page ([`main.ts`](../web/src/main.ts) gives
the frame loop its presenter: `startFrames(() => presentFrame(presenter))`). Python (`src/gemmy`) has no cycles and no layer violations;
its rules are in [CLAUDE.md](../CLAUDE.md)'s table.

Not enforced: the areas of one layer may import each other. `trajectory` and `motion` (layer 4) do so
both ways, through the worker's message types and the read job; no module cycle comes of it.

### Bands (L1, built 2026-12-05)

The areas sit in five folders, one per band, so `web/src` also holds `main.ts` and `globals.d.ts`. A band imports only its own
band and the bands before it. The layers above still hold inside and across bands. The boundary test checks both.

| Band | Areas | Layers | Holds |
|---|---|---|---|
| `core` | `model`, `lib`, `bytes`, `geom`, `graph`, `errors.ts`, `config.ts` | 0 | shapes, math, the engine |
| `read` | `scan`, `gzip`, `structure`, `binary` | 1–2 | file text or bytes to a `Structure` |
| `build` | `schemes`, `config`, `rules`, `compile`, `detect`, `trajectory`, `motion`, `engine`, `session`, `derived`, `selection`, `compiler` | 2–5 | a `Structure` and a config to scenes: the static compile, the run, a tab's derived values, the compile.js entry |
| `view` | `camera`, `playback`, `page`, `draw-data`, `state.ts`, `scene`, `render`, `trace`, `export` | 5–7 | three.js, the frame loop, the page's settings, outputs |
| `app` | `stage`, `tab`, `shell`, `hooks`, `react` | 8–12 | the page: the stage, the tabs, the shell, the overlay |

`main.ts` (layer 13) and `globals.d.ts` stay at the root. The band is named `build`, not `compile`, because the
`compile` area (the twin of Python's `compile/`) keeps its name. `schemes` sits in `build` although it is layer 2: no
reader imports it. `session`, `derived`, `selection` and `compiler` (layer 5) sit in `build` because they import only `build` and
below, and the `compile.js` and `motion.js` bundles then take `core`, `read` and `build` and nothing else.
The `@/` alias stays: an import names its band (`@/build/compile/pipeline`).

## Public modules

Another area imports only the modules its row lists here, or an edge named in the exceptions below.
[`tests/always/test_ts_boundaries.py`](../tests/always/test_ts_boundaries.py) reads this section: an import of another area's module
that is neither listed nor excepted fails, and so does an exception that no edge needs any more, so the list only shrinks.
A row names modules relative to its area's folder, without extension: `all` is every module of the area, `none` is no
module, and a `*` in a name is a glob (`config-edit-*`). A file directly in a band folder is its own area with one module (`state.ts`, `config.ts`).
`main.ts` is the page's composition root and may import any module; its edges are not checked. The last column says what
made a module public: a README's entry points, [boundaries.md](design/boundaries.md), or the layer table's row.

| Area | Public modules | Declared by |
|---|---|---|
| `binary` | none | not declared |
| `bytes` | all | boundaries.md, libraries |
| `camera` | `view`, `rig`, `view-state`, `viewhash` | boundaries.md, B6 round 1 (the view the stage, the readout and the address read and set) |
| `compile` | `pipeline`, `clusters`, `displacements`, `labels`, `selection`, `sites` | compile README, entry points; boundaries.md (the rule book's callers); `clusters`, `displacements`, `labels` and `selection` are the stage helpers the engine's one-frame driver calls (4b.3); `sites` is the base sites the engine's frame facts read (4c.0, moved out of `pipeline`) |
| `compiler` | `entry` | compile README (`compile.js`) |
| `config` | `config`, `config-kind`, `config-errors`, `config-resolve`, `config-export`, `files`, `datafile`, `config-edit-*` | boundaries.md, the config concept and its edits |
| `config.ts` | none | not declared |
| `derived` | all | layer 5 (the nodes and their effects) |
| `detect` | all | layer 4 (detection) |
| `draw-data` | all | draw-data README (what the renderer draws) |
| `errors.ts` | none | not declared |
| `export` | `markup`, `svg-dom`, `view` | boundaries.md, B6 round 1 (the SVG writing kit the traced export shares) |
| `geom` | all | boundaries.md, libraries |
| `graph` | `spec`, `port`, `run`, `signals-engine` | boundaries.md, B4 |
| `hooks` | none | not declared |
| `lib` | all | boundaries.md, libraries |
| `main.ts` | none | composition root, exempt |
| `model` | all | boundaries.md, libraries |
| `gzip` | `source`, `byte-index`, `cursor`, `module`, `load-module`, `bundled-module`, `indexer`, `restarter`, `points`, `error` | gzip scan, member recovery and byte-range replay. The page bundles the decoder so an inline viewer can open gzip without a dynamic import. The motion worker loads it on demand. |
| `motion` | `entry`, `protocol`, `run-protocol`, `window-protocol`, `transfer`, `drawing-config`, `column-delta`, `worker-budget` | trajectory README, fragment transport and paint inputs (R61), and the budget shared by page warmup and the coordinator |
| `engine` | `compile-range`, `coverage`, `assemble-frame`, `types`, `run-candidates`, `run`, `assemble`, `frame-facts`, `run-facts`, `style-run`, `drawing-store`, `run-types`, `interval-run`, `block-checkpoint`, `restart-reach`, `stage-inputs`, `keys`, `sample`, `transform` | engine README (the shared types the helpers pass; phase 4 contract §8); `run-candidates`, `run`, `run-types`: the run in the motion worker (4c.3, `build/motion/run-driver.ts`, `pair-search.ts`); `run-types`, `sample`, `transform`: the slot layout and its per-frame update (4c.4, `view/draw-data/slot-layout.ts`, `slot-update.ts`) |
| `page` | all | layer 5 (the page's settings) |
| `playback` | `model`, `head`, `exact-blocks` | trajectory README, entry points; exact coverage is shared by the tab and the player bar (R61.9) |
| `react` | `overlay` | layer 12 (the overlay) |
| `render` | `draw`, `loop`, `stage-quality`, `toon-materials`, `materials`, `placement`, `impostor` | boundaries.md, B6 round 1 (the three.js scene, the frame loop, the stage's quality state); `materials`: the scene materials the slot meshes build (4c.S); `toon-materials`: the toon materials the scene loader and the slot meshes share (4c.7, R35.5); `placement`: the sampled position textures (R49); `impostor`: ray-cast atoms and bonds for live and traced rendering |
| `rules` | all | boundaries.md, libraries (the rule book) |
| `scan` | `types`, `governing`, `lines`, `bytes`, `classify`, `sniff`, `driver` | scan README (the types); `governing`: the header range a batch is cut under (boundaries.md, B3); `lines`, `bytes`, `classify`, `sniff`, `driver`: boundaries.md, B6 round 1 (the line tools every text reader uses) |
| `scene` | `compiler`, `motion-client`, `slot-meshes`, `slot-pick`, `bounds`, `scene-text` | compile README; trajectory README (the page side); `slot-meshes`, `slot-pick`: the drawn meshes and the pick over them, which the stage reads (4c.S) |
| `schemes` | all | layer 2 (the element color schemes) |
| `selection` | all | layer 5 (phase 4 contract §6.3: the address and the entity lookup of a selection, step 4e.1) |
| `session` | all | layer 5 (config history and rule IDs) |
| `shell` | `export`, `help`, `home`, `keyboard`, `open-files`, `tab-bar` | layer 10 (the page shell); boundaries.md, B5 (the modules react imports) |
| `stage` | `committed`, `picking`, `pivot`, `presenter`, `readout`, `readout-center`, `share`, `run-install`, `stage`, `trajectory-motion`, `views` | layer 8 (the stage); trajectory README, entry points (`presenter`, `trajectory-motion`); boundaries.md, B5 (the modules react, the shell and the tab import) |
| `state.ts` | all | layer 5 (app state) |
| `structure` | `structure`, `atom-identity`, `bond-windows`, `head`, `decode`, `neighbors`, `readers`, `normalize/normalize`, `normalize/unwrap` | structure README, entry points; boundaries.md |
| `tab` | `color-scheme`, `panel-state`, `read-graph`, `read-input`, `structure-load`, `structure-model`, `style-pick`, `tab-runtime`, `trajectory-load`, `trajectory-session`, `type-preset-store`, `type-presets` | layer 9 (one tab); trajectory README, entry points (`trajectory-load`); tab README and boundaries.md, B5 (`style-pick`, and the modules react and the shell import) |
| `trace` | none | not declared |
| `trajectory` | `read-job`, `read-replay`, `frame-replay`, `image-events`, `drawing-frames` | trajectory README, entry points |

### Exceptions

One line per import edge (importer -> imported) that reaches a module no row above lists. Paths are relative to `web/src`,
sorted by importer. These are the work list of the boundary steps in [boundaries.md](design/boundaries.md): when an edge
goes, its line goes with it, and the test fails until it does.

- `app/react/axis-view-icon.tsx` -> `core/config.ts`
- `app/react/home.tsx` -> `view/scene/examples.ts`
- `app/react/inspector/inspector.tsx` -> `app/hooks/use-mobile.ts`
- `app/react/lens-row.tsx` -> `view/camera/fly.ts`
- `app/react/lens-row.tsx` -> `core/config.ts`
- `app/react/player-bar.tsx` -> `view/playback/readout-gate.ts`
- `app/react/press.ts` -> `view/camera/fly.ts`
- `app/react/style-panel/detection-view.ts` -> `read/structure/label-elements.ts`
- `app/react/toolbar.tsx` -> `view/camera/fly.ts`
- `app/react/type-map-form.tsx` -> `core/errors.ts`
- `app/react/type-map-form.tsx` -> `read/structure/types.ts`
- `app/shell/capture-api.ts` -> `view/scene/examples.ts`
- `app/shell/export.ts` -> `view/export/settings.ts`
- `app/shell/export.ts` -> `view/render/triad.ts`
- `app/shell/export.ts` -> `view/render/triad3d.ts`
- `app/shell/export.ts` -> `view/trace/traced.ts`
- `app/shell/home.ts` -> `core/errors.ts`
- `app/shell/home.ts` -> `view/scene/examples.ts`
- `app/shell/home.ts` -> `view/scene/source.ts`
- `app/shell/keyboard.ts` -> `view/camera/fly.ts`
- `app/shell/keyboard.ts` -> `core/config.ts`
- `app/shell/live.ts` -> `view/export/settings.ts`
- `app/shell/live.ts` -> `view/scene/source.ts`
- `app/shell/loader.ts` -> `core/errors.ts`
- `app/shell/loader.ts` -> `view/scene/source.ts`
- `app/shell/openers.ts` -> `view/scene/drop.ts`
- `app/shell/show-tab.ts` -> `view/scene/fetch.ts`
- `app/shell/show-tab.ts` -> `view/scene/read.ts`
- `app/shell/show-tab.ts` -> `view/scene/source.ts`
- `app/shell/show-tab.ts` -> `read/structure/types.ts`
- `app/stage/picking.ts` -> `core/config.ts`
- `app/stage/pivot.ts` -> `core/config.ts`
- `app/stage/presenter.ts` -> `view/playback/present-rules.ts`
- `app/stage/stage.ts` -> `view/render/quality-apply.ts`
- `app/stage/stage.ts` -> `view/scene/load.ts`
- `app/stage/views.ts` -> `core/config.ts`
- `app/tab/read-graph.ts` -> `core/errors.ts`
- `app/tab/read-graph.ts` -> `view/scene/source.ts`
- `app/tab/read-input.ts` -> `read/structure/label-elements.ts`
- `app/tab/structure-load.ts` -> `read/binary/first.ts`
- `app/tab/structure-load.ts` -> `read/binary/formats.ts`
- `app/tab/structure-load.ts` -> `read/binary/steps.ts`
- `app/tab/structure-load.ts` -> `core/errors.ts`
- `app/tab/structure-load.ts` -> `view/scene/drop.ts`
- `app/tab/structure-load.ts` -> `view/scene/read.ts`
- `app/tab/structure-load.ts` -> `read/structure/far-atoms.ts`
- `app/tab/structure-load.ts` -> `read/structure/format-guess.ts`
- `app/tab/structure-load.ts` -> `read/structure/label-elements.ts`
- `app/tab/trajectory-load.ts` -> `core/errors.ts`
- `app/tab/trajectory-load.ts` -> `build/motion/frame-count.ts`
- `app/tab/trajectory-request.ts` -> `read/structure/read-prep.ts`
- `app/tab/trajectory-request.ts` -> `build/trajectory/read-context.ts`
- `app/tab/trajectory-session.ts` -> `core/errors.ts`
- `app/tab/trajectory-session.ts` -> `build/trajectory/read-context.ts`
- `app/tab/type-resolution.ts` -> `core/errors.ts`
- `app/tab/type-resolution.ts` -> `read/structure/types.ts`
- `build/compiler/entry.ts` -> `read/structure/fastatoms-readers.ts`
- `build/compiler/entry.ts` -> `read/structure/fastatoms.ts`
- `build/compiler/entry.ts` -> `read/structure/partial.ts`
- `build/config/datafile.ts` -> `core/errors.ts`
- `build/motion/entry.ts` -> `read/binary/chemfiles.ts`
- `build/motion/entry.ts` -> `read/binary/steps.ts`
- `build/motion/entry.ts` -> `core/errors.ts`
- `build/motion/entry.ts` -> `read/structure/fastatoms.ts`
- `build/motion/entry.ts` -> `build/trajectory/binary-source.ts`
- `build/motion/entry.ts` -> `build/trajectory/frame-source.ts`
- `build/motion/parse-batch.ts` -> `core/errors.ts`
- `build/motion/parse-worker.ts` -> `core/errors.ts`
- `build/motion/parse-batch.ts` -> `read/structure/read-types.ts`
- `build/motion/parse-worker.ts` -> `read/structure/fastatoms.ts`
- `build/motion/parse-worker.ts` -> `read/structure/read-types.ts`
- `build/motion/pool-protocol.ts` -> `read/structure/read-types.ts`
- `build/motion/pool.ts` -> `read/structure/read-types.ts`
- `build/motion/pool.ts` -> `build/trajectory/batch-size.ts`
- `build/motion/protocol.ts` -> `read/binary/first.ts`
- `build/motion/protocol.ts` -> `build/trajectory/read-context.ts`
- `app/tab/trajectory-run.ts` -> `build/engine/frame-window.ts`
- `build/motion/replay-decoder.ts` -> `read/structure/read-types.ts`
- `build/motion/run-driver.ts` -> `core/errors.ts`
- `build/motion/run-read.ts` -> `core/errors.ts`
- `build/trajectory/binary-source.ts` -> `read/binary/formats.ts`
- `build/trajectory/binary-source.ts` -> `read/binary/steps.ts`
- `build/trajectory/binary-source.ts` -> `read/structure/read-types.ts`
- `build/trajectory/frame-replay.ts` -> `read/structure/read-types.ts`
- `build/trajectory/frame-source.ts` -> `read/structure/read-types.ts`
- `build/trajectory/gzip-decode.ts` -> `read/structure/read-types.ts`
- `build/trajectory/gzip-replay-index.ts` -> `read/structure/read-types.ts`
- `build/trajectory/read-context.ts` -> `read/binary/steps.ts`
- `build/trajectory/read-context.ts` -> `read/structure/read-prep.ts`
- `build/trajectory/read-context.ts` -> `read/structure/read-types.ts`
- `build/trajectory/read-job.ts` -> `core/errors.ts`
- `build/trajectory/read-job.ts` -> `build/motion/pool-protocol.ts`
- `build/trajectory/read-job.ts` -> `read/structure/decode/topology-atoms.ts`
- `build/trajectory/read-job.ts` -> `read/structure/read-types.ts`
- `build/trajectory/read-replay.ts` -> `read/structure/read-types.ts`
- `build/trajectory/refs.ts` -> `read/binary/steps.ts`
- `core/bytes/source.ts` -> `core/errors.ts`
- `core/geom/dashes.ts` -> `core/config.ts`
- `read/binary/chemfiles.ts` -> `core/errors.ts`
- `read/structure/decode/chemfiles.ts` -> `read/binary/chemfiles.ts`
- `read/structure/decode/chemfiles.ts` -> `read/binary/first.ts`
- `read/structure/decode/chemfiles.ts` -> `read/binary/formats.ts`
- `read/structure/decode/chemfiles.ts` -> `read/binary/steps.ts`
- `read/structure/decode/chemfiles.ts` -> `core/errors.ts`
- `read/structure/decode/index.ts` -> `read/binary/chemfiles.ts`
- `read/structure/decode/index.ts` -> `read/binary/formats.ts`
- `read/structure/decode/read-frames.ts` -> `core/errors.ts`
- `view/camera/fly.ts` -> `core/config.ts`
- `view/camera/framing.ts` -> `core/config.ts`
- `view/camera/rig.ts` -> `core/config.ts`
- `view/camera/view-state.ts` -> `core/config.ts`
- `view/camera/view.ts` -> `core/config.ts`
- `view/draw-data/forms.ts` -> `core/config.ts`
- `view/draw-data/slot-forms.ts` -> `core/config.ts`
- `view/export/settings.ts` -> `view/camera/framing.ts`
- `view/export/view.ts` -> `view/camera/framing.ts`
- `view/export/view.ts` -> `core/config.ts`
- `view/playback/clock.ts` -> `build/trajectory/store.ts`
- `view/playback/model.ts` -> `build/trajectory/store.ts`
- `view/render/draw.ts` -> `core/config.ts`
- `view/render/impostor.ts` -> `core/config.ts`
- `view/render/loop.ts` -> `view/camera/fly.ts`
- `view/render/loop.ts` -> `view/camera/framing.ts`
- `view/render/loop.ts` -> `core/config.ts`
- `view/render/placement-glsl.ts` -> `core/config.ts`
- `view/render/toon.ts` -> `core/config.ts`
- `view/render/toon-materials.ts` -> `core/config.ts`
- `view/render/triad-layout.ts` -> `core/config.ts`
- `view/render/triad-model.ts` -> `core/config.ts`
- `view/render/triad.ts` -> `core/config.ts`
- `view/render/triad3d.ts` -> `core/config.ts`
- `view/scene/drop.ts` -> `read/binary/formats.ts`
- `view/scene/load.ts` -> `view/camera/framing.ts`
- `view/scene/motion-client.ts` -> `core/errors.ts`
- `view/scene/motion-client.ts` -> `build/trajectory/read-context.ts`
- `view/scene/read.ts` -> `core/errors.ts`
- `view/state.ts` -> `core/config.ts`
- `view/trace/passes.ts` -> `core/config.ts`
- `view/trace/passes.ts` -> `view/render/toon.ts`
- `view/trace/regions.ts` -> `core/config.ts`
- `view/trace/traced.ts` -> `core/config.ts`
- `view/trace/triad-trace.ts` -> `core/config.ts`
- `view/trace/triad-trace.ts` -> `view/render/triad-layout.ts`
- `view/trace/triad-trace.ts` -> `view/render/triad-model.ts`

## Code rules

- One value, one object. A value that a request carries through more than two layers goes into that request's
  context object (for a trajectory read: `ReadContext`; for a compile: `DisplayBox` and the frame 1 compile result),
  never as one more positional parameter in every signature on the way.
- One owner per piece of state. A module-level signal or singleton has one writer module; others read it or call
  the owner. No flag that guesses who changed a signal.
- One index space per atom set. The file index is the atom's index everywhere (nothing is renumbered, far atoms
  stay: they are left out of the neighbor search and site building by a `FarMask`); the point id and the ref are converted in one
  module (`atom-identity`), not by hand at each use.
- One rule, one function. The run compile and the static compile share rule helpers such as `bondMatches`; the run also tracks when bonds form and break across frames. Python and the page
  are kept equal by parity tests until one compiler remains.
- Browser tests find elements by `data-testid` where one exists. Some Tweakpane helpers find folders and rows by their visible labels and the library's classes.

## Change map

Read this page, then the area README and the part's design page, then the one contract or [ui.md](ui.md) section the change touches. Not the rest.

| Change | Area | Read first |
|---|---|---|
| a file format or reader rule | [`web/src/read/structure/`](../web/src/read/structure), [`src/gemmy/readers/`](../src/gemmy/readers) | [structure README](../web/src/read/structure/README.md), [readers README](../src/gemmy/readers/README.md); [design/read.md](design/read.md); [plans/reader-contract.md](plans/reader-contract.md) (the rule) |
| where a frame ends (the scanner) | [`web/src/read/scan/`](../web/src/read/scan), [`src/gemmy/readers/scan/`](../src/gemmy/readers/scan) | [scan README](../web/src/read/scan/README.md) (the spec), then the [Python mirror's](../src/gemmy/readers/scan/README.md); [design/read.md](design/read.md) (its state machines) |
| what a static scene contains | [`web/src/build/compile/`](../web/src/build/compile), [`web/src/build/rules/`](../web/src/build/rules), [`web/src/build/schemes/`](../web/src/build/schemes), [`src/gemmy/compile/`](../src/gemmy/compile) | [compile README](../web/src/build/compile/README.md), [Python compile README](../src/gemmy/compile/README.md); [design/data-model.md](design/data-model.md); the scene contract [scene_file.py](../src/gemmy/model/scene_file.py) |
| a config key or rule | [`build/config/config.ts`](../web/src/build/config/config.ts), `config.py` | [design/cascade.md](design/cascade.md); both compile READMEs; [defaults.json](../src/gemmy/defaults.json) |
| how a trajectory is read, compiled or played | [`web/src/build/trajectory/`](../web/src/build/trajectory), [`motion/`](../web/src/build/motion), [`engine/`](../web/src/build/engine), [`playback/`](../web/src/view/playback) | [trajectory README](../web/src/build/trajectory/README.md); [design/read.md](design/read.md), [design/presenter.md](design/presenter.md); [plans/motion.md](plans/motion.md) for the record |
| how the page looks or behaves | [`web/src/app/stage/`](../web/src/app/stage), [`web/src/app/tab/`](../web/src/app/tab), [`web/src/app/shell/`](../web/src/app/shell), [`web/src/app/react/`](../web/src/app/react) | [stage](../web/src/app/stage/README.md), [tab](../web/src/app/tab/README.md) and [shell](../web/src/app/shell/README.md) READMEs; [design/presenter.md](design/presenter.md); for what an edit or a finished job runs again, [design/session.md](design/session.md) and [design/graph.md](design/graph.md); [ui.md](ui.md), the section for that panel (its contents list is at the top) |
| the page's structure, build, hosted site | `web/` | [web README](../web/README.md) |
| Blender output | [`src/gemmy/render/`](../src/gemmy/render) | [render README](../src/gemmy/render/README.md) |

Tests to run. Which tests a change needs, by area, is [tests/areas.toml](../tests/areas.toml) (the sources, the dependencies and the test
files of each area); `scripts/check.sh --affected` reads it. Read the map there, not a copy of it here; [testing.md](testing.md)
says how the selection works.

## See also

- [design/data-model.md](design/data-model.md), [design/read.md](design/read.md), [design/cascade.md](design/cascade.md), [design/presenter.md](design/presenter.md), [design/session.md](design/session.md): one page per part of the pipeline.
- [ui.md](ui.md): the viewer's layout and behavior rules.
- [testing.md](testing.md): which test goes where, and how `--affected` selects them.
- [../CLAUDE.md](../CLAUDE.md): the Python module map and import rules.
- Area READMEs: [web/README.md](../web/README.md), [structure](../web/src/read/structure/README.md), [scan](../web/src/read/scan/README.md), [compile](../web/src/build/compile/README.md), [trajectory](../web/src/build/trajectory/README.md), [stage](../web/src/app/stage/README.md), [tab](../web/src/app/tab/README.md), [shell](../web/src/app/shell/README.md), [render](../src/gemmy/render/README.md).

## References

- [plans/data-model-end-state.md](plans/data-model-end-state.md): the target shape this page's diagram comes from, including
  its two further rules (every item published as revisions; memory bounded by windows).
- The founding shape: the first commit (cd0e8fca, 2026-04-01) split the work into two phases around `scene.json`, and the
  second (bfdb7cfa) tested the boundary and judged a second renderer addable without touching compile logic.
- [plans/](plans/): the data-model transition, the phase contracts and the design records.
- The release-2 entanglement audit (2026-11-30) measured the state this page describes: its reports and re-runnable scripts are in the side-session notes folder (the notes audit-1-coupling, audit-2-structure and audit-3-duplication).
- [archive/](archive/): dated decisions, review findings and build notes (`motion-log.md`, `trajectory-clean-design-log.md`, `ui-decisions.md`), and the finished browser-compile plan and its stage designs (`ts-compile.md`, `ts-compile-stage4.md`, `stage6-panel.md`). Read them only to learn why a rule is what it is. A `§10.x` or `§11.x` in a code comment points into `motion-log.md`.
- [plans/reader-contract.md](plans/reader-contract.md): the rules each reader meets.
- [plans/motion.md](plans/motion.md): the record of the trajectory design.
