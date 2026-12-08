# The data model: transition plan

From the code as it is (`docs/plans/data-model-findings.md`) to the planned end state
(`docs/plans/data-model-end-state.md`, revision 4). E§n points into the end state, F§n into the findings, A#n into the
reviews (`docs/plans/data-model-audit.md`: the Codex audit's numbered findings; R2-n the second review's). Revision 2 of
this plan answers both reviews; revision 3 fixes the order of phases 3-5 (Codex's second audit) and adds, to each phase,
the implementation details its contract commit must pin down with fixtures; revision 4 answers the interfaces reviews
(the central model in 0e, 4g before 4c, a phase-4 sampling contract over resident runs, the Phase 3 checklist, and the
phase 1-2 dependencies on later phases).

## 0. How the transition runs

- **Item by item, upstream first,** with two exceptions the reviews showed are needed: the session's revision interface
  lands before progressive compiling (A#16), and the scene contract switch and the engine land together (R2-9), so no code
  is moved twice.
- **Contracts in their own commits** (CLAUDE.md), but a contract switch that both sides read (the scene schema) lands in
  one behavior-neutral commit with every writer, reader, validator, golden and the single version source, so every commit
  stays green (A#15).
- **TS first, twins after, for what both sides need.** Behavior is settled in TS against language-neutral JSON fixtures;
  the Python twin follows in one pass per phase, in the same phase, before the phase ends. Python's scope is one frame
  (E§10).
- **Green at every commit; full check at every merge;** affected tests while iterating (`check.sh --affected`).
- **No compatibility layers.** When a key or schema changes, every reader changes in the same step.
- **Every behavior change is named** (§8) and lands with a fixture and a test.
- **The UI contract moves with each activation:** `docs/ui.md` changes in the commit that activates a behavior it
  describes (dynamic pulls, the mixed residue fallback, periodic-axis edits as normalization edits), using *periodic image*
  where it says "copy".
- **Ship phase by phase.** Each phase is a release-sized unit that can land on `main` on its own, if the owner approves
  each landing (pushes to `main` are the owner's); nothing waits for all phases.

```mermaid
flowchart LR
  P0["0 · groundwork"] --> P1["1 · structure / trajectory"]
  P1 --> P2["2 · config and rules"]
  P2 --> P3["3 · session and revisions"]
  P3 --> P4["4 · one compile + scene contract"]
  P4 --> P5["5 · progressive and bounded"]
```

## 1. Phase 0: groundwork (no behavior change)

- **0a. Decisions recorded** (E§10): done in the end state's revision 2.
- **0b. Baselines:** freeze frame-by-frame whole-run goldens for the trajectory fixtures, plus a desktop benchmark of the
  1.1 GB dump reporting load per stage and peak memory (the numbers the memory work is judged by).
  **Baseline, measured (2026-12-01, `a7ff16a4`, Mac, headless Chrome, `scripts/bench_load_memory.sh`, 3 runs, median
  (min-max), seconds from the drop).** The config: types 1 Al, 2 O, 3 H; an O-H bond rule 0.8-1.2 Å; an Al polyhedron
  rule with O ligands 1.6-2.3 Å.

  | | 1.1 GB dump: 8,192 atoms, 4,001 frames | 247 MB run: 1,836 atoms, 4,001 frames |
  |---|---:|---:|
  | frame 1 in the store | 0.62 (0.61-0.63) | 0.39 (0.36-0.40) |
  | read end | 5.92 (5.77-6.12) | 2.08 (2.03-2.13) |
  | bonds and polyhedra shown | 8.57 (8.40-8.84) | 3.12 (3.08-3.16) |
  | Chrome RSS peak | 3,177 MB (3,108-3,322) | 2,408 MB (2,401-2,442) |
  | Chrome RSS 30 s after the bake | 2,033 MB (1,927-2,133) | 1,718 MB (1,100-1,748) |
  | longest main-thread stall | 0.33 s | 0.29 s |
  | page heap / ArrayBuffer backing at the end | 52 / 393 MB | 41 / 99 MB |
  | motion workers (2) heap / backing | 4 / 512 MB | 3 / 228 MB |

  Not observed: the load indicator's stages and "frame 1 drawn" (the first frame's 0.3 s main-thread task hides them
  from a poll; a hook or CDP observer is needed), and GC during playback. Against the archive (dense trace, one run):
  peak RSS, read end and bake time agree within spread; the settled RSS is not comparable (taken after the bake, not the
  read) and the least stable number; the stall monitor differs from the archive's.
- **0c. Parity-test runner, decided (owner, 2026-12-01): no migration.** Today's parity tests stay in pytest until the
  phase that replaces them (readers in 1, the rule book in 2, the one-frame scene document in 4) retires them. New parity
  tests are fixture-based, like 0d: each language reads the same language-neutral `expected.json` in its own runner
  (pytest, Vitest), so the TS side runs in Vitest with no bridge, no expectations writer and no source hashing. The pilot
  (`r2-parity-pilot`: materials and clusters on Vitest against Python-written expectations) is not merged and stays as a
  reference; its measured gain was small (5-10 s of pytest at most) and its hashing did not scale.
- **0d. Fixtures for the new geometry** (`tests/fixtures/geometry/README.md` gives each case and its expected values):
  language-neutral JSON fixtures for images in [0, 2] and [0, 1.5] windows, faces and
  corners, a molecule across a face, an infinite component (a periodic chain), a dissociating molecule, unwrapped and
  flagged input, a column switch, a changing cell, a slab with a skew cell, a cell-less run with atoms walking out of the
  made-up box, a tilted partially periodic cell, large opposite image flags, a source-periodic axis opened by config
  with nonzero flags, a molecule split across a face on frame 1, and a hull change within one ligand set. They are the
  acceptance tests of phases 1 and 4.
- **0e. The central model** (`docs/plans/data-model-interfaces.md` §0.1), a pure move of what already has the shape:
  `web/src/types.ts` (the scene document as the viewer reads it) becomes `web/src/model/scene-file.ts`, and
  `gemmy/scene.py` becomes `gemmy/model/scene_file.py`, under their schema 5 names, with every call site updated and no
  re-exports. Runtime viewer configuration (`web/src/config.ts`) and the render plan (`gemmy/settings.py`) stay. The same
  commit updates the import-boundary globs (`tests/test_import_boundaries.py`, `tests/test_ts_boundaries.py`: "`model/`
  imports only `model/`"), the architecture table, `tests/areas.toml`, the wheel's package list, the Blender path shim and
  tests, and the schema-version injection. The twin test starts here on the scene document's records. Each later phase
  adds its model files in its contract commit.

## 2. Phase 1: the structure / trajectory (E§1, E§3.2)

- **1a. Contract commit** (drafted in `docs/plans/phase-1-contract.md`: the model types, and each amended reader-contract
  rule with the commit that applies it): the atom table (`atom`, exact `source_id`, `label`, `element`, `residue`, `type`), frames as
  wrapped Float32 fractions plus Int32 image flags, origin per frame, trajectory status and notes; the reader contract amended:
  ids kept and unique, far atoms stay, **R2 and R3 changed** (unwrapped input and image flags taken as given, exact forms
  preferred), the cell kind fixed by frame 1, the input convention for formats that cannot say.
- **1b. Decoders become adapters with conventions,** one track per backend: fastatoms (`readAll` to typed arrays with the
  coordinate convention, columns and flags), chemfiles (binary steps; PDB/GRO/TPR with residues and serials), ASE (Python).
  The scanner stays as it is; the head handoff (cursor, refs, gzip stream) is added (E§1.2).
- **1c. One normalizer per language** (TS first, then the Python twin), taking `NormalizationChoices` projected from
  today's config (`cells.periodic`; the input convention added by 1a): id order, labels and elements, cell and origin,
  the made-up box, R16 checked frame by frame (the frames before a failing one land), unwrapped positions from exact anchors and
  reconstructed wrapped spans, the half-cell note. Python's extended XYZ id order is fixed here.
- **1d. Full atom indices everywhere, together:** the kept list goes, and every consumer moves in the same step: the
  compile excludes far atoms by a mask instead of a renumbered structure; the motion code, refs, label files, displacement
  files and the panel address the full atom table (A#16). The far-atom mask is per search cutoff, with later-frame far
  atoms excluded with a note (E§3.8).

Until phase 3 the existing loader owns a paused read (the prompt and its resume). Phase 1 lands the frame contract
with every frame resident; the window, leases and replay come in phase 5.

Exit: the same atom table in both languages for every fixture, with ids and pbc compared; no `kept` remapping left; the
0d input fixtures pass.

## 3. Phase 2: config and rules (E§2)

The rules' model is [cascade.md](../design/cascade.md); the phase's contract is [phase-2-contract.md](phase-2-contract.md).

- **2a. Contract commit: the config holds choices only,** with presence tracking: export writes present fields only;
  detection settings per kind; the input convention; no derived values stored (built-in materials, the browser's scheme,
  periodic axes as one frozen triple, detection's hiding). Old configs that carry such values keep them as choices.
- **2b. Detection derived** (page only): detected per kind when enabled, explicit enablement winning over the list's
  presence; promotion with a reset
  baseline; **export writes detected rules as user rules** (E§2.2). No Python detection.
- **2c. The rule book** with session rule ids (`u1`, `u2`, ... and canonical detected keys), precedence once (label rule
  takes the whole pair and the whole center), Float32 window edges on both sides. TS first, then the Python twin. The
  parked `docs/plans/rule-book.md` gives the precedence text; its tokens and ownership parts are dropped.
- **2d. Ownership goes:** the page's automatic sets, detected-value maps and pair/center/ring ownership keys are deleted.

Exit: no derived value in an exported config, while the effective detected rows are exported as user rules (E§10);
Python and TS give the same effective rules (from exported configs); panel rows keyed by session rule ids (folds and
drafts follow in 3c).

## 4. Phase 3: the session and revisions (E§7)

Moved ahead of the compile so the engine publishes into a session that already owns generations and revisions (A#13,
A#16).
- **3a. TabSession:** one owner per tab (source, sidecars, user inputs, trajectory, config revisions, rule book,
  revisions, selection, view, play head, panel state), with the tab runtime beside it (jobs, the paused read, the
  presenter's state); the read state machine with `NeedsInput` and resume;
  generation ids for read, compile and style work; the loader's `state`, model WeakMaps, the trajectory singleton and
  the panel's module maps fold in.
- **3b. Edit impact by class** (normalization, topology, tuning, paint) as session events, with today's compile behind
  them: the classes are routed, but a paint edit still recompiles until phase 4 separates the style table (4c).
- **3c. Undo** over config revisions; folds and drafts per tab by rule id; the address carries the selection for
  addressable sources.
- **3d. Live reload** goes through the read: progress bar, and a retry of a failed fetch.
- **3e. Step 8's acceptance list:** the browser tests waiting on presenter and loader untangling move to Vitest.

Exit: no per-tab state outside the session; undo works; nothing leaks across tabs; live reload shows progress.

## 5. Phase 4: one compile and the scene contract (E§3-E§6)

The scene contract switch and the engine land together, so the old whole-run assembly is never edited to read the new
keys only to be deleted (R2-9).
- **4a. The placement context and the per-frame part** (TS): frame-1 molecules with their whole-cell offsets, infinite
  components, the keep-centered reference and target; per frame the candidate search (named pairs, widened to the tuning
  band), bond shifts, translation, image membership with the edge band.
- **4b. The per-run part at N = 1,** reproducing the static stage order (E§3.7): the static compile is replaced stage by
  stage; today's goldens must not change except where §8 names a change, each such change in its own commit with its
  fixture.
- **4c. Contract commit and activation: scene schema v6.** 4a, 4b, 4d, 4e and 4g build and test the new producers
  (TS and the Python twin) and the page's new consumers side by side with the old path, inactive; 4c switches everything
  at once. It is not behavior-neutral: it names behavior changes 8-15 (§8) and carries their golden updates, each
  explained in the commit message. In phase 4 every frame of a run is resident and the watermark is the accepted end, so
  sampling and presentation need no window; leases and the committed-frame bound come in phase 5. The switch: atom images keyed `(atom, n)` (placement records `(group, n)` stay inside the compile), instance keys and
  entity keys, positional rule ids in the file, resolved materials per primitive (the style table stays in memory), actual
  positions, the source origin, the made-up-box marker, one
  version source; every writer (Python and TS), reader (page, Blender), validator and golden in the same commit.
- **4d. The engine over N frames** replaces the bake and the whole-run assembly: the drawing machine (kept) with rule ids,
  image existence runs and folding, pulls by one bond shift with dedup, dissociation by connectivity, epochs with
  `topology_adaptive` hulls, between-frame rules (E§3.6). Deleted: kinds, `siteLike`, rule positions, `ownedByCenter`, the
  second image convention and box test, frame shifts written into frames. Step 7's findings and the parked hidden-center
  differential case become engine tests here; the three browser tests parked with the hidden-center fix (selection of an
  atom that is not drawn) are accepted here together with 4e.
- **4e. The page reads keys:** picking returns instance keys; selection is a entity key that follows its atom; the
  card says when it is not drawn; the panel reveals rules by session id; exports sample the committed revision.
- **4f. The presenter** becomes a pure sink (attach, swap and selection resolution move into session steps). Its
  committed frame and sampleable-interval bound come with phase 5's revisions and sampling (5a, 5b).
- **4g. The Python twin of the one-frame compile** (N = 1, returning the scene document), in one pass after 4b and 4d
  are settled in TS, and before 4c.

Exit: one compile; the old differential replaced by N = 1 parity and frame-k-without-history tests (E§9); scene v6
everywhere.

## 6. Phase 5: progressive and bounded (E§1.5, E§4.3, E§5.3-5.4)

- **5a. Revisions:** watermark and provisional tail; per-stage frontiers composed in machine order, epochs included
  (E§4.3); EOF flush; the previous revision stays until the new one covers the head.
- **5b. Frames by lease:** motion holds no frames; readers sample with leased frames; the sampling bound.
- **5c. The frame window and backpressure:** a budgeted frame store with re-read on demand, bounded queues, bounded
  compile state; the load budgets carried forward. Judged against 0b's benchmark (peak memory and per-stage time).
- **5d. Requested and committed frames; sliceable preparation** with double-buffered instances, measured on the
  100k-180k scrub cases before any claim (the GPU draw dominates there today).

Exit: the 1.1 GB dump under its memory budget; playback never shows an unsettled frame; scrubbing reported per stage.

## 6a. What each phase's contract must specify

The end state fixes the architecture; these details are pinned in the phase's contract commit, each with a fixture (the
Codex second audit, `docs/plans/data-model-audit.md`, gives the cases).

- **Phase 1:** the total precedence among coordinate triplets (`xu` vs `xsu`, `x` vs `xs` with flags); how leading, interior
  and trailing wrapped spans attach to exact anchors, and how two incompatible anchors are reported while both are kept;
  Float32 rounding at the top of [0, 1) and the Int32 count range; the half-cell note's observable trigger; missing or late
  ids; `source_id` encoding through adapters, JSON and the card; binary topology order versus PDB serials; the row-order
  contract per format without ids; the head's classification timing, its capped fallback, and who owns a paused gzip stream
  across an input prompt; the backend parity matrix (R26 and binary omissions per backend); the Python last-complete-frame
  versus page frame-1 comparison; the far-atom search basis (deterministic across batches), zero-cutoff behavior and what
  an excluded atom still does (drawn, centered); source, sidecar and input-answer precedence; the prefix-and-failure outcome
  at every stage (a failing middle frame, a later worker result arriving first) and the scanner's drain order on a throw;
  prompt and resume without rescanning; per-batch headers (a flagged frame then a flagless one start a new batch) and the
  triplet choice from every triplet present; the identity evidence kept for R8-R13 (names and elements apart, type labels,
  Masses comments, CIF occupancies); exact source position before resolved axes; the bond-shift range check (Int32).
  Two cases from the risk review (2026-12-01), each with a 0d fixture: **a box flip** (`box-flip`: LAMMPS flips a tilt
  by a whole lattice vector mid-run; a wrapped step is taken through Cartesian in the new cell, never as a minimum image
  of the scaled coordinates across a cell change); **the unwrap's molecules** (`rule-only-bond`: R17's walk links frame
  1's pairs by the default element windows *and* the config's bond rules, so a pair only a rule bonds is unwrapped as one
  molecule; a structural bond-rule edit on wrapped input is then a normalization edit, re-read from the nearest
  checkpoint; exact input never depends on it).
- **Phase 2:** canonical detected-rule keys including shells and windows, in one key domain with user rules (which
  detected rings a user cluster replaces); promotion identity through undo (panel and selection keep the rule, undo
  restores the detected row); the export's effective snapshot (rules and settings; the type map and structure name as
  today); the saved-to-session conversion (`ConfigFile` to `UserConfig`): presence at nested fields, aliases and
  unsupported-format errors as today; the `ConfigEdit` variants; per rule-book query, whether hidden rules count; style
  keys by label and element.
- **Phase 3:** what the session owns and what the tab runtime owns; the events and effects, and the outcome event of
  every effect (read paused, read failed, compile failed, revisions); cancellation by job kind; adoption with stale jobs
  and undo back to the same inputs; address restoration (source, view, selection); what undo invalidates (detected
  baseline, panel drafts); folds and drafts surviving tab switches.
- **Phase 4:** per-axis integer image bounds from the inclusive and half-open inequalities, the order of snapping and `eps`,
  for negative, shifted, narrow and non-integer windows, faces, edges and corners; the band's value in fractions; the
  changing-cell output transform for points, limits, centering, outlines and card coordinates (origin added or not; when
  an interpolated cell is singular, step instead); which atoms set an uncut axis's outline and whether it moves with
  centering; the complete one-frame stage order from `compile/pipeline.ts` (cluster and shell resolution, a cluster equal to
  a shell, arrow eligibility per shell and for hidden atoms); the drawing machine's first- and last-run exceptions and
  numeric order before Float32 rounding; how the history-free test disables fragments and locked hulls; field-level
  invalidation (which rule fields are structural) and candidate-cache coverage after eviction; member offsets from frame
  1's bond-shift tree, their use in centering and placement, and rejoin across another image; the winding test with
  self-image and parallel edges; each machine's input and output frontier and the flush order; the run context's inputs
  (rule semantics for frame-1 connectivity, per-rule links, hidden rules, resolved selection, displacements); placed
  versus pulled provenance through hop limits, shells and highlight exceptions; the history-free entry (`compileFrame`)
  and which stages it turns off; the scene document's records (`FileAtom` to `FileArrow`, canonical keys for reopening,
  resolved style per primitive) and the conversion from a committed frame; the band per axis and `eps` in the window;
  one hull per polyhedron key.
- **Phase 5:** checkpoint interval, contents and compatibility (by stage and inputs); byte credits and the oversize-batch
  rule; eviction of candidates, run chunks, ref chunks and per-frame metadata, and what of frame 1 is kept; bounds on
  pinned work; gzip replay; leases held through preparation, display, export and replacement, and that a published
  frame's buffers are never transferred; out-of-order publications and coverage; ordered, cancellable catch-up for seek,
  recompile and retune; a short unresolved run followed by a fillable gap never lets the watermark pass the run's start;
  the hold, resume, loop and clamp rules at the bound and after a shorter replacement.

## 7. Not planned now

- **The scanner or normalizer in C++** (former phase 6, "Track H"): the measurements show no page speedup (E§8).
- **A Python trajectory compile and Python detection:** Python compiles one frame from exported configs (E§10).
- **Identity recovery for files without ids whose order is not guaranteed** (a LAMMPS dump without `id`): such files are
  refused at the first mismatching frame (E§1.1); recovery by spatial matching would need an ambiguity policy first.

## 8. Behavior changes

Each lands with a fixture and a test:
1. **Refs name the canonical atom** (1d): with far atoms in a file, refs and label files name the same atom.
2. **Unwrapped input and image flags are taken as given** (1b, 1c): large genuine steps are no longer folded.
3. **A late far atom is excluded with a note** (1d) instead of failing the frame. From 4d a run masks far atoms by the
   static rule at the rules' cutoff (`bondCutoff`), not the bake's fixed 1e6 A bound.
4. **A label rule takes the whole center** (2c).
5. **Exports hold choices only; detected rules are exported as user rules** (2a, 2b).
6. **A style edit does not recompute topology** (4c, when the style table is activated; 3b only routes it).
7. **Undo exists** (3c).
8. **Folding:** drifting atoms and molecules are shown at the image inside the window on every frame (4d).
9. **Molecule centers use the half-open window:** a molecule on a face is shown once (4b).
14. **Every shift is measured on unwrapped positions** (4d): a bond's identity no longer changes when one end wraps.
15. **Pulls are images at unwrapped-basis shifts, deduplicated** (4d): today's frame-1-only pull inventory gives way to pulls
    over the run; outlines on uncut open axes span the atoms' extent; mixed systems fall back to residues per atom group.
16. **Detection stays on for a kind after one of its rules is promoted** (2b).
10. **Infinite components are placed per atom** (4a): a polymer or framework is not placed as one molecule.
11. **Dissociation follows connectivity** (4d): fragments are placed on their own.
12. **A picked bond or polyhedron opens its own rule; selection follows its atom across folds** (4e).
13. **Edge flicker is damped by a spatial band and debounce** (4d): an image may sit just outside the window by at most the band.
17. **Runs are not snapped** (4d): only a structure (N = 1) snaps positions to faces; a run's frames are drawn as read.
18. **Every frame enumerates its own images** (4d): an atom outside the window on frame 1 enters when it reaches it, and
    Cartesian limits cut on every frame, on exactly the frames an image is outside them.
19. **Two config errors** (4c): a nonzero ref shift on an open axis, and `cells.periodic` on a made-up box.
20. **Clusters, rings, arrows and coverage per frame** (4d): a ring that forms later appears then; covered bonds stay
    hidden on every frame.
21. **Hulls follow epochs** (4d): a ligand set that recurs after a gap is a new hull, and `topology_adaptive` rebuilds
    when the convex hull's faces change.
22. **Some v5 links no longer open** (4e): a ring link by centroid id (`pN`, no v6 counterpart), and a bond link written
    with its endpoints in the non-canonical order; selection clears, as for a removed object.
23. **Residue offsets round half up in Python too** (4g): a `+0.5` residue takes `-1`, as in TS.

## 9. Parked work, by disposition

| Parked | Disposition |
|---|---|
| `docs/plans/rule-book.md` | its precedence text feeds 2c; tokens and ownership dropped |
| `r2-step7` | not merged; its rule commits are replaced by 2c and 4d; its findings become engine tests in 4d |
| `r2-hidden-center-wander` | not merged; its differential case is reused in 4d; its browser cases are accepted at 4d/4e |
| `r2-parity-pilot` (D9 last step) | not merged (0c): new parity tests are fixture-based; kept as a reference |
| step 8 (one owner per state) | phase 3 |
| step 8b (worker topology, transfers; pool close already settles requests) | folded into 5c |
| live-reload progress and retry | 3d |
| findings F§7 bugs | each fixed by the phase that owns its code |

## 10. Removed at the end (checklist)

- The frame-0 scene as the bake's input, kinds and fake sites, rules by position in per-pair lists, frame-0 polyhedra
  adopted by name, the bake/static differential (phase 4).
- The kept index as a second numbering and the far-atom drop that renumbers (phase 1).
- Positional point and primitive ids, selection by mesh and instance slot, non-unique selection keys (phase 4).
- Detection's ownership sets and derived values stored in the config (phase 2).
- Frame shifts written into stored frames; the frame store split between two owners; unbounded frame and candidate
  memory (phases 4 and 5).
- Per-tab state outside the session; the missing undo; state leaking across tabs (phase 3).
- Readers building a library object per frame where a batch call exists (phase 1).
