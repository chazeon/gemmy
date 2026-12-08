# Phase 3 contract: the tab session

Phase 3 of the [data-model transition](data-model-transition.md) (§4): one owner per tab, edits routed by class, undo,
panel state per tab, live reload through the read. The target is [data-model-end-state.md](data-model-end-state.md) §7.
The audit of the code at a1217021 that this contract rests on is in the side-session notes (`phase3-audit.md`); its
findings that decide the work are summarized here.

## 1. What the audit found

- Every config edit re-bakes a trajectory today: a rule, window, visibility, box or label-element edit re-reads the file
  for the bake; a paint edit (color, radius, material, scheme) still retunes the worker and flashes the scene back to
  frame 1; an edit made while the file is being read costs a second full read, whatever the edit (`readEnded` compares
  the bake rules by identity). Detection settings recompile although no stage reads them.
- Per-tab state lives in about eight places: the loader's `state`, the model's WeakMaps, the trajectory singleton, the
  presenter's module `let`s, the panel's global fold map, React-state drafts that survive a tab switch.
- A read that needs an answer is thrown away and redone from byte 0 after the answer. There is no config undo (only the
  saved type map's Undo). Live reload has no progress and no retry.

## 2. Decisions (lead, 2026-12-03)

1. **Homes.** `web/src/session/` (layer 5) is pure: the reducer, the read and compile machines, generations, the config
   history and the edit classifier; no three.js, DOM or workers. `ui/tab-runtime.ts` (layer 8) holds a tab's session value
   and runs its effects against the workers, the stage and the card. The session's types are in `model/session.ts`
   (layer 0); `Source` moves there so `session/` imports nothing above it.
2. **Edit classes** come from a diff: `classifyEdit(before, after)` returns `none`, `paint`, `tuning`, `topology` or
   `normalization`, the highest class of the fields that differ. Until phase 2's `ConfigEdit` events and rule ids exist,
   the diff is the only input; when they land, an edit's own class replaces the diff and the classifier's table test
   stays as the oracle. Undo and redo classify by the diff too. The table (field to class) is in §3.
3. **Routing lands before the runtime** (P3-7, its own commit): a paint edit keeps the bake's pairs and rebuilds the
   whole-run scene from them; tuning retunes; a topology edit that leaves the bake rules equal skips the worker; an edit
   during the read never causes a second read (rules compared by value); `none` runs nothing. The static page still
   recompiles frame 1 for paint until phase 4 separates the style table (4c).
4. **The read's re-run rule does not change in phase 3.** A bond-rule edit on wrapped periodic input, and a label-element
   edit, are classified `normalization` (the end state's rule), but the read is re-run only where `sameFrames` says so
   today; the runtime records the class. Whether the unwrap's molecules then go stale is checked with phase 1's
   rule-only-bond fixture before phase 4 changes the rule.
5. **NeedsInput.** A types question holds its `PausedRead` (the head's `resume`; `cancel` on close, replace or stop): the
   answer never re-reads the file. A format question (nothing decoded yet) and a label-elements question (chemfiles
   reads in its worker) re-run the load from the stored answers, behind the same `NeedsInput` value.
6. **A revisited tab restarts at frame 1** (today's rule, until phase 5's windows make keeping frames cheap). Kept per
   tab: the config and its history, the view, the selection, the panel state.
7. **Folds, drafts and the filter are per tab**, keyed by today's fold keys through one `foldKeyOf`; the switch to
   session rule ids is that one function, with phase 2's rule book.
8. **Undo.** One revision per user commit (a drag is one revision, at its end); Cmd/Ctrl+Z undoes, Shift+Cmd/Ctrl+Z and
   Ctrl+Y redo; no toolbar button for now. The first revision is the config as opened (with detection's lists). Undo
   does not cross an answer that re-read the file (a type map, a format, label elements): those are inputs, and the saved
   map's own Undo stays. Panel drafts are not in the history. The rule goes in `docs/ui.md` with P3-10.
9. **Live reload** has no timers: a failed fetch is retried by the next change event and by a Retry action on the
   standing message; the served version is stamped only on success; an in-place reload shows its progress under the
   toolbar.
10. **The address carries the selection** (`sel=`, the entity key of `ui/selection-key.ts`) for sources that have an
    address; a key that no longer matches selects nothing, silently. The key format is frozen and written in `docs/ui.md`.

## 3. Edit classes

| Class | Config fields |
|---|---|
| none | `detection.*` (read only by the Detect buttons) |
| paint | colors, materials, radii, bond style, scheme choices, `clearColors`, style rules' look fields |
| tuning | `motion.hysteresis`, `motion.debounce` |
| topology | a geometry rule's window, visible, center, ligands, except, kind, sizes, atoms, complete, `image_centers`, `hide_covered_bonds`; adding or removing a rule; `motion.keep_centered`; `cells.box`, `cells.whole_molecules`; element and label visibility; displacements |
| normalization | `cells.periodic`, `input.convention`, `labels.elements`, the type map |

A multi-field edit takes its highest class (Detect is topology; Reset colors is paint).

## 4. Steps

Each step is narrow, on its own files, with its tests; behavior-neutral unless it says so. Area tests while iterating;
the full desktop check before each commit (testing.md).

| Step | What | Files | Depends on |
|---|---|---|---|
| P3-0 | Types and the class table | `model/session.ts`, `tests/fixtures/edit-classes/table.json`, a test that the table names every exported `config-edit-*` function; this document | none |
| P3-1 | Edit classifier | `session/edit-class.ts`, its test over the table | P3-0 |
| P3-2 | Read and compile machines, generations | `session/read-machine.ts`, `compile-machine.ts`, `generations.ts`, tests of every arrow of end-state §7.1 | P3-0 |
| P3-3 | Config history | `session/config-history.ts`, its test | P3-0 |
| P3-4 | Selection in the address | `camera/viewhash.ts`, `ui/share.ts`, `ui/stage.ts`, `docs/ui.md` | none |
| P3-5 | Presenter rules out of the WebGL modules | `playback/present-rules.ts`, `ui/selection-rules.ts`, `ui/presenter.ts`, `ui/picking.ts`; presenter e2e tests move to Vitest | P3-0 |
| P3-6 | Panel state per tab | `ui/panel-state.ts`, the adapter's fold map, `sections.tsx` drafts | P3-0 |
| P3-7 | Route today's recompile by class (behavior change) | `ui/structure-config.ts`, `ui/trajectory-load.ts`, `ui/trajectory-bake.ts`, `ui/trajectory-session.ts` | P3-1 |
| P3-8a/b/c | The tab runtime: jobs replace attempts; trajectory session and worker handle per tab; the config watch becomes the runtime's edit handler | `ui/tab-runtime.ts`, `ui/loader.ts`, `ui/attempts.ts` (deleted), the trajectory files | P3-2, P3-5, P3-6, P3-7 |
| P3-9 | NeedsInput and the held paused read | `ui/structure-load.ts`, `type-resolution.ts`, the three prompt flows | P3-8a |
| P3-10 | Undo wired | `ui/tab-runtime.ts`, `ui/keyboard.ts`, `tweakpane-commit.ts`, `docs/ui.md` | P3-3, P3-8c |
| P3-11 | Live reload through the read | `ui/live.ts`, the runtime's source update, `load-progress.ts` | P3-8a |
| P3-12 | Exit: no per-tab state outside the session, docs, layer table | docs, `tests/test_ts_boundaries.py` | all |

### 4.1 Centralizing must shrink the code (owner, 2026-12-03)

Measured at 819bb3d7: since 249418dc web/src grew 610 lines (+1.5%) while phase 3 added `session/` (452 lines), and
`read-machine.ts` (105) and `compile-machine.ts` (146) have no caller outside their tests: the new owner was added and
the old scattered logic mostly stayed. Every remaining step therefore replaces and deletes, and reports its lines
before and after:
- **P3-9 (read path on the read machine):** the loader, `structure-load.ts`, `type-resolution.ts`, the three
  `*-needed.ts` exceptions and the three prompt flows (about 1,300 lines today) run as `stepRead` plus one effect runner
  in the runtime; the exceptions become one `NeedsInput` value; a types answer resumes the held `PausedRead`.
- **P3-9b (bake path on the compile machine):** the trajectory files' ad hoc flags (`owed`, `arrived`, `bakedRules`,
  `configVersion`, `wholeRun`, about 50 uses in about 770 lines) become `CompileState` and generations; `stepCompile`
  decides retune, rebake and restyle, the runtime runs them.
- **P3-12 (exit):** a machine or type with no production caller is deleted, not kept for later; the exit report gives
  web/src's line count against 819bb3d7, and `ui/` must be smaller.

Exit (transition §4): no per-tab state outside the session; undo works; nothing leaks across tabs; live reload shows
progress.

## 5. The graph replaces the hand bookkeeping (owner, 2026-12-03)

The owner decided to build the derived-value graph ([docs/design/graph.md](../design/graph.md)) and to hold the page at
35,000 to 40,000 production lines. P3-9b is replaced by these steps; each reports production lines before and after.

| Step | What | Done when |
|---|---|---|
| G1 | The core: spec types, the `Graph` port, `SignalsEngine` (with the async node), `ReferenceEngine`, the conformance suite run against both, the boundary rule (only the engine imports signals) | the suite passes on both engines; no caller yet |
| G2 | The trajectory slice as nodes beside today's path: config slices, `frames`, `pairs`, `whole`, `style`, `drawn`; session-stories tests run against both paths | both paths agree on the stories |
| G3 | Switch and delete: the trajectory path runs on the graph; deleted: `classifyEdit` and its table, the version counters, job generations and stale checks, the "same X" checks, the bake flags, `compile-machine.ts` and its types, `sceneRecompiled`'s branches | web/src below 41e5be9c's 42,263 by the deleted bookkeeping |
| G4 (built) | The read path on the graph: `structure` with the held paused read as `keep`, questions as failures; `read-machine.ts` and its types deleted; TabRuntime holds a graph | the read flow's files below their P3-9 size |
| P3-11 | Live reload: the source bytes input changes | |
| P3-12 | Exit: the entanglement measure re-run; tab state that outlives a tab switch lives only in the runtime ([session.md](../design/session.md), "Page state and tab state"); the size reported against the hold | met at e825103e |

## Exit (2026-12-04)

Built at 08e90155: steps P3-0 to P3-11 and G1 to G4 (§4 and §5).

- The session (`web/src/session/`) keeps the config history (P3-3, undo and redo over the config's revisions) and the edit
  class table (P3-1). The read and compile machines, their generations, the edit classifier's routing and the trajectory's
  bookkeeping are deleted (G3, G4).
- The graph (`web/src/graph/`, G1) holds the trajectory nodes (G2, G3) and the read (G4). Each tab's runtime holds its read
  graph, and while the tab is shown its trajectory graph.
- Also built: undo and redo (P3-10), selection in the address (P3-4), the presenter's rules out of the WebGL modules (P3-5),
  panel state per tab (P3-6), the questions of a read as its failures with the types answer resuming the held read (P3-9,
  then G4), and live reload through the read with progress and a Retry (P3-11).
- Size, production TypeScript and TSX under `web/src`: 42,285 lines at 819bb3d7 (the audit's measure, §4.1), 42,263 at
  41e5be9c (the base of the graph steps) and 42,195 at 08e90155. `ui/` is 6,662 at 819bb3d7 and 6,353 at 08e90155; `session/` 452 and 118;
  `graph/` 0 and 768. The page is not in the 35,000 to 40,000 hold of §5: it is 2,195 lines above its upper bound.

Open items, carried to phase 4:

- Keys hold large values by identity, not by revision (graph.md, rule 1). `Rev` is a counter; a content hash waits for a
  remote engine.
- Frame 1 depends on paint until phase 4c: the frame-1 compile embeds paint in the scene, so a paint edit recomputes
  `firstFrame`. `style` is built and not read.

Entanglement at 08e90155 (the side-session notes' audit-entanglement-08e90155.md; baseline, 819bb3d7, 08e90155):

| Measure | Baseline | 819bb3d7 | 08e90155 |
|---|---|---|---|
| Module cycles, all / value | 11 / 0 | 0 / 0 | 0 / 0 |
| Area cycles, value imports | 2 groups | 2 groups | 1 group (inside `react/`) |
| Upward layer violations, value | 11 | 0 | 0 |
| `loader.ts` fan-out | 33 | 31 | 28 |
| Hub modules | 4 | 7 | 6 |
| TS files over 400 lines | 7 | 7 | 6 |
| Shared mutable bindings | 132 | 137 | 139 |
| `loaded` reads (files) | 54 (19) | 56 (19) | 56 (19) |

Correction (lead, 2026-12-04): the earlier exit criterion "shared mutable bindings and `loaded` reads down" was wrong.
`loaded` is the stage's one drawn scene and most shared bindings are page state (one page, one canvas), so neither count
measures what phase 3 is about. The criterion is the rule in session.md, "Page state and tab state": tab state that
outlives a tab switch lives in the tab's runtime, saved on leave and restored on show through one function pair, with no
per-tab copy anywhere else. A first reading listed four families as breaking it; reading the code showed they do not
(selection and the view are saved and restored by `memoryOfStage` and `openScene` into `runtime.memory`; `activeModel` is
the page's pointer to the shown tab's model; the play head is reset on show by design). The code meets the rule, and the
planned step that would have moved them (P3-13) was dropped as churn.

P3-14 (splitting `graph/trajectory/nodes.ts` per node family) was tried and dropped (2026-12-04): the split took the
file from 287 to 508 lines, most of it plumbing that passed nodes between six files, and it introduced an import cycle.
The 210-line function is a flat list of node declarations, read like a table; its length is not what makes code hard.

P3-15b (removing `TrajectoryOwner`) was dropped after reading the code (2026-12-04): it is a narrow interface naming the
two things a trajectory session needs from its tab (the tab's graph, rebuilt on every show, and its trajectory slot),
declared where it is used so `trajectory-session.ts` does not import `TabRuntime`. No import cycle hides behind it.

Remaining steps before the phase closes, in order, each a narrow step with its tests and line counts:

| Step | What | Done when |
|---|---|---|
| P3-15a | The graph's public surface: `Needs` moves from `graph/run.ts` into `graph/spec.ts`; code outside `graph/` imports only `spec`, `port` and the engine, never `run` | `git grep 'graph/run' -- web/src` lists only `graph/` |
| P3-15c | One name, one concept: `FormatPrompt` defined once (it is in `structure/head.ts` and `ui/read-input.ts`); the same concept under one shared type (`Cell` in `model/frames.ts` and `model/scene-file.ts`, `Interval` in `model/ids.ts` and `motion-compile/connectivity.ts`); a different concept under its own name (the camera's `Frame` in `camera/view-state.ts`, the lattice row tuples `Cell` and `Interval` in `compile/lattice.ts`, the two `FrameSource`, `Bounds` and `Placement`) | no exported type name defined in two files with different meanings |
| P3-15d | First-frame naming: "frame 1" in prose, no number in identifiers (`firstFrame`), indices 0-based; the rule in CLAUDE.md | no `FrameZero`, `frame-0` or `frame1` identifiers left |
| P3-17 | Style rules in the trajectory's whole-run scene: a bond or hull that forms after frame 1 takes the style rules on its pair or center through the static compile's `styledBond` and `styledPolyhedron` (one rule, one function); today `motion-compile/motion-bonds.ts` colors a bond from its geometry rule alone and nothing in `motion-compile` reads `bond_styles` or `polyhedron_styles` (found 2026-12-04, to be proven by a failing test first). cascade.md's stale "the compile side is the next step" goes | a trajectory whose Fe1-O bond forms after frame 1, with a window-less Fe1-O style rule, draws it in the style's color |
| B2 | `motion-compile` offers the whole-run recipe as entries (boundaries.md, "Entries") | the trajectory's nodes import no `motion-compile` internal |
| P3-16 | Codex audit of release-2-graph | the audit passes |

## Concepts expressed indirectly (Codex audit, verified 2026-12-04)

A Codex audit at 8eda3553 listed ten places where a concept is expressed in a roundabout way; a Sonnet verification
against a36ab94f (the side-session notes' `twisted-verified.md`) checked each and recounted the lines (Codex's counts ran
2-3 times too high). Where each one goes:

| # | Concept | Verdict | Lines | Where |
|---|---|---|---|---|
| 2 | The bake guesses which rule drew a primitive (by radius, style, name); the compile knew it and dropped it | confirmed | 90-130 | phase 4 (4c, 4d); same root as the two rule-identity `it.fails` in `web/test/session.test.ts` |
| 3 | An atom image's identity is re-derived from coordinates and strings instead of carried as `{atom, shift}` | partly | 40-60 | phase 4 (4c) |
| 1 | Config edits round-trip through the export format and rule numbering is reconstructed | partly | 40-70 | with positional rule ids (4c); not a rewrite on its own |
| 4 | A normalized batch carries two forms of its last frame | partly | 30-50 | phase 5 |
| 6 | Binary frame 1 goes through a fake structure | partly | 25-40 | phase 5, or not worth it |
| 8 | Selection turns render targets into indices and back | partly | 25-35 | phase 4 (4e) |
| 7 | LAMMPS dump frames are cut by the scanner and again by the decoder | partly | 25-35 | not worth it |
| 5 | The config is taken apart into slices and rebuilt | partly | 15-30 | not worth it now |
| 9 | Graph keys carry values by identity thunks and a hidden payload | confirmed | 10-20 | phase 4 (graph.md rule 1, keys from revisions) |
| 10 | The frame store keeps the timesteps beside the frames that hold them | partly | 12-18 | now (P3-18) |

| Step | What | Done when |
|---|---|---|
| P3-18 | `FrameStore` drops `steps`, `stepVersion`, `appendTimesteps` and `clearTimesteps`; `timestepAt` reads `frames[k].timestep` | the playback hold-back and first-batch swap tests pass unchanged |

## Boundary and readability audits (Sonnet, 2026-12-05)

Reports: `audit-boundaries-sonnet.md` and `readability-sonnet.md` in the session notes. Verdict: the boundary work is real
where it turned dependencies around (config imports no compile/rules; graph names no node; derived reaches
motion-compile only through the B2 entries) and cosmetic where it only moved files. Placement of the findings:

| Finding | Where it goes |
|---|---|
| ~100 of the 301 exceptions are wrong declarations (root `config.ts`, `errors.ts`, `camera`, `scan`), not leaks | B6, first: fix the declarations, ~200 real edges remain |
| root `config.ts` (constants) collides with `config/` | B6: rename it, drop the test's special case |
| `trace` -> `export`/`render` sideways at layer 7 | narrow step now: move the SVG helpers |
| `isAtomPoint` still in `compile/pipeline.ts`; no "rules imports no compile" rule | narrow step now |
| `config/config.ts` 594 lines, 118 names imported from outside | split types from parse/resolve (P3-18) |
| graph bypasses: `pageEffects` cutoff cache, `panel-facts` caches | narrow now; `session.baking` and `startShow`/`pending` counters go with B5 / phase 4 |
| graph.md says no edit classifiers and no identity keys; `edit-class.ts` and `by()`/`carrying()` say otherwise; `drawn` node absent | fix the doc with the code (docs first) |
| no README for config, rules, schemes, detect, derived, graph; compile README stale | docs step |
| `trajectoryNodes` ~190 lines; `pipeline.ts` 593, `loader.ts` 478 | phase 4 (one compile) and B5 |
| readability: plan references in 49 headers, run-on headers, `normalize.ts` order, local names | one mechanical Haiku step after the Codex merges |
| "one value, four names" (`ReadKey`, `readKey`, `ReadContext`, `NormalizationChoices`): checked, two concepts. `ReadContext` is what starts a worker read and holds the choices; `ReadKey` is a loosely typed copy of `NormalizationChoices` less the bond rules (a read keeps the rules it started with) | lead: delete `ReadKey`, the node returns `Pick<NormalizationChoices, "periodic" \| "convention">`, `Frames.context` -> `Frames.readWith`; in the mechanical step |
| `frame1` vs `frameZero` | P3-15d: "frame 1" in prose, `firstFrame` in code (owner) |

## Codex audit of release-2-graph (P3-16, 2026-12-05)

Report `codex-audit-p316.md`, verified by Sonnet in `codex-audit-p316-verified.md` (session notes). Fixed and merged, each
with a test that failed before: closing the shown trajectory tab threw (stop before close); a failed or rule-changing
rebake kept drawing the old whole-run scene (the whole-run scene carries its bake rules and counts only while they match
apart from tuning, lead's decision: as release-2, frame 1 shows meanwhile); a tuning edit at the read's end reread the
file (retune the held bake); the last pair rule off left the read worker running (dropBake); selection keys back to the
frozen `docs/ui.md` formats (no rule index in a key); Previous and Next step from the frame drawn; settled() waiters on
revisit; the frame store's reset gives a new array; the SVG export uses the canvas's break lengths; four doc mismatches.

Open: a tuning edit that lands while the pairs run is in flight aborts the run, and the abort ends the read worker, so
the rebake reads the file again. Fixing it means an aborted bake keeps its worker: it goes with the single owner of the
read's bake (the audit's "two owners" finding), phase 4. Same class, also open: `openBake`/`openWorker` end the session's
worker whichever read it came from (the re-audit's `dropBake` case is fixed by the worker's read revision; the open path
is not).

## Layout steps after the audit (owner, 2026-12-05)

H5MD: not now (owner). The order:

1. **T1, tests grouped by area.** `web/test/*.test.ts` moves to `web/test/<area>/`, `tests/test_*.py` to
   `tests/<area>/`, each into the folder of the area that lists it in `tests/areas.toml`; an area's test list becomes
   its folder glob, so a new test file needs no row. Helpers (`web/test/support`, `web/test/entries`, `tests/*.py` that
   are not tests) stay where they are. `web/e2e` (25 specs) stays flat.
2. **B5, the `ui` split** (boundaries.md): the lead's file table first, then the moves.
   Built (2026-12-05, ff053ca6 to c7419684): `stage/` (layer 8), `tab/` (9), `shell/` (10); the tab pushes a
   `ShownRun`; the overlay's helpers moved into react; `shell/loader.ts` (481 lines) split into `loader.ts` (the tab
   list, 251) and `show-tab.ts` (one tab, 275) over a `TabHost`. Exceptions 300 to 220; no edge against the direction.
   Codex audit: no runtime bugs, seven stale doc lines, fixed in c7419684. Full check with the browser suites green.
3. **L1, `web/src` in layer bands**: `core/`, `read/`, `compile/`, `view/`, `app/` over today's areas, one mechanical
   commit when no other branch is open; the boundary test also checks band direction. The bands are written into
   architecture.md before the move.
   Built (2026-12-05, 96f7fa8a to 1b57e4c1): `web/src` holds `core/`, `read/`, `build/`, `view/`, `app/`, `main.ts` and
   `globals.d.ts`; 402 files moved. The band is `build`, not `compile`, so the `compile` area keeps its name. The boundary
   test checks the bands and, after the Codex audit, every import form (bare `src/` paths are refused; backtick dynamic
   imports, `.d.ts` and JSON modules are counted). The audit found no runtime bugs; its doc and coverage-report findings
   are fixed. Left: about 17 comments name files that earlier phases deleted (not L1's); a dynamic import with `${` is not
   resolvable and none exists. Full check with the browser suites green.

Fourth audit (Codex at 20fa1333): the third audit's two bugs are fixed; the docs are brought in line. One race is accepted
as known: an undo that lands while the page is still building the undone rules' scene lets that build overwrite the
held result, so frame 1 shows until the restored rules' scene is rebuilt (a transient, never a wrong scene). It goes with
the single owner of the bake, phase 4.
