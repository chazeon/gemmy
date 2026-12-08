# Boundaries

What each area of the page offers the others, and what it keeps to itself. The layer table in
[architecture.md](../architecture.md) says who may import whom; this page says what may be imported. An area is a folder
under a band in `web/src` (`build/compile`), or a file directly in one (`core/config.ts`); its public
modules are the only files another area imports.

## The problem

Measured on 2026-12-04 (commit 08e90155, `web/src`): most areas have no inside. Another area imports 33 of `compile`'s 48
modules, 38 of `ui`'s 56, 11 of `motion-compile`'s 18, 21 of `structure`'s 42 and 6 of `graph`'s 7. For contrast, the
overlay (`react`) exposes 1 of 78 modules and the SVG export (`trace`) 2 of 14. When every file is public, the code that
uses an area learns how it works, not what it does, and the mixed, deep import lists in files such as
`build/derived/nodes.ts` follow.

The cross-area imports fall into three kinds, and each has a different remedy.

```mermaid
flowchart LR
  subgraph lib["libraries (intended)"]
    rulebook["shared rule book<br/>(build/rules: sites, bonds,<br/>polyhedra, lattice, hull)"]
    edits["config edits<br/>(build/config: config-edit-*)"]
    shapes["model, geom, lib, bytes"]
  end
  subgraph leak["orchestration leaks"]
    whole["graph -> motion-compile:<br/>how a whole-run scene is built"]
    batch["trajectory -> structure:<br/>how a batch is normalized"]
  end
  subgraph bag["view models in the former ui (before B5)"]
    vm["react -> ui:<br/>38 modules for the overlay"]
  end
  lib -->|"name the public modules"| fix1["kept, declared"]
  leak -->|"move the recipe into its owner"| fix2["one entry per job"]
  bag -->|"split ui by concept"| fix3["tab, stage, page"]
```

### Libraries, intended

- The rule book: the static compile and the engine share `build/rules/`, on purpose: the engine and the static compile apply
  one rule through one function (architecture.md, "One rule, one function"). The engine also uses `clusters`, `displacements`,
  `labels`, `selection` and `sites` from `build/compile/`.
- Config edits: the style panel (`react`) imports the `config-edit-*` modules from `build/config/`, one per concept, on purpose.
- `model`, `geom`, `lib`, `bytes`: shared shapes and math.

These stay. What is missing is a declaration: the public modules of each area, in one table, so that a new import of
another file is a visible decision.

### Orchestration leaks

An area that uses another's internals step by step is doing the other area's job.

- The derived graph (`build/derived/nodes.ts`) originally called `motion-compile`'s B2 entries (`bakeRulesFor`,
  `canRetuneBake`, `sameBakeRules`, `placeFrames`, `wanderScanKey`, `scanWanderHitsSteps`, `buildWholeRunSteps`). Phase 4
  replaced `motion-compile` with `build/engine/` in the motion worker, so `build/derived/nodes.ts` now produces `runInputs`
  (config, label and displacement files, rule ids) and holds no run-compile recipe.
- The ordered read (`build/trajectory/read-job.ts`) calls the normalizer's entries (B3, built): `normalizeHead`,
  `carryNativeBatch` and `normalizeDecodedNative`, and imports `governingHeader` from `read/scan/governing.ts`.
- Not leaks, though they look like them: `app/shell/export.ts` uses `build/config/files.ts` for the file-name convention that config
  discovery shares, and `app/react/style-panel/panel-facts.ts` asks `build/detect/pair-distances.ts` on demand, at the panel's own cutoff and cached
  by its own keys; folding that query into every compile would change when it runs. `read/structure/bond-windows.ts` and
  `read/structure/atom-identity.ts` are intended libraries.

### View models in `ui`

Before B5, `ui` held 56 modules, and other areas imported 38 of them (the overlay 33, `main.ts` 12, with overlap). `ui`
was three things at once: the tab, the stage, and the page wiring with the overlay's view models. B5 split it by concept.
Today `app/stage/` (layer 8), `app/tab/` (layer 9) and `app/shell/` (layer 10) hold those areas. Page-wide leaves are in
`view/page/`, and overlay-only helpers are under `app/react/`. `hooks`, `react` and `main.ts` occupy layers 11, 12 and 13.

### `graph` at two levels

`graph/` held a domain-free engine (`spec`, `port`, `run`, `signals-engine`) and the trajectory's nodes, which knew
`compile` and `motion-compile`. Built (B4): the engine stays in `web/src/core/graph/` at layer 0 beside `lib`; the nodes, their
config slices and their effects are `web/src/build/derived/` at layer 5, calling only the public entries of the areas below.

