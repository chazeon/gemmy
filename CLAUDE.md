# CLAUDE.md

gemmy compiles a structure file and a TOML or JSON config into `scene.json` outside Blender,
then renders that scene inside Blender. Minimum Blender: 4.2 LTS (Python 3.11).

Read `docs/architecture.md` first: it maps a change to its area README, and each area README names the one contract
or `docs/ui.md` section to read next.

## Check command (run before every commit)

Which test goes where, what to run when, and the rules every test keeps: `docs/testing.md`.

    scripts/check.sh      # ruff format and lint, parallel randomized pytest; with node it builds the viewer and also runs tsc, Biome and Vitest; all must pass
    scripts/check.sh --browser   # also the viewer in headless Chrome (Playwright: npm --prefix web run e2e, specs in web/e2e/); --blender for the Blender suite
    scripts/check.sh --slow      # also the slow tests, and the scanner differential and strategy tests at 3,000 examples per layout (about a minute)

The pre-commit hook (`scripts/hooks/pre-commit`: ruff on staged Python, Biome on staged viewer source) is enabled per
clone with `git config core.hooksPath scripts/hooks`.

## Module map (src/gemmy/)

Data shapes, defined once as plain frozen stdlib dataclasses (importable in Blender, never import pydantic):
- `model/wire.py`: the wire vocabulary the scene shares with its parts: vectors, colors, the literal types, `Strict` (sets `__pydantic_config__ = {"extra": "forbid"}` so TypeAdapter rejects unknown keys), `MaterialStyle`, `CellBox`, and `from_dict` (generic JSON -> dataclass, used by Blender).
- `model/scene.py`: `Scene` and its parts, `validate_scene` (shape, key grammar, references, faces); `model/scene_file.py`: `load_scene`, `save_scene`, `scene_to_dict`.
- `settings.py`: `RenderSettings` (what the user writes; field `metadata` holds numeric bounds, attribute docstrings become `--help` text), `RenderPlan` (resolved; `RenderSettings.resolve`), `load_plan`, `check_settings`. `Quality`, `Axes`, `PolyhedronStyle`, `ArrowStyle` are shared by both.
- `geom.py`: stdlib vector/rotation/look-at/cylinder/arrow/dash/dot/bounds/shrink/screen-direction/axis-label math. The Blender backend uses these helpers for transforms and mesh geometry, then creates and places Blender objects.
- `color_schemes.py`: the element color schemes (`schemes/*.json`, `element_radii.json`, shared with the viewer), `element_table`, Auto's rule (`resolve_scheme`).
- `datafile.py`: `read_data`, TOML (`.toml`, stdlib tomllib) or JSON for every user-written file (config, settings, labels, displacements).

