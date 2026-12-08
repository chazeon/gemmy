# compile/: structure + config to a scene, in the page

Layer 3: the static compile. The engine (the run compile, layer 4) is `../engine/`; it
imports this area, never the other way. The TypeScript twin of `src/gemmy/compile/` and `config.py` spans
`build/compile/`, `build/rules/` and `build/config/`. No DOM, no worker globals: it runs in node, the page, `compile.js` and the motion worker.

## Owns

- The compile config and its edits live in `../config/` (layer 3, beside this area): the schema, the file form and the
  style panel's `config-edit-*.ts`. This area reads them; `config/` imports `schemes/`, core modules and the `Structure` type, never this area or `rules/`.
- The stages the compile shares: `sites.ts` prepares the base sites, `selection.ts` resolves refs and centers, `clusters.ts`
  finds rings and molecules, `displacements.ts` makes the arrows, and `labels.ts` applies the label overrides. The engine
  (`../engine/`) runs them for a structure's one frame. README's "Which atoms are shown" is the rule. The rule book the stages
  call (`lattice`, `sites`, `bonds`, `polyhedra`, `hull`, `rule-styles`) is `../rules/` (layer 3, beside this area and
  `../config/`); this area imports it, never the other way.
- Colors and materials: `../rules/style-resolve.ts` and `../rules/material-table.ts` (the one color resolver: `styleOf`,
  `Coloring`). The schemes are `../schemes/` (layer 2): `color-schemes.ts` (built from `src/gemmy/schemes/*.json`),
  `color-math.ts`, `registry.ts`, and `structure-kind.ts` (a structure's kind and its Auto scheme). The defaults for a structure opened without a config
  (bond, shape and ring rules, detection) are in `../detect/`; `config-kind.ts` is in `../config/`.
- The pair distances are in `../detect/pair-distances.ts`. The hull cache (`web/test/support/hull-cache.ts`) is built and tested, not wired into the run compile.

## Entry points

The page compiles a structure with `compileStructure` in `web/src/build/compiler/entry.ts` (`compile.js`,
`__gemmyCompiler`), which reads the label and displacement files (`loadLabels`, `loadVectors` in `pipeline.ts`) and runs
the engine's `compileStructureFrame`, giving a document. `../config/files.ts` picks the sidecar
config and label files by name.

## Rules

- The scene contract is `src/gemmy/model/scene.py`; the config contract is `src/gemmy/config.py` and the defaults file `src/gemmy/defaults.json` (`config-resolve.ts` fills a parsed config from it).
  A key added to one is added to the other in the same step, strict (`extra="forbid"`).
- Add a stage as a file and wire it into `../engine/assemble-frame.ts` (and the trajectory stages in `../engine/`), not as a
  branch in an existing stage.
- The engine and the static compile call the same function for a rule (`docs/architecture.md`, "Code rules").
- The window and element rules are `docs/ui.md` ("Style panel: the window model", "Colors: the config holds only
  choices"); the style panel's nodes are in `web/src/app/react/style-panel/`.
- Imports: layer 3 and below only (`docs/architecture.md`); no three, react, `app/react/`, `app/stage/`, `app/tab/`, `app/shell/`, DOM
  global or worker global; stages take a `NeighborSource`, never the wasm reader (`tests/always/test_ts_boundaries.py`).

## Tests

`tests/compile/test_ts_compile.py` (whole-scene parity, every fixture and small example, also with each scheme),
`tests/structure/test_ts_stages.py`, `tests/compile/test_ts_clusters.py`, `tests/config/test_ts_config.py`,
`tests/config/test_ts_config_edit.py` and `tests/detect/test_ts_default_rules.py`.
The rule book's stage tests (`test_ts_sites.py`, `test_ts_bonds.py`, `test_ts_materials.py`) belong to the `rules` area, and
the color schemes' (`test_ts_color_schemes.py`) to the `schemes` area, both in `tests/areas.toml`. The engine's
tests are listed in `web/src/build/engine/README.md`.

## Twin

`src/gemmy/compile/` (`src/gemmy/compile/README.md`) and `config.py`. Parity: `test_ts_compile.py` compares the full
scene; the stage tests compare each stage on the inputs Python really passes it. Python is the reference for the static
compile; the engine (`../engine/`) has no Python twin. Python and this compile are kept equal by these tests until one
compiler remains.