## Entries (from the review of 2026-12-04)

**B2, `motion-compile`'s whole-run recipe.** Offered: `bakeRulesFor(firstFrame, config, atomCount)`, `sameBakeRules`,
`canRetuneBake(before, after)` (the retune rule beside the bake contract, replacing `sameExceptTuning` and
`MAX_TUNED_HYSTERESIS` at the call site), `placeFrames(frames, centering)` (it owns the copy), `wanderScanKey(input)`,
`scanWanderHitsSteps(input)` and `buildWholeRunSteps(input, pairs, hits)`. The graph keeps what is execution: the frame
revision in keys, the worker's lifetime, the injected sliced runner, and composing the scan key with the frame revision.
(Superseded in phase 4 when `motion-compile` was replaced by `build/engine/` in the motion worker and `setFrameShifts` was removed.)

**B3, the normalizer's batch entries. Built.** Three, because the callers do three different things:
`normalizeDecodedNative({ decoded, first, context, state })` (ordered normalization, returning the good prefix and the first
failure), `normalizeIndependentNative(decoded, first, context)` (the parse worker), and
`carryNativeBatch(batch, state, context)` (stitching, adding whole-cell offsets to each frame's image flags). `normalizeHead` stays (binary topology enrichment runs beforehand via `withAtomsOf` in `read/structure/decode/topology-atoms.ts`). B3 first needed a contract move, which is done: `NativeBatch`, `NormalizedBatch` and `TrajectoryFrame` live in `core/model/frames.ts`,
the wire envelope stays in `build/motion/pool-protocol.ts`, `batchOffset` lives in `read/structure/normalize/unwrap.ts`,
and `governingHeader` lives in `read/scan/governing.ts`.

**B4, `graph`. Built.** `spec`, `port`, `run` and `signals-engine` are at layer 0 (`web/src/core/graph/`), importing nothing above
it; the trajectory nodes, the config slices and the injected effects are `web/src/build/derived/` at layer 5. The engine's
conformance test stays with the engine (`graph-conformance`); the trajectory's (`graph-trajectory`) moves with `derived`.

**B5, `ui`. Decided (lead, 2026-12-05). Built.** The former ui folder (57 files) became three areas by ownership and the direction of
calls, **shell -> tab -> stage -> page/ and below**; react imports all three, none imports react.

| Area | Layer | Holds |
|---|---|---|
| `stage` | 8 | what draws the shown tab: `stage`, `picking`, `highlight`, `click`, `committed`, `presenter`, `trajectory-motion`, `readout`, `readout-center`, `views`, `pivot`, `share`, `copy-link-note`, `run-install` |
| `tab` | 9 | one tab and what it owns: `tab-runtime`, `read-graph`, `read-input`, `structure-load`, `structure-model`, `load-budgets`, `trajectory-session`, `trajectory-load`, `trajectory-effects`, `trajectory-request`, `sliced-run`, `type-resolution`, `type-presets`, `type-presets-file`, `type-preset-store`, `panel-state`, `color-scheme`, and the new `style-pick` |
| `shell` | 10 | the page shell: `loader` (split: `show-tab` takes presenting a tab), `tab-model`, `tab-bar`, `open-files`, `openers`, `home`, `help`, `keyboard`, `history-keys`, `export`, `capture-api`, `live`, `load-note`, `cell-box` |

`hooks`, `react` and `main.ts` move up to layers 11, 12 and 13. The page-wide leaves `message`, `panels`, `load-progress`
and `dom` join `page/` (layer 5). Helpers only the overlay uses move into react beside their callers: `style-panel-model`,
`panel-facts`, `atoms-tab`, `atoms-summary`, `detection-view` to `react/style-panel/`; `press`, `overflow` merge into
react's own `press.ts`, `overflow.ts`; `type-list` beside `type-map-form.tsx`.

The edges against the direction are turned, not excepted:
- The stage never imports the tab's session. The tab **pushes** a run publication to the stage through `app/stage/run-install.ts`
  (`installPublication`: a delta refreshes the slots in place, a new read reframes the camera, anything else swaps the scene),
  and the stage draws and reads what `committed.ts` publishes (`drawn`, `committedDocument`).
- `pickedStyle` moves to `app/tab/style-pick.ts` (it reads the stage's selection: tab -> stage).
- `pairName` with its label order moves to `core/lib/pair-name.ts`; readout and the panel model import it there.

Expected: the exceptions list from 300 to about 220 lines (every `react -> ui` line goes); no cycle; `loader.ts` (479)
splits so no file passes 400. Order, each step green: `core/lib/pair-name.ts` and `app/tab/style-pick.ts`; the four leaves into
`page/`; `shown-run` and `attach(run)`; react's helpers; then the three folders, the layer table, the public table and
the exceptions in one commit (the boundary test fails on stale exceptions); the `loader` split last.

**B6, round 1. Decided (lead, 2026-12-05).** Most of the heaviest exception pairs are not leaks: the B1 table left four
areas' surfaces undeclared ("none"), and other areas use exactly the modules that are those areas' job. Declared public:
- `scan`: `lines`, `bytes`, `classify`, `sniff`, `driver` (the line tools every text reader uses; with `types` and `governing`);
- `camera`: `view`, `rig`, `view-state`, `viewhash` (the view the stage, the readout and the address read and set);
- `export`: `markup`, `svg-dom`, `view` (the SVG writing kit the traced export shares);
- `render`: `draw` (the three.js scene and renderer), `loop` (the frame loop), `stage-quality` (the stage's quality state).

Not declared, left for round 2 by rule 3: `render`'s `materials`, `toon`, `triad-layout`, `triad-model`, `quality-apply`,
`moving-quality`. `trace` reaches four of them for one job (drawing its passes), and the stage two for another (applying
a quality level); each becomes one entry in `render`.

**Facades.** Rule 2 holds. `build/compiler/entry.ts` is the one genuine facade, and it already is a module with a job: it builds
and registers the lazily loaded `CompilerApi` that `view/scene/compiler.ts` uses.

## Rules

1. Each area declares its public modules in one table (architecture.md, "Public modules"). Another area imports only
   those. `tests/always/test_ts_boundaries.py` enforces it, as it enforces the layers.
2. A public module is a real module, not a list of re-exports (CLAUDE.md: no re-exports): an area's entry is the file that
   holds the job.
3. When an area calls three or more internals of another to do one job, the job moves into the owner as one entry.
4. Measure the edges, not the ratio: each step names the cross-area imports it removes, and the boundary test's exception
   list shrinks by exactly those. A share of modules imported from outside can improve by moving files alone, so it is
   reported but never a target. Each step also says which direction of calls it enforces (the layer checker allows
   imports within a layer), and checks that scan reuse, retuning, and the read's and shown graph's lifetimes behave as
   before.

## `compile`, by concept

At ca9cb029, `compile/` (48 files, 5,869 lines) held five things, which is why other areas imported 33 of its files.
Today `build/compile/` contains six TypeScript modules for the static pipeline (`clusters.ts`, `displacements.ts`, `labels.ts`, `pipeline.ts`, `selection.ts`, `sites.ts`). Config and edits are in `build/config/`,
detection is in `build/detect/`, rules are in `build/rules/`, and color schemes and structure-kind resolution are in
`build/schemes/`. The table is the original split:

| Concept | Files | Lines | Used by | Becomes |
|---|---|---|---|---|
| Config: schema, parse, resolve, export, errors, types, file discovery (`config.ts`, `config-resolve.ts`, `config-export.ts`, `config-errors.ts`, `config-types.ts`, `config-kind.ts`, `files.ts`, `datafile.ts`) | 8 | ~1,240 | every area | `config/`, a low layer |
| Config edits: the style panel's operations (`config-edit-*.ts`) | 13 | ~610 | the style panel | `config/` beside the schema |
| Detection: the default bond, shape and ring rules, pair distances (`default-rings.ts`, `default-shapes.ts`, `default-rules.ts`, `default-kind.ts`, `detected-lists.ts`, `pair-distances.ts`) | 6 | ~860 | the page at load, the Detect buttons, the panel | `detect/` |
| The rule book and styles: matching, windows, `except`, the style cascade, atom styles, schemes, materials (`sites.ts`, `bonds.ts`, `polyhedra.ts`, `lattice.ts`, `hull.ts`, `rule-styles.ts`, `style-resolve.ts`, `material-table.ts`, `color-schemes.ts`, `color-math.ts`, `schemes/`) | 12 | ~1,350 | the static compile and the bake | `rules/`, below both |
| The static pipeline: the frame-1 scene (`pipeline.ts`, `clusters.ts`, `labels.ts`, `selection.ts`, `displacements.ts`, `structure-kind.ts`) | 11 | ~1,830 | the compile bundle | stays `compile/`; phase 4 rebuilds it |

Config, edits, detection and the rule book are stable and phase 4 does not rewrite them, so they moved as plain
moves with no change of logic. Phase 4 has since moved the pipeline driver into `build/engine/` (`compileStructureFrame`), leaving the six shared stage helpers in `build/compile/`. File names are kept, so the Python twins (`src/gemmy/config.py`, `src/gemmy/compile/`) still
pair with their TypeScript files; only the twin tests' path tables change. Measure: the cross-area edges each move
removes, in particular `motion-compile` importing `rules/` where it imported `compile/` files.

## Steps

Each step is narrow, keeps behavior, and reports the area's surface before and after.

| Step | What | Done when |
|---|---|---|
| B1 (built) | The "Public modules" table in architecture.md, from today's intended surfaces (the libraries above plus each area's entries); the boundary test reads it and fails on a new import of a non-public module, with today's other imports listed as known exceptions. Built at its first count: all 35 areas had a row, declaring 135 of 391 modules public (`all` for the libraries, the named entries elsewhere; `main.ts` is the exempt composition root). Today the table has 37 rows, declares 220 of 500 TypeScript modules public, and lists 142 file-level exceptions. At the first count, the other imports were 306 exception lines, one per file-level edge, the work list for B3 to B6. The test also fails on an exception no edge needs any more, so the count only falls. | the test passes; the exceptions list is the work list |
| B2 (built) | `motion-compile` offers the whole-run recipe as a few entries; the trajectory nodes call them | `graph` imports no `motion-compile` internal |
| B3 (built) | The normalizer offers one batch entry and one head entry; `trajectory/` calls them | `trajectory` imports no `structure/normalize/*` internal |
| B4 | `graph/` splits: the engine moves beside `lib`, the nodes become an area above the compile (built) | the engine imports nothing above layer 0 |
| B5 (built) | The former ui folder splits into `shell`, `tab` and `stage`, by ownership and the direction of calls (above) | the edges named for B5 are gone from the exception list |
| B6 (round 1 decided) | Exceptions left in B1's list are resolved one by one | the list is empty |
| B7 (built) | Three moves out of `compile/`, so `config/` imports nothing from it: the `Range` tuple goes to `model/`; the element color schemes and Auto's rule (`color-schemes.ts`, `color-math.ts`, `schemes/`, `structure-kind.ts`) become `schemes/` at layer 2 (they import model and the `Structure` type only); the rule book (`sites.ts`, `bonds.ts`, `polyhedra.ts`, `lattice.ts`, `hull.ts`, `rule-styles.ts`, `style-resolve.ts`, `material-table.ts`) becomes `rules/` at layer 3 beside `config/`, importing config's rule types, never imported by `config/` | `config/` imports no `compile/` file; `motion-compile` and `detect/` import `rules/` and no rule-book file from `compile/` |
| B8 | `config/`: the config files and the config edits move out of `compile/` (built: layer 3 beside `compile/`, not below it, because the config reads the scheme registry and structure-kind resolver from `build/schemes/` and the `Range` type from `core/model/ids.ts`; `config-edit-detection.ts` takes the detected lists as arguments, not the detection module's type) | no area imports a config file from `compile/` |
| B9 | `detect/`: detection moves out of `compile/` (built: layer 4, just above `compile/`, since detection imports `compile/` and `config/`; nothing below imports it) | `compile/` holds only the static pipeline |
| B10 (built) | Exports with no caller: every exported function in web/src is named by another file under web/src, web/test or web/e2e, or by a Python test under tests/ (the parity bundles). Exports that nothing names go (or lose `export`, when only their own file used them). A test seam stays exported: a function a test calls directly is kept as long as the test needs it. The check `test_every_export_is_used` in `tests/always/test_ts_boundaries.py` enforces this with no exception list | the check passes with no exception list |

## See also

- [architecture.md](../architecture.md): the layers.
- [graph.md](graph.md), [session.md](session.md): the graph and the tab, which B2, B4 and B5 reshape.

## References

- Cross-area imports by module and name, at 08e90155: the side-session notes' boundaries-facts note.
- Codex's conceptual review of this page (2026-12-04), which corrected two misclassified leaks, named the B2 and B3 entries,
  found the `NormalizedBatch` contract move B3 needs, and replaced the ratio target by named edges.
- The entanglement measure: the side-session notes' audit-entanglement-08e90155 note.