Outer process (may use numpy/scipy/ASE/pydantic):
- `config.py`: compile config (pydantic models, aliases, RGB coercion) and validation: `validate_settings` (TypeAdapter + the plain checks).
- `readers/`: `load_structure` (the loader only); `selection` (`READERS`, `problem(name)`, the choice once per process: `fastatoms` when usable, else `ase` with a warning, or `GEMMY_READER`; `reset_reader_choice` for tests); the backends `ase_reader` and `fastatoms_reader` (ASE meets docs/plans/reader-contract.md except where its strict xfail in tests/readers/test_reader_contract.py names a rule); `record` (`Structure`, `AtomRecord`); `formats` (format by content, then name; gzip by magic bytes; `LAMMPS_FORMATS`, `FASTATOMS_FORMATS`); `species_text` (POSCAR and extxyz species); `md_text` (a PDB's or GRO's first-frame atoms as chemfiles gives them: residues by membership, labels, elements); `lammps_data` (data files: normalized text, type labels, Masses); `lammps_dump` (dump text: first complete frame); `typemap` (the LAMMPS map and the no-map rule). Compile side.
- `cli.py` (`compile`, `render`, `view`, `serve`, and `_run-plan`, the entry used inside Blender), `cli_args.py` (tyro builds the flags from the settings dataclasses; lazily imported, tyro is not available inside Blender).
- `compile/`: the stages that decide which atoms are shown (README, "Which atoms are shown") as plain functions, fixed order written out in `assemble_frame.py`.
  `lattice` (numpy: offsets, snap/wrap, box shifts, limits, convex hull) · `sites` (Site, snap/wrap, display box, limits, name matching, `point_key`) · `bonds` (neighbors, the search cutoff, rules, detection, completion) · `polyhedra` · `selection` (labels/indices/shell_of; separate from `sites` because it needs `polyhedra`) · `labels` (sources + applying) · `displacements` · `materials` (element style, material variants, visibility) · `frame_facts` (one frame's facts) · `assemble_frame` (`compile_structure`, the keyed one-frame compile) · `pipeline` (`compile_scene`, `compile_scene_from_files`, `compile_to_json`).

Render side (stdlib, plus Blender's `bpy` and `mathutils`, both imported lazily):
- `render/`: `walk` (`render_plan`, `build_scene_with_backend`) · `runner` (shared drawing helpers `walk` calls) · `protocols` (the backend Protocols `Geometry`/`Stage`, `AxesSpec`) · `looks` (look presets, named views, framing) · `materials` (scene material -> `ShaderSpec`) · `launch` (find and spawn Blender).
- `view.py` (`gemmy view`, stdlib only): writes the viewer page from `viewer/` (built files, see `web/` below); `site.py` is the hosted site (`gemmy view --hosted`: one root viewer page, shared assets, and a data folder per scene); `serve.py` is the live preview.
- `web/` (dev only, not in the wheel): the viewer. Plain TypeScript under `web/src` draws the canvas; the overlay is React in `web/src/app/react`, with shadcn/ui components in `web/src/app/react/ui` on Tailwind v4 (`tailwind.css`). `page.html` and `style.css` are the page's own. `npm --prefix web run build` writes the built `viewer.js`, `compile.js` (the structure compiler: only a page with a `gemmy-compiler` meta loads it), `motion.js` (the trajectory worker, `web/src/build/motion`: only a page with a `gemmy-motion` meta loads it), `chemfiles.mjs` (the on-demand chemfiles reader), `gzindex.mjs` (the seekable-gzip module, loaded on demand for gzip seeks and multi-member files; the single-file page bundles it), `page.html` and `style.css` into `src/gemmy/viewer/`, which is gitignored (never committed, never edited): `scripts/worktree-setup.sh`, `scripts/check.sh`, `scripts/build_site.sh` and the wheel/sdist build (`setup.py`) build it, and the tests marked `viewer` or `slow` build it once if it is missing (they skip without node, and fail under `GEMMY_STRICT=1`, which check.sh sets). `gemmy view` without it says to run the build. `npm --prefix web run check` is tsc. `web/test/entries/<area>.ts` is what the Python tests that run node bundle (a test module names its entry: `ts_entry("engine")` in `tests/ts_bundle.py`, `viewer_entry("camera")` in `tests/viewer_bundle.py`); `web/test/support/` holds helpers two entries share. Vitest runs `web/test/<area>/*.test.ts` directly. `web/README.md` has the structure.
- `web/src/read/structure/`: the fastatoms reader, from structure file text to `Structure`. Standalone PDB, GRO and TPR files go through chemfiles in `web/src/read/binary/`. `head.ts` is a file's head read: its first frame, with its format and types prompts (the last complete frame it scanned, when the head is over the size cap); its scan is `head-scan.ts`, its frame 1 decode `head-decode.ts`, its census and ids `head-census.ts`. `fastatoms.ts` is the wasm setup and content guess. The modules that import the vendored fastatoms directly are `fastatoms.ts`, `neighbors.ts`, `web/src/read/structure/decode/fastatoms.ts`, `web/src/read/structure/decode/dump.ts`, `web/src/read/structure/decode/fill.ts` and `web/src/read/structure/decode/read-frames.ts`. `decode/` holds one adapter per backend (`createDecoder` in `index.ts`; `dump.ts`, `fill.ts`, `read-frames.ts`) for a trajectory's batches. `normalize/` applies the read's rules to the decoded runs (`normalizeHead`, `normalizeBatch`, `unwrapStep`). `read-prep.ts` is what the single read and the decoder share. `readers.ts` is the readers table, one row per format and its name matching. `types.ts` is the type map for LAMMPS types; `lammps-data.ts` (text) and `read/structure/decode/dump.ts` (bytes) hold the LAMMPS rules fastatoms does not meet, as `readers/lammps_data.py` and `lammps_dump.py`; `species-text.ts` as `readers/species_text.py`. `structure.ts` is the `Structure` type; `neighbors.ts` the unit cell, its neighbor pairs and the far atoms. The element table is `core/model/elements.ts`, the made-up box of a file with no cell `core/geom/made-up-box.ts`, and a binary file's element guess `read/binary/element-guess.ts`. `web/src/read/gzip/` (layer 1) is every gzip read: `source.ts` opens bytes through the browser's native inflate and reads every member, and the scan and byte-range replay run over `gzindex.mjs` (zlib's zran method, built from `web/native/gzindex`): `byte-index`, `cursor`, `module` (with `load-module` and `bundled-module`, the on-demand and the single-file loads), `indexer`, `restarter`, `points`, `error`.
- `web/src/build/compile/`: the static compile (layer 3), the TS twin of `compile/`, checked by `tests/*/test_ts_*.py`. `pipeline.ts` loads the label and displacement sidecars; `web/src/build/engine/assemble-frame.ts` runs the stages. The rule book `compile/` and `engine/` share is `web/src/build/rules/` (layer 3, beside `config/`): `sites`, `bonds`, `polyhedra`, `lattice`, `hull`, `rule-styles`, `style-resolve.ts` (the one color resolver: `styleOf`, `Coloring`, as `compile/materials.py` is) and `material-table.ts` (beside Python's `materials.py`). `web/src/build/schemes/` (layer 2): `color-schemes.ts` builds the scheme tables from the JSON files in `src/gemmy/schemes/` (one per element color scheme: VESTA and Jmol from `scripts/gen_element_styles.py`, the derived themes from `scripts/gen_themes.py`; `src/gemmy/color_schemes.py` reads the same files and `element_radii.json`), `registry.ts` lists them in dropdown order, `color-math.ts` is the color arithmetic, and `structure-kind.ts` is Auto's rule.
- `web/src/build/config/` (layer 3, beside `compile/`): the compile config as zod schemas (`config.ts`, `config-resolve.ts`, `config-types.ts`, `config-errors.ts`), its file form (`config-export.ts`, `datafile.ts`, `files.ts` picks the sidecar files), `config-kind.ts` (what a config says of the kind), and the style panel's edits `config-edit-*.ts`, one file per concept (`config-edit-draft.ts` holds the shared machinery). `build/config/` imports `build/schemes/` and nothing from `build/compile/` or `build/rules/`; `compile/` and `rules/` import the config.
- `web/src/build/detect/` (layer 4, beside `trajectory/`): the default rules for a structure opened alone or with a config that omits a list (`default-rules.ts`, `default-shapes.ts`, `default-rings.ts`, `default-kind.ts`), the Detect buttons' lists (`detected-lists.ts`) and the pair distances of the style panel (`pair-distances.ts`). It imports `compile/` and `config/`, never the other way.
- `web/src/build/engine/`: the engine (layer 4): one compile for a structure and a run (`assemble-frame.ts`, the `run-*` files, `sample.ts`). It imports `compile/` and `rules/`, never the reverse. The layer table is `docs/architecture.md`, enforced by `tests/always/test_ts_boundaries.py`.
- `web/src/app/react/style-panel/`: the style panel's nodes as data: `pane-model.ts` (the node types), one `*-nodes.ts` per section over `node-helpers.ts`. `tweakpane-adapter.ts` draws them, with `tweakpane-commit.ts` (which changes are user commits) and `eye-icons.ts`.
- `web/src/app/stage/` (layer 8), `web/src/app/tab/` (layer 9) and `web/src/app/shell/` (layer 10): the page's state and its DOM, split by ownership. The stage draws the shown tab; a tab is what it owns; the shell loads, lists and wires the tabs. A tab's runtime is `app/tab/tab-runtime.ts`; its read is a graph of its own (`read-graph.ts`); the structure compiler and sidecar inputs the graph gets from the page are in `trajectory-effects.ts`. `app/tab/color-scheme.ts` is the color scheme this browser remembers: it seeds `scheme.atoms` when a structure is opened without a config.
- `web/src/build/session/` (layer 5, pure): `config-history.ts` (a tab's undo and redo over its config). Its types are in `core/model/session.ts`.
- `web/src/core/graph/` (layer 0): the derived-value engine ([design/graph.md](docs/design/graph.md)). `spec.ts` (nodes, results, jobs), `port.ts` (the `Graph` port), `run.ts` (what both engines share) and `signals-engine.ts`, the only module in `graph/` that imports `@preact/signals-core`; the reference engine is test support (`web/test/support/reference-engine.ts`). It imports nothing above layer 0.
- `web/src/build/derived/` (layer 5): a tab's derived values, the trajectory's nodes (`nodes.ts`) and what the nodes take from outside (`effects.ts`).
- `web/src/build/compiler/`: the compile.js bundle entry (`entry.ts`, registers `__gemmyCompiler`); the viewer loads it in `view/scene/compiler.ts`.
- `web/vendor/fastatoms/`: vendored fastatoms (wasm reader and neighbor lists), built by `scripts/build_fastatoms.sh`, never edited.
- The viewer's UI rules (layout and behavior) are in `docs/ui.md`; UI changes follow it.
- `render/blender/`: one mixin per concern: `atoms` (linked duplicates + Geometry Nodes instancing), `keyed` (keyed geometry for `walk.py`), `primitives`, `materials`, `world` (lights, backdrop, camera), `renderer` (device and engine choice, output), `overlay` (axes triad).
- `scripts/blender_build_scene.py`: sys.path shim only.

Import rules are enforced by `tests/always/test_import_boundaries.py` (a table of rules; edit it when modules move):

| Files | Must not import |
|---|---|
| `geom.py`, `model/*.py`, `settings.py`, `datafile.py`, `view.py`, `site.py`, `serve.py`, `render/**` | ase, numpy, scipy, pydantic, tyro, fastatoms (any scope); compile, readers, config at module level |
| `config.py`, `elements.py` | ase, numpy, scipy at module level |
| `cli.py`, `__init__.py` | heavy packages, tyro, or compile, readers or config modules at module level (import lazily inside functions) |
| `cli_args.py` | numeric stack, pydantic, or compile, readers or config modules at module level (tyro is fine) |
| `readers/*.py` | ase, numpy, scipy, pydantic, tyro, fastatoms at module level (import them inside functions); compile, config, cli |
| `readers/formats.py`, `species_text.py`, `lammps_data.py`, `lammps_dump.py`, `record.py`, `scan/*.py` | the six heavy packages at any scope; compile, readers, config at module level |

## Contracts

- Scene: `model/scene.py` (`SCENE_SCHEMA_VERSION`). Settings and plan: `settings.py`. One definition each in Python. The browser's `Scene` interface (`web/src/core/model/scene.ts`) mirrors the Python `Scene`, and `tests/base/test_model_twins.py` checks that their fields match.
- Scene layout: `rules` (rule names by kind), `materials` (id -> definition), `points` (keyed points; records refer to them by key), `topologies`
  (keyed point-key lists with faces indexed into them), and five keyed collections: `atoms`, `bonds`, `polyhedra`, `clusters` and `arrows` (they refer to point, material and topology keys and rule indices, and an arrow stores its vector inline). A point may carry `ref`, the atom reference users type in configs
  (`"5"` or `"5+1_0_0"`: the unit-cell atom index in the structure file, plus an image shift in whole cells from the wrapped in-cell atom; `selection.parse_site_ref`).
- Backend Protocols: `render/protocols.py`. Config format: `config.py`; shared defaults live in `src/gemmy/defaults.json`, read by `config.py` and bundled into the page by `web/src/build/config/config-resolve.ts`; a few optional fields also default inline in the schema.
- Unknown config, settings or scene keys are errors (pydantic `extra="forbid"` for config and settings; `validate_scene` in `model/scene.py` for scenes); the error path names the key.
- Validation happens in the outer process only; Blender's `load_scene` checks the schema version and decodes the scene with `from_dict`.
- Contract changes go in their own commit, never mixed with feature work. Update golden files
  deliberately in that commit only.

## Tests and golden files

- Pytest and Vitest tests live in their area's folder: `tests/<area>/` and `web/test/<area>/`; Playwright specs live in `web/e2e/` (`docs/testing.md`, "Where tests live").
- Fixtures in `tests/fixtures/` are synthetic, one directory per case. `tests/py-compile/test_golden.py` compares
  normalized compiled scene.json with each `scene.golden.json`.
- Regenerate only deliberately: `GEMMY_UPDATE_GOLDEN=1 uv run pytest tests/py-compile/test_golden.py`;
  explain every golden diff in the commit message.

## Rules

- Add features by adding files or table entries, not by growing central if/elif chains.
- Group by concept: one file per concept, split a file only when it passes ~400 lines. No stub or identity files; no re-exports, shims or compatibility code (move a name, update every call site, delete the old path).
- Do not edit outside your task's files. No drive-by refactors.
- Tests stay green at every commit. Ruff must pass; use `# noqa` or per-file ignores only
  with a comment saying why.
- Never commit research data (real POSCARs, displacement files, renders). Use synthetic fixtures.
  The owner's private data lives in `examples/private/` (gitignored); read it, never `git add -f` it.
  Committed examples (`examples/<name>/`) are public structures: a structure file (POSCAR or extended XYZ), `config.toml` + `config.json` (kept equal by
  a test), README, `render.sh` and `gallery.json` (title and description; the hosted front page's start screen lists
  them; `scripts/build_site.sh` passes them to `gemmy view --hosted` with `--structure`, `--gallery` and `--thumbnails`); no scene.json. Their small README pictures live in `docs/images/`, made by
  `scripts/render_examples.sh`; the two web-viewer pictures by `scripts/render_readme_shots.mjs` (headless Chrome, no Blender). `tests/cli/test_examples.py` compiles them, so keep configs current when keys change.
- Do not push or merge unless asked.
- The first frame of a file is "frame 1" in prose and `firstFrame` in identifiers; frame indices in arrays stay 0-based.

## Workflow

- Work in a git worktree on its own branch.
- A new worktree: run `scripts/worktree-setup.sh` once. It runs `uv sync --group fastatoms` (a .venv per worktree, because the
  editable install points at its own src; the fastatoms group is needed by strict mode, see check.sh) and, when npm is present, keeps an installed `web/node_modules` or links the main checkout's when the two
  `web/package-lock.json` files match, else runs `npm ci`; then it builds the viewer. Measured: warm setup 0.5 s; cold caches, uv sync 2.7 s and
  npm ci 2.9 s. Never run `npm install` or `npm ci` inside a linked worktree: it changes the main checkout's modules too.
- One concern per commit; message `<step>: <goal>` plus a short body.
- End every commit message with:

      Claude-Session: <session url>
