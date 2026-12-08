# Codex audit of the data-model documents (2026-12-01)

Run: `codex exec --sandbox read-only` at release-2 53cadf1c, against `data-model-findings.md`, `data-model-end-state.md` and `data-model-transition.md`. Kept verbatim as the input to their next revision.

Audited `release-2` at `53cadf1c` by reading the code, tests, and design history. The working tree stayed clean. I did not run tests. **F** refers to `data-model-findings.md`, **E** to `data-model-end-state.md`, and **T** to `data-model-transition.md`.

## High

1. **E §§3.4–3.5, 5.1–5.3 and T §4 — Copy keys collide in ordinary windows.** An atom at fractional `0.2` has two copies in `[0,2]` without any face duplicates. At `0`, it has three. Bonds, polyhedra, clusters, and arrows also collide when their atom-only keys are repeated in another period. Define stable window-relative replica slots independently of the instantaneous lattice lift. Key rendered primitives by their endpoint, center, or member copy slots and carry a separate chemical identity for selection across folds. Canonicalize self-image bonds by shift sign. T’s `(atom, image)` key needs the same distinction. `README.md:418`, `web/src/motion-compile/pairs.ts:19`.

2. **E §§3.5–3.7, 5.3 — Pulls lack a placement equation and a deduplication rule.** An integer image shift alone cannot locate another atom from an anchor. If A is at `0.95` and B at `0.05`, B’s neighboring copy is at `1.05`, from `B + 1`. Two bonds or shells can also request that same B copy under different parent keys. Define the lift in one coordinate basis, deduplicate by `(atom, resolved lift)` per frame, and union the requesting runs. Resolve closing bonds against that same set. When only one endpoint folds, sample both ends in the bond’s common lift for the interval, including any temporary endpoint copy. Decide whether dynamic pulls replace the current ragged edge and remove the conflicting paragraph if they do. `docs/ui.md:479`, `web/src/compile/bonds.ts:96`, `web/src/motion-compile/pairs.ts:6`.

3. **E §§3.2–3.3 and T §§1–2, 8 — The wrapped-to-exact switch can destroy exact displacement.** Minimum-image joining at every column switch can move an authoritative `xu` or flagged coordinate into the wrong image. Wrapped samples also cannot reveal that a true step exceeded half a cell. Define triplet precedence when several are present, preserve exact anchors, and specify how wrapped spans attach to those anchors. Carry coordinate convention, origin, and image flags out of decode. Declare a convention or input override for formats such as extxyz that do not establish wrappedness. Limit notes to observable ambiguities and land the R2/R3 changes in Phase 1. `docs/plans/reader-contract.md:18`, `:27`, `:179`.

4. **E §§1.2, 3.2–3.3 — Temporal unwrap and making a molecule whole are two different operations.** With frame 1 as read, a bonded pair at `0.98` and `0.02` has the wrong center and extent if compile averages the stored fractions directly. Build frame-local integer lifts from the periodic bond graph before computing centers. Keep the config-independent R17 unwrap forest distinct from the config-resolved placement graph so a bond edit has a defined impact. Detect infinite components using all qualifying edges, including self-image and cycle-closing edges. Define which unbonded residue groups fall back to residue placement in a mixed system. `web/src/structure/unwrap-forest.ts:24`, `web/src/compile/molecules.ts:27`, `:93`, `:121`.

5. **E §§3.3–3.7 — Half-cell extent is an inadequate dissociation rule.** An intact chain can already span more than half a periodic cell. An open-axis fragment can dissociate without any periodic extent to test. A frame-by-frame fallback can also split and rejoin the same molecule repeatedly and change which copy a selection names. Specify how loss of connectivity creates independently placed fragments, how they inherit placement and centering identities, and when they rejoin. Give any extent-based display fallback its own metric and persistence rule.

6. **E §§1.1, 3.1, 3.4, 5.3 — The cell and window contracts lack a common coordinate convention.** Specify whether Cartesian limits and interpolation use box-relative or original Cartesian positions, how changing origins and cell bases are handled, and what happens when a real cell appears or disappears. Keep raw PBC distinct from resolved PBC and state whether an override can make a synthetic box periodic. Define an uncut open axis as having a membership rule independent of its finite display outline. Test a skew slab with a changing cell and a cell-less run with later atoms outside the synthetic box. `docs/plans/reader-contract.md:18`, `:268`, `:358`, `web/src/structure/fastatoms-batch.ts:70`, `web/src/binary/steps.ts:109`.

7. **E §§3.4, 3.7 — Folding, debounce, and exact window membership conflict.** Holding the old image after a crossing leaves it outside the window. A narrow window such as `[0,0.5]` can have no copy, and crossing its upper edge need not produce a copy at the lower edge. Define per-frame integer image enumeration for arbitrary widths, with explicit epsilon and endpoint rules. Specify whether smoothing may show an image outside the window and whether a fold occurs at the sampled frame boundary or at the interpolated crossing. Scope the no-gap claim to windows that cover a full period. `web/src/compile/lattice.ts:149`, `web/src/motion-compile/motion-box-runs.ts:63`, `README.md:396`.

8. **E §§3.4, 4.2, 5.3 — Keep centered is needed before the supposedly stateless window test.** The window test depends on a reference group established from frame 1 and on that frame’s centering transform. An omitted open axis has no window midpoint, and a run may have no finite molecule. Resolve an immutable frame-1 placement context before dispatching window work. Specify tie-breaks, the no-molecule fallback, the finite target on uncut axes, and whether the reference group follows dissociation. Publish the resulting transform once and use it for both placement and sampling. Today’s fallback is all atoms, with the resolved box midpoint as target. `web/src/compile/centering.ts:27`, `web/src/motion-compile/frame-shifts.ts:9`.

9. **E §§0, 4.3, 5.3–5.6, 6 — The middle contract still reaches upstream in both directions.** Sampling currently requires the upstream trajectory and a shift computed from config. A reference to the original file can also require renderers to decode, normalize, load topology, and recover sidecars. Give scene/motion a self-contained sampling interface over immutable normalized coordinate buffers, resolved transforms, cells, and point recipes. Serialize actual coordinates for one-frame JSON and use a normalized companion format if multi-frame serialization is added. Keep candidate caches and incremental assembly state private to compile, and publish style changes from resolved inputs without reading prior scene output. Pass camera and render settings as separate render inputs. `web/src/ui/trajectory-motion.ts:41`, `:53`, `src/gemmy/render/runner.py:202`.

10. **E §§3.6, 4.1–4.2, 5.1–5.3 and T §§5, 8 — One-frame semantics are missing from the unified engine.** The current compile applies Cartesian limits to sites after whole-molecule placement, uses strict selection to suppress pulls, can add exact `shell_of` and highlighted centers outside the window, and adds displacement corners before closing bonds. E leaves those interactions undefined or promises unconditional whole molecules and shells. Specify the stage order, the membership rules for hidden and ghost points, and the point recipes for cluster centroids and arrow endpoints. Name each intentional change. Also specify whether `topology_adaptive` survives. A constant ligand set can change its hull without changing membership. `web/src/compile/pipeline.ts:171`, `:197`, `:227`, `:306`, `:426`, `web/src/compile/selection.ts:45`, `web/src/types.ts:65`.

11. **E §§4.2, 4.3, 9 and T §5 — The proposed equality test has invalid preconditions.** Hysteresis, debounce, frame-1 grouping, centering, and epoch hulls make a fresh compile of frame `k` differ from a slice of the run. Existing parity deliberately excludes smoothing, near-threshold distances, hull faces, and some ragged edges. Require `N=1` parity with the static compile, compare frame `k` under shared frame-1 facts with smoothing off, and separately test history-dependent behavior. Define inclusive cutoff precision for both twins. The current tracker rounds thresholds to Float32. Also specify that the current tracker tests only the **first** normal-window match as the earlier challenger, and that debounce fills short gaps before dropping short interior runs. `tests/test_ts_differential.py:1`, `web/src/motion-compile/connectivity.ts:76`, `:101`, `:235`.

12. **E §§0, 4.3, 5.4, 7.1 — Settledness and hold cannot work as specified across edits.** A topology edit at frame 100 can publish a new revision settled only through frame 1, while playback promises both to keep the head and to draw only settled frames. Define immutable published snapshots with a stable prefix and a replaceable provisional tail. Derive the frontier from each temporal operation and flush on EOF or a retained-prefix failure. Hysteresis is causal. Gap filling followed by short-run removal can need more than one debounce window. Specify whether the old revision remains on screen until the replacement covers the current head or whether the head clamps. Bound fractional sampling by available coordinates as well as settled topology, and define what happens in `Holding` when EOF arrives at the held head. `web/src/motion-compile/connectivity.ts:101`, `:235`, `web/src/playback/model.ts:88`.

13. **E §§1.3, 7–7.1 and T §§5–6 — Mid-read edits and errors need a revision protocol.** Label and type maps affect the atom table and may affect the R17 forest, yet E classifies labels as topology-only. The state diagrams also omit rapid edits during `FrameOne` and `Retuning`, projection changes after `Done`, and compile failure as a separate outcome. Classify raw label/type edits by the normalization inputs they change. Give read, topology, and paint work separate generation identities, and define adoption of batches and publication across edits and tab switches. Specify an ordered failure boundary including valid frames earlier in the failing batch. The current coordinator rejects the whole batch, and read failure stops playback. `web/src/trajectory/coordinator.ts:74`, `web/src/trajectory/read-job.ts:194`, `web/src/ui/trajectory-session.ts:166`.

14. **E §§1.4, 4.4, 8 and T §§2, 5, 7 — Python cannot supply the promised adapters and search under the stated homes.** Python currently uses ASE for compile neighbor lists, and fastatoms is a dev dependency group. The proposed batched API and exact coordinate metadata need a binding release before Phases 1 and 4 can depend on them. Python also has no chemfiles adapter, and its PDB/GRO paths fail R26 parity. Put the upstream API and package decisions before their consumers, or specify an ASE implementation and the cross-backend parity scope. Add explicit offline trajectory entry points, including binary topology inputs if supported. Preserve the existing CLI last-complete-frame behavior unless Phase 8 names a change. `src/gemmy/compile/bonds.py:26`, `pyproject.toml:60`, `tests/test_reader_contract.py:133`, `src/gemmy/cli.py:104`, `docs/plans/reader-contract.md:257`.

15. **T §§0, 4 — The v6 sequence cannot stay green.** Phase 3a switches schema, goldens, version, and Blender while 3b still owns the writers and 3c owns page readers. The viewer and Python reject a mismatched version. Record the contract decision separately if desired, then switch writers, readers, validation, goldens, and version wiring in one behavior-neutral commit. Use one authoritative version source for standalone TS tests as well as the injected page. `CLAUDE.md:62`, `src/gemmy/scene.py:140`, `src/gemmy/view.py:76`, `web/src/compile/pipeline.ts:46`, `web/src/scene/read.ts:85`.

16. **T §§0, 2, 5–7, 9 — The intermediate dependencies run in the wrong order.** Phase 1 removes kept indices before current compile and motion consumers can address full atom arrays. Phase 4e changes the hold limit and frame ownership while Phase 5 supposedly works in disjoint files, even though `ui/trajectory-load.ts` and `ui/trajectory-bake.ts` wire both. Define the full-index compile exclusion and migrate its consumers together in Phase 1. Land the session-facing generation and publication interface before progressive enablement. Assign the remaining Step 8b worker topology and transfer work explicitly. Pool close already settles requests at this checkout. `web/src/ui/structure-model.ts:41`, `web/src/ui/trajectory-load.ts:115`, `web/src/ui/trajectory-bake.ts:114`, `web/src/motion/pool.ts:108`, `docs/plans/release-2.md:730`.

## Medium

17. **E §§2.1–2.3, 7, 10 and T §3 — Derived detection lacks precedence, reset, and migration semantics.** Define per-kind defaults for a bare file, a supplied config with an omitted list, and an explicitly empty list. Specify overrides by match domain and shell/window, promotion of one detected row, clearing detection, and the baseline for resetting a promoted row. Current reset values survive promotion. A Python detection twin and materializing detections as user rules on export make different promises. Choose one before 2a and align §8’s parity exit. Define the detector’s search reach before resolved-rule cutoffs exist. `web/src/ui/structure-load.ts:344`, `:392`, `web/src/ui/structure-model.ts:89`, `docs/plans/release-2.md:1358`.

18. **E §§0, 2.3, 5.1–5.2, 7 — Revision-scoped rule positions cannot support persistent keys by themselves.** Deleting row 2 can silently rebind a picked primitive, folder, or link to the old row 3. Detected keys such as `polyhedron:auto:Al` omit ligand scope and match mode. Define a stable authoring identity or explicit cross-revision remapping, and a canonical detected-rule key that distinguishes coexisting rows. For polyhedra, distinguish persistent selection identity from a ligand-set epoch and its occurrence. `web/src/react/style-panel/shape-titles.ts:45`, `docs/plans/release-2.md:1379`.

19. **E §§1.1, 10 and T §§2, 7 — Canonical identity needs a source-ID policy.** “One row per atom of the file” also needs to account for decoded atoms, such as expanded CIF sites, and binary atoms supplied by topology. Specify uniqueness and scope for source IDs, duplicate IDs, exact integer representation beyond `2^53`, missing IDs after frame 1, and the row-order promise when the format has no IDs. Phase 6’s proposed displacement inference needs an ambiguity policy and must respect that promise. Define one reversible ref syntax for source IDs, canonical indices, and image suffixes if both numbering schemes are exposed. `docs/plans/reader-contract.md:129`, `:169`, `web/src/structure/batch-frames.ts:33`, `web/src/ui/structure-load.ts:206`.

20. **E §§3.8, 4.2–4.3 and T §§2, 5 — Far-atom policy conflates search limits with display membership.** The current cutoff depends on visible rules, and at zero cutoff Python drops nothing. A lazy or enlarged candidate search and multi-period drift can see different magnitudes from frame-1 input. Specify when the exclusion mask is recomputed or frozen, the cutoff used for detection and retunes, and whether periodic path coordinates are rebased for search before applying numerical limits. Define later search failure separately from reader failure and from ordinary open-axis window exclusion. `README.md:390`, `src/gemmy/compile/far_atoms.py:32`, `:224`, `web/src/compile/pipeline.ts:294`, `web/src/motion-compile/candidates.ts:96`.

21. **E §§4.2–4.3, 5.5, 7 and T §§5–6 — Retune and paint need precise dependencies.** The stateless search must cover widened hysteresis ranges to support retuning. A changed window, newly named pair, or cutoff above the cached envelope may need different work. Atom visibility creates or removes spheres and can gate arrows. Rule visibility affects precedence, cutoffs, and pulls. Define candidate-cache coverage and invalidation. Specify which appearance fields can update only style data, and which renderer resources still need regrouping after a material or radius edit. `web/src/motion/bake.ts:36`, `web/src/ui/trajectory-bake.ts:168`, `web/src/compile/pipeline.ts:441`, `:530`, `src/gemmy/render/runner.py:100`.

22. **E §§1.2–1.3 and T §2 — The scanner can stay while its orchestration changes.** Today the head reads until it can classify the input or hits its cap, then closes its stream. The trajectory job opens its source separately. A gzip offset is in decompressed bytes, and a binary batch is a step range. Add a head handoff step carrying the normalized first frame, refs, and cursor or live gzip stream. Spell out capped head fallback, single-frame and binary paths, the small-batch ramp, and bounded queues. Avoid promising one call per ASE or chemfiles batch until the adapters expose it. `web/src/ui/trajectory-head.ts:111`, `web/src/trajectory/read-job.ts:97`, `:160`, `web/src/trajectory/batch-size.ts:4`, `web/src/bytes/source.ts:25`, `web/src/binary/steps.ts:98`.

23. **E §§5.4, 6–7 and T §6 — A sliced presenter needs a committed shown frame.** With asynchronous preparation, requested head, committed buffers, picks, export, and card can refer to different frames. Version also needs to change on style-only updates. Publish the committed version, time, selection, and buffers together, and define which readouts may lag. Selection, camera, style, and quality changes can request redraw without coordinate motion. Move attach, stage swaps, and export sampling in an explicit presenter step, and define how continuous playback presents completed frames when preparation takes longer than the clock interval. `web/src/ui/presenter.ts:65`, `:85`, `:119`, `web/src/ui/trajectory-bake.ts:141`, `web/src/ui/export.ts:128`.

24. **E §§3.5, 6.1, F §5 and T §7 — Narrow the performance claims to the measurements.** The 8.3 s profile is from the old per-frame reader. Wasm parsing itself took 24%, and the 82–88 MB/s parity runs differ from the stripped-down `readAll` spike. The scanner figures measure indexing, and the 22–61 ms CPU preparation figures do not establish a scrub improvement while the reported GPU draw is 105–183 ms. Image runs can also grow once per fold, and stable copy slots do not bound coordinate or candidate storage. Report stages and peak memory separately, retain the frame-window decision as explicit work or scope, and benchmark flat adapters and sliced presentation before claiming gains. `docs/archive/motion-log.md:525`, `:550`, `docs/plans/release-2.md:563`, `:594`, `docs/plans/motion.md:421`.

25. **T §§1, 5, 8–9 — The behavior ledger and parked-work assignments are incomplete.** Phase 0 says to settle E §10 but names only two of its four choices. Phase 4 demands unchanged v6 goldens while half-open molecule faces, infinite components, dissociation, later pulls, and moving clusters/arrows can change output. Add the geometry and coordinate decisions to Phase 0, and give each changed behavior a contract commit and fixture. Put hidden-center disappearance and its highlight/card browser cases at the joint Phase 3c/4c acceptance boundary. Those failures require the Phase 4c geometry to reproduce. Add live-reload progress and retry to Phase 5 explicitly. `docs/plans/data-model-end-state.md:562`, `docs/plans/release-2.md:1365`, `:1373`, `web/src/ui/loader.ts:129`, `:332`.

26. **F §§1a, 3, 6–7 — Bake construction and edit behavior are overstated.** Bake rules consume a scene augmented with outside atoms, plus resolved config and atom count. The code already shares static matchers and the pull predicate. A recompile can retune, reread to rebake, defer until read end, or take the no-pairs path. A style edit can reuse the wander scan even when it rebuilds the whole-run scene. Describe those paths and qualify the differential test’s exclusions. `web/src/ui/trajectory-bake.ts:37`, `:96`, `:156`, `:174`, `web/src/ui/trajectory-load.ts:115`, `web/src/motion-compile/motion-rules.ts:47`, `web/src/compile/bonds.ts:96`, `tests/test_ts_differential.py:1`.

27. **F §§2.1–2.2, 7 — Atom identity claims overstate what is checked.** The chemfiles PDB adapter uses file order and exposes residues, without surfacing PDB serials. Text R16 checks whole-file count, then compares PBC and the retained batch identity. Identity can be a mapped label or raw type, and a later ID column is ignored if frame 1 had none. Distinguish the parsed ID order from the exact head’s position order. Python explicitly sorts dump metadata rows, while fastatoms dump batch ordering has a recorded measurement. Keep backend order of the remaining arrays and LAMMPS data as the specific verification questions. `web/src/binary/first.ts:19`, `web/src/trajectory/coordinator.ts:74`, `web/src/structure/batch-frames.ts:33`, `web/src/structure/fastatoms-batch.ts:83`, `src/gemmy/readers/lammps_dump.py:99`, `docs/archive/motion-log.md:559`.

28. **F §§2.1, 3–5, 7 — The far-atom and format inventories are misleading.** TS’s `0.1 Å` pre-drop is for the generated-defaults path. A supplied config skips it. Python also synthesizes a no-cell box, and ASE guesses formats outside the supported core under R14. Separate Python’s lack of a trajectory reader from the existing last-complete-frame paths. Treat load-time versus compile-time trimming as established behavior, with the exact cross-backend drift case to be tested. `web/src/ui/structure-load.ts:344`, `src/gemmy/readers/record.py:60`, `src/gemmy/readers/ase_reader.py:53`, `docs/plans/reader-contract.md:87`, `:257`.

29. **F §§3–4, 8–9 and E §§0, 6 — The export and persistence inventory misses important inputs.** PNG captures the displayed canvas, and traced SVG samples current motion and can read config-derived pre-bake break lengths. Config export also merges the actual type map and structure name from model state. Document these paths and the separate Blender render plan. Distinguish user-picked label elements from inferred values in the choices-only discussion. Define which addressable sources can carry a selection link. Gallery examples currently serialize an empty query, while dropped files have no reopen address. `web/src/ui/export.ts:89`, `:128`, `:193`, `web/src/ui/trajectory-motion.ts:41`, `web/src/scene/source.ts:188`, `src/gemmy/render/runner.py:202`.

30. **E §§1, 7 and T §§2, 6 — The session omits first-load interaction and budget state.** The reader depends on format selection, type-map resolution and presets, label-element picks, and binary topology input before it can always produce frame 1. The page also has real limits for base atoms, sidecars, and generated box sites. Include the input-needed and resume transitions, plus source and sidecar precedence, in the read/session contract. Carry forward the load and replica budgets when switching to full atom tables and wider windows. `web/src/ui/structure-load.ts:223`, `:294`, `:336`, `web/src/ui/load-budgets.ts:8`, `web/src/compile/lattice.ts:37`, `:226`.

## Low

31. **F §§2.4, 3–4 — Correct several ownership labels.** Schema v5 has two written constants. The injected page value comes from Python. Centering writes `frame.shift` alongside the coordinates. `Loaded.doc` and the compiled frame’s scene can be two owners of the same object. Distinguish implicit Auto and resolved scheme from the Auto field in the config model and its omission on export. The exporter also emits many other populated defaults, so choices-only export needs presence tracking beyond the named removals. `src/gemmy/view.py:76`, `web/src/compile/pipeline.ts:46`, `web/src/motion-compile/frame-shifts.ts:9`, `web/src/ui/structure-config.ts:58`, `web/src/compile/config-export.ts:27`.

32. **F §§3, 6–7 and T §6 — Name the actual lifetimes and symptom.** Fold state in the Tweakpane map and React drafts/filter state have different owners. Live version state is stamped before the fetch, so a failed fetch can suppress another status event carrying the same version. Record that retry failure separately from missing progress. For hidden selections, record the observed empty instance appearing at the origin and require the highlight to disappear while the key remains selected. `web/src/react/style-panel/tweakpane-adapter.ts:95`, `web/src/react/style-panel/sections.tsx:62`, `web/src/ui/loader.ts:129`, `:332`, `docs/plans/release-2.md:1365`.

33. **F introduction and E §§3.8, 6–7 — Fix the baseline and renderer wording.** Update the findings’ baseline from `0c578559` to the audited commit. Specify the display-box outline independently of cut membership and preserve the made-up-box marker for its visibility default. The readout gate intentionally lets the frame label lag the picture while playing, even with a common hold limit. State that policy directly. `docs/plans/data-model-findings.md:4`, `docs/ui.md:470`, `web/src/ui/presenter.ts:109`.
---

# Second review (consolidated, 2026-12-01)

A second, independent review of the same three documents at 53cadf1c, provided by the owner (`/tmp/gemmy-release-2-data-model-review.md`). Kept verbatim.

## `release-2` Data-Model Redesign Review (`data-model-*`)

- **Reviewed Branch / Commit:** `release-2` @ `53cadf1c`
- **Worktree Inspected:** `/Users/chazeon/Projects/blender_ssp/.claude/worktrees/release-2-dadccd`
- **Documents Reviewed:**
  - `docs/plans/data-model-findings.md` (262 lines)
  - `docs/plans/data-model-end-state.md` (577 lines)
  - `docs/plans/data-model-transition.md` (183 lines)
  - Archived benchmarks & rulings: `docs/archive/motion-log.md`, `docs/archive/trajectory-clean-design-log.md`, `docs/plans/release-2.md`
- **Review Date:** 2026-12-01

---

## Executive Verdict

**Conceptually, yes — this is a major architectural leap over `motion-plan`. Structurally, it is not yet ready to execute as written.**

The core seam (`E§0`: `[structure/trajectory] -> compile -> [scene/motion] -> render -> [output]`, with static compile = `N = 1` of the same engine, provenance-carrying primitives, choices-only config, and continuous reading paths separated from per-frame display folding) fixes the exact root cause of `motion-plan`'s drift. However, there are **blocking keying and dissociation bugs in `E§3`/`E§5`**, **internal drift between `end-state.md` and `transition.md`**, **dropped memory bounds from the archived benchmarks**, and **a multi-language co-development trap** that will burn tokens again if Phases 1–6 are executed inside `release-2` as written.

---

## What Is Already Strong

- **Right central seam (`data-model-end-state.md:7-50`):** Renderers, picking, details card, and exports read only `scene / motion` and never reach back into config, compile, or trajectory.
- **Clean 3-document separation:** Current state (`findings`, 262 lines), target contract (`end-state`, 577 lines), and migration order (`transition`, 183 lines) with explicit parked-work disposition (`T§9`) and deletion checklist (`T§10`) eliminate living-diary bloat.
- **Fixing the two worst data-model poisons:**
  - Stopping `far_atoms` from renumbering atoms (`E§1.1`, `T§1d`) so refs, label files, and displacement files share one canonical `atom` ID.
  - Keeping config strictly for user choices while deriving detection and resolved styles (`E§2.1–2.2`, `E§5.5`).
- **Explicit state machines & preserved wins:** Clean `Read` / `Compile` / `Playback` state machines (`E§7.1`) and keeping the already-working resumable scanner (`E§1.2`) and `connectivity.ts` drawing machine (`E§4.2`).

---

## Consolidated Findings

### P0 — Spec Bugs & Contradictions (Fix Before Phase 1)

#### 1. Primitive & Copy Keying Breaks Crystals, `image_centers`, and `[0, 2]` Windows (`E§3.5`, `E§5.1–5.2`)
- **Bonds (`data-model-end-state.md:363-364`):** Keying a bond solely by `(atom a, atom b, relative shift, rule id)` in canonical order means there is **only one bond primitive** for a pair across a periodic boundary. You cannot draw a boundary bond on **both** opposite faces of a unit cell (e.g., `Na` at `0.05` ↔ `Cl` at `-0.05` on the left face and `Cl` at `0.95` ↔ `Na` at `1.05` on the right face are the exact same canonical tuple), nor can you draw multiple periodic copies in a `[0, 2]` window (`E§3.4`, line `242`).
- **Polyhedra & clusters (`data-model-end-state.md:365-367`):** Keying a polyhedron by `(center atom, rule id, epoch)` has no copy/slot identifier, so `image_centers` on a face atom (`E§3.6`, line `280`) or a `[0, 2]` window cannot represent 2–8 simultaneous polyhedra around the same `center atom`.
- **Placed copies (`data-model-end-state.md:268`):** A face offset triple of `{0, 1}` only handles window widths `<= 1` cell. For `[0, 2]` or `[0, 1.5]`, an atom has 2–3 simultaneous copies inside the window (and for `[0, 1.5]`, the second copy appears/disappears as the atom crosses `0.5`, meaning placed copies need existence runs as well as placement runs).
- **Pulled copy duplication (`data-model-end-state.md:270`):** Keying a pulled copy by `(anchor copy, relative shift, atom)` creates **overlapping spheres** at identical coordinates whenever an outside-box atom (e.g., a bridging `O`) is pulled by two different inside-box atoms (and chains further under `complete: polyhedra`).
- **Fix:** Key placed copies by `(atom, slot ∈ ℤ³)` (relative period offset inside the window, not `{0, 1}`), anchor drawn bonds/polyhedra/clusters to their host copy/slot (separating chemical pair identity from drawn slot instances), and specify deduplication for coincident pulled copies on the same physical image.

#### 2. Half-Cell Molecule Dissociation Rule Breaks Intact Large Molecules (`E§3.3`)
- `data-model-end-state.md:236-237`: *"On a frame where a molecule's extent passes half a cell, it is placed atom by atom instead."*
- Any intact protein, DNA strand, or long polymer in a tight periodic box (`dna-1bna`, `glut1-4pyp`, `nucleosome-1kx5`) has a normal end-to-end bounding extent `> 0.5 L` on frame 1 — this rule would shatter it atom-by-atom immediately.
- **Fix:** Trigger dissociation on **bond-vector stretch** (e.g., any frame-1 bond vector in the molecule exceeds `> 0.5 L` or a cutoff multiple), not total molecular bounding extent.

#### 3. `data-model-transition.md` Contradicts `data-model-end-state.md` After `53cadf1c`
- `T§3a` (`data-model-transition.md:93`) still states **`Points keyed by (atom, image)`** — directly contradicting `E§3.5` / `E§5.1`, which forbid keying by absolute image. Implementing `3a` as written guarantees an immediate `scene v7` rewrite in Phase 4.
- `T§0a` (`data-model-transition.md:38-47`) still refers to *"the two choices"*, while `E§10` (`data-model-end-state.md:562-577`) now has **four** (omitting R2/R3 unwrapped/`ix iy iz` semantics and `E§3` geometry rulings).
- `T§8` (`data-model-transition.md:149-159`) omits all user-visible behavior changes introduced by `E§3` (folding drifting atoms into the box, infinite-component detection, dissociation fallback, honoring `xu` and `ix iy iz`).

---

### P1 — Memory, Identity & Correctness Gaps

#### 4. Bounded Memory (the Proven Bottleneck) Disappeared from `end-state.md`
- Archived benchmarks proved **memory**, not CPU, is the real ceiling on large trajectories (`docs/archive/trajectory-clean-design-log.md:166-194`): on the 1.1 GB dump (`8,192` atoms × `4,001` frames), peak Chrome RSS hit `3,942 MB` before dense `PairTrace` (`2,941 MB` peak / `718 MB` at +30 s after dense trace), with `402 MiB` in `FrameStore` and `400 MB` in `PairTrace`.
- `end-state.md` (`E§1.1`, `E§4.3`) implies keeping all unwrapped frames resident in RAM, dropping the bounded frame-window + re-parse-on-seek design from `docs/archive/motion-log.md §11.5` (`lines 687-697`), and specifies no byte-credit backpressure between `Read` and `Compile`.
- Storing unwrapped `Float32` coordinates directly also loses precision when atoms diffuse `> 1,000` cells; keep wrapped `Float32` `[0, 1)` + `Int16` cell-wrap counts (or chunk-local `Float64` bases).

#### 5. Positional `bond:3` User Rule IDs Still Break Live UI State (`E§2.3` vs `E§7`)
- `E§2.3` (`data-model-end-state.md:171`) defines a user rule ID as its list index (`bond:3`), while `E§7` (`line 458`) keys panel folds, drafts, and selections by rule ID — preserving the exact *"index keys shift on Remove"* bug documented in `data-model-findings.md:146`.
- **Fix:** Use positional `bond:3` only in exported/serialized `scene.json`; assign stable monotonic session IDs (`u1`, `u2`, …) inside `TabSession` across edits and undo.

#### 6. Minor Spec Precision Fixes
- `E§4.3` (`data-model-end-state.md:341`): *"minus the debounce and hysteresis lookahead"* — hysteresis is causal (`0` future frames); only **debounce** has lookahead `m`.
- `E§3.8` (`data-model-end-state.md:299-300`): Letting a late-frame far atom crash the search should instead exclude that atom on that frame with a warning/note.

---

### P2 — Multi-Language, WASM Benchmarks & Token-Burn Findings

#### 7. Archived Benchmarks Rule Out Phase 6 (`Track H` C++ Scanner & Normalizer) as a Web-Speed Move

| Operation | Measured Performance | Source |
|---|---:|---|
| TS byte scanner (`web/src/scan/`) | **561–605 MB/s** (pool consumes ~330 MB/s) | `docs/archive/trajectory-clean-design-log.md:64` |
| TS R17 unwrap (8,192 atoms) | **0.07 ms/frame** (~0.28 s / 4,001 frames) | `docs/archive/motion-log.md:675` |
| TS frame-major wander scan | **1.5 s → 0.15 s** (8,192 × 4,001) | `docs/archive/trajectory-clean-design-log.md:310-312` |
| Per-frame embind + JS `Structure` overhead (234 MB dump, 8.3 s) | **28%** (`~2.3 s`) vs **24%** (`~2.0 s`) WASM parse | `docs/archive/motion-log.md:532-543` |
| Batched `readAll` + 6-worker pool | 234 MB: **8.3 s → 1.0 s**; 1.1 GB: **41.7 s → 3.3 s** | `docs/archive/motion-log.md:550-563, 755-759` |
| Batched `neighborListBatch` (234 MB dump) | Pass 1: **28.0 s → 3.9 s** (`140 → 1,020 fps`, **7.2×**) | `docs/archive/motion-log.md:585-595` |

- **Implication:** Pure TS is already fast on linear byte scans and flat array loops, while WASM carries web friction (no `SharedArrayBuffer`/COOP-COEP on GitHub Pages, per-worker module init, bundle size).
- **Keep Phase 1b** (flat typed-array batch outputs from `readAll` / `chemfiles` to kill the **28%** embind/object-crossing tax), and **cut/demote Phase 6** (`Track H` C++ scanner & normalizer, estimated at **12–15 days** in `trajectory-clean-design-log.md:139`) — it buys virtually zero web speedup.

#### 8. Multi-Language Twins Are Unavoidable, But Lockstep Co-Development Is Avoidable
- Python must remain first-class for Blender, CLI, and scripting (`docs/plans/release-2.md:1383-1386`), which only strictly requires `N = 1` static `scene.json` compilation, config validation, rule book, and single-frame readers (Blender itself only reads `scene.json` via `scene.py` and `geom.py`).
- Porting auto-detection (`E§10 #2` / `T§2b`) and full multi-frame trajectory compile (`T§4d`) to Python *while* iterating on `E§3` folding/keying doubles parity churn and token spend (the exact pattern behind `scan/`'s 79-commit thrash).
- **Strategy:** Settle `E§3`/`E§4` in TypeScript first against language-neutral JSON contract fixtures; choose the export-writes-detected-rules option (`E§10 #2`) for now; and defer `T§4d` (offline Python trajectory compile) until TS has stabilized in real use, then port in one clean pass.

#### 9. Transition Sequencing & Mega-Branch Risk (`T§3b`, Phases 1–6)
- `T§3b` (`data-model-transition.md:98-99`) rewrites the *old* whole-run assembly to consume `v6` keys only to delete it in `4c`. Merge `Phase 3` + `Phase 4` (skipping throwaway edits to old whole-run code), or pull `Phase 5` (`TabSession` + paint/topology/projection edit impact + undo) ahead of `Phase 3/4` for immediate stability.
- Ship Phases 1, 2, 3+4, and 5 incrementally to `main` instead of stacking all 6 phases onto a single long-lived `release-2` branch.

---

## Recommendations on `E§10` Open Choices (`data-model-end-state.md:562-577`)

1. **Refs (`E§10 #1`):** Use canonical `atom` id everywhere internally; optionally display `source_id` in the UI details card, without overloading config ref syntax with two unprefixed numbering schemes.
2. **Python detection (`E§10 #2`):** Have browser config export write detected rules as explicit user rules for now instead of duplicating `default-rules` / `default-shapes` / `default-rings` into Python.
3. **Unwrapped / image flags (`E§10 #3`):** Accept `xu` and `ix iy iz` as given (update R2/R3); re-wrapping genuine large steps on already-unwrapped inputs is a bug.
4. **Geometry choices (`E§10 #4`):** Half-open molecule windows, 1-hop pulls, and selections following folds are sound — fix the dissociation trigger (`bond stretch`, not `extent > L/2`) and copy/slot keying first.

---

## Pre-Phase-1 Checklist

- [ ] Fix `(atom, slot ∈ ℤ³)` + host-copy keying for bonds/polyhedra/clusters and pulled-copy deduplication in `E§3.5` / `E§5.1–5.2`.
- [ ] Change dissociation in `E§3.3` from molecule extent `> L/2` to bond-vector stretch.
- [ ] Re-sync `data-model-transition.md` (`T§0a`, `T§3a`, `T§4a`, `T§8`) with `data-model-end-state.md` (`53cadf1c`).
- [ ] Restore bounded `FrameStore` windowing (`motion-log.md §11.5`) + wrap-safe `Float32` + backpressure into `E§1` / `E§4`.
- [ ] Give `TabSession` monotonic in-memory rule IDs (`u1`, `u2`, …) instead of positional `bond:3` for live UI state.
- [ ] Keep Phase 1b flat batch decoders; drop/defer Phase 6 (C++ scanner/normalizer), `T§2b` Python detection, and `T§4d` Python trajectory compile until TS stabilizes; ship phases incrementally to `main`.

---

# Gemini review of revision 2 (2026-12-01)

Provided by the owner (`/tmp/gemmy-release-2-data-model-rev2-review.md`), reviewing b2a619d2. Kept verbatim.

## `release-2` Data-Model Revision 2 Review (`b2a619d2`)

- **Reviewed Branch / Commit:** `release-2` @ `b2a619d2` (commits `74eced0f..b2a619d2` since `53cadf1c`)
- **Worktree Inspected:** `/Users/chazeon/Projects/blender_ssp/.claude/worktrees/release-2-dadccd`
- **Documents Reviewed:**
  - `docs/plans/data-model-end-state.md` (581 lines, Revision 2)
  - `docs/plans/data-model-transition.md` (184 lines, Revision 2)
  - `docs/plans/data-model-findings.md` (268 lines, corrected)
  - `docs/plans/data-model-audit.md` (199 lines)
- **Review Date:** 2026-12-01

---

## Executive Verdict

**Approved to proceed to Phase 0.** Revision 2 (`b2a619d2`) cleanly resolves every P0, P1, and P2 blocker from the previous review while keeping the specification compact (`end-state.md`: 581 lines; `transition.md`: 184 lines). Only **three surgical 1–2 sentence clarifications** remain in `data-model-end-state.md` to prevent edge-case bugs during Phase 4 implementation.

---

## Resolution Scorecard (Previous Findings vs. Revision 2)

| Prior Finding | Status in `b2a619d2` | Where Resolved |
|---|---|---|
| **P0.1** Primitive/copy keying broke crystals, `image_centers`, `[0, 2]` windows, and pulled-copy dedup | **Resolved** | Enumerated `slot ∈ ℤ³` (`E§3.4`), pulled-copy dedup (`E§3.5`), and separated **drawn key** vs. **chemical identity** (`E§5.2`). |
| **P0.2** Molecule `extent > L/2` dissociation broke intact large proteins/DNA | **Resolved** | Dissociation now follows **bond-graph connectivity** (`E§3.3`, lines `242–245`); intact molecules `> L/2` are unaffected. |
| **P0.3** `transition.md` contradicted `end-state.md` (`T§3a`, `T§0a`, `T§8`) | **Resolved** | `T§4c` switched to `(unit, slot)` + drawn/chemical keys; `E§10` records all 5 owner decisions; `T§8` lists all 13 behavior changes. |
| **P1.4** Bounded memory & `Float32` diffusion precision missing | **Resolved** | Wrapped `Float32` `[0, 1)` + `Int32` cell counts (`E§1.1`, `E§3.2`), budgeted `FrameStore` window + backpressure (`E§0 #5`, `E§1.5`), and `Phase 5` gated on `0b` RSS benchmark (`T§6`). |
| **P1.5** Positional `bond:3` user rule IDs shifted on Remove | **Resolved** | Stable monotonic session rule IDs (`u1`, `u2`, …) inside `TabSession` (`E§2.3`); positional IDs confined to serialized `scene.json` (`E§5.6`). |
| **P1.6** Causal hysteresis lookahead & late-frame far-atom crash | **Resolved** | Frontier uses debounce only (`E§4.3`, line `355`); late far atoms excluded per frame with a note (`E§3.8`, lines `315–316`). |
| **P2.7** Phase 6 C++ scanner/normalizer (`Track H`) vs. archived benchmarks | **Resolved** | Explicitly cut (`E§8`, lines `557–560`; `T§7`, line `139`); flat batch decoders retained in `T§2` (`1b`). |
| **P2.8** Multi-language twin churn (`T§2b`, `T§4d`) | **Resolved** | TS-first against `0d` JSON fixtures (`T§0`); Python scoped to `N = 1` static compile (`E§8`, `E§10 #2/#5`); no Python detection or trajectory compile. |
| **P2.9** `T§3b` throwaway plumbing & mega-branch risk | **Resolved** | `TabSession` moved ahead as **Phase 3** (`T§4`), `scene v6` merged with unified engine in **Phase 4** (`T§5`), and phases structured to ship individually to `main` (`T§0`, lines `22–23`). |

---

## Three Small Precision Tweaks Before Phase 4 Implementation

None of these require another redesign — tighten each with 1–2 sentences in `docs/plans/data-model-end-state.md`:

### 1. Unify Atom Copy Keys as `(atom, s)` Across Single Atoms, Molecule Members, and Pulls (`E§3.4` vs `E§3.5`)
- **Gap:** `data-model-end-state.md:261` keys a placed copy as `(unit, slot)`, while `lines 282–284` key a pulled copy as `(atom, slot)` and state: *"A placed and a pulled copy at the same place are one copy."*
- **Edge case:** When a molecule is placed at `(mol, 0)` and one of its member atoms `A` extends across a cell face into `+1` (frame-local lift `lift_A = +1`), a bond from an adjacent cell that pulls `A` to that exact same physical position asks for `(A, +1)` — which has a different tuple shape from `(mol, 0)` and would produce a duplicate sphere.
- **Fix:** State explicitly that **every rendered atom copy is keyed `(atom, s_atom)`** (where `s_atom = s_mol + lift_atom` for molecule members and `s_atom = s_host + S` for pulls), while `(unit, s_unit)` is only the placement-step record that generates those atom copies.

### 2. Spell Out Continuous-Path Interpolation Using `c(k+1) - c(k)` (`E§5.3`)
- **Gap:** `data-model-end-state.md:407` writes: *"between frames k and k + 1, fractions and cells interpolated separately, then multiplied (§3.6)."*
- **Edge case:** Frames in `E§1.1` store **wrapped** `Float32` fractions `f(k) ∈ [0, 1)` plus `Int32` cell counts `c(k)`. Interpolating `lerp(f(k), f(k+1), alpha)` directly on raw wrapped fractions would shoot an atom backward by `~1` cell whenever it crosses a periodic boundary between `k` and `k + 1`.
- **Fix:** Specify that fractional interpolation uses the continuous path delta:
  `f(k) + alpha * (f(k+1) - f(k) + (c(k+1) - c(k))) + s(k)`
  (and similarly for pulled copies relative to their host's continuous path).

### 3. Clarify `Keep centered` Reference Behavior on Dissociation (`E§3.3` + `E§3.4`)
- **Gap:** `data-model-end-state.md:271-275` defines `Keep centered`'s reference group from frame 1 (the largest molecule), while `E§3.3` (`lines 242–245`) switches a dissociating molecule to per-fragment placement.
- **Edge case:** If the reference molecule itself dissociates mid-run (e.g., a ligand unbinds from a protein), it is unspecified whether `Keep centered` keeps centering on the frame-1 atom set or switches to the largest connected fragment.
- **Fix:** Add one clause specifying the chosen policy (recommended: keep centering on the largest connected fragment, or keep the frame-1 reference atoms if only small ligands leave, with a smooth step or documented jump).

---

## Next Step

Tighten the three clauses above in `docs/plans/data-model-end-state.md`, then start **Phase 0 (`0b`–`0d`)**: freeze the whole-run trajectory goldens, capture the 1.1 GB desktop RSS/stage baseline, decide the `r2-parity-pilot` runner, and commit the language-neutral `0d` geometry acceptance fixtures.


---

# Codex audit of revision 2 (2026-12-01)

`codex exec --sandbox read-only` at b2a619d2 (before Gemini's three clarifications, 2b76f9e6). Kept verbatim.

Audited `release-2` at `b2a619d2`. The worktree stayed clean. This was a read-only audit. I did not run tests.

**E** = `data-model-end-state.md`, **T** = `data-model-transition.md`, **F** = `data-model-findings.md`. **R2** below refers to the consolidated second review.

### High

### New and remaining problems

- **E §§3.4, 5.1–5.3 — Slot enumeration and slot lifetime disagree.** In `[0,1]`, an anchor going from `.99` to `.01` has slot `0` at both samples under `f+s`. The old copy does not leave one slot and enter another as §3.4 says. In `[0,2]`, an atom at exactly zero has **three** copies, and a nonintegral-width window can have a face hit with no opposite-face partner. Define integer bounds per axis from the inclusive or half-open inequalities, including snap and epsilon order. Record the physical lift on each slot’s placement segments so a slot can persist through a lift change. Test negative, shifted, narrow, integral and nonintegral windows, including face, edge and corner cases. `README.md:396`, `README.md:416`, `web/src/compile/lattice.ts:149`.
- **E §§3.4–3.5, 5.1–5.3 — Molecule points cannot share the stated key with pulled points.** `(molecule, slot)` names a placement containing several points. `(atom, slot)` cannot identify a member’s physical image until the member and anchor lifts are resolved. For wrapped member fraction `wᵢ`, center-wrap integer `q`, frame-local lift `lᵢ` and window slot `s`, the member image is `wᵢ + lᵢ − q + s` in the common centered basis. Resolve pulls in that same basis with `L_B = L_A + S_AB`, where `S_AB` is specifically a shift **between wrapped endpoints**. Intern one physical point per `(atom, L)` per frame, map placement slots to it, and coalesce placed and pulled requests before closing. Carry the resulting lift in a sampling segment so a deduplicated point can change hosts. `web/src/compile/bonds.ts:124`, `web/src/compile/molecules.ts:121`.
- **E §§3.3, 4.2 — Frame-1 membership and the per-frame graph have no common rule.** A new bond between two frame-1 molecules merges the graph walked for lifts but does not merge membership. A new winding edge can turn a finite group into an infinite one after the placement context is frozen. A residue fallback group has no rule-bond edges and could immediately count as dissociated. Define which edges participate in each frame-1 group, whether later intergroup bonds affect placement, how fallback residues remain connected, and when winding is re-evaluated. Use all qualifying shifts, including self-edges and parallel edges, for the winding test. `web/src/compile/molecules.ts:25`, `web/src/compile/clusters.ts:132`.
- **E §§3.3–3.4, 4.2 — Fragment inheritance and centering need temporal state.** A split in a two-period window can inherit multiple parent replicas, each with different lifts. Rejoining fragments can already occupy incompatible images. A frame-local graph walk also leaves each component’s root lift arbitrary, so averaging the original group after a split can jump by whole cells. Specify fragment IDs, inheritance per parent replica, deterministic rejoin placement, and how the fixed centering group follows continuous lifts through splits or winding changes. Keep only raw graph and candidate facts in parallel work. Compute history-dependent lifts, centering and slot activation in ordered work. Conflicts with E §4.2’s stateless per-frame translation and membership.
- **E §§3.4, 3.6, 4.2 — The band, debounce and no-gap promises cannot all hold.** A slot may jump across an entire period when the anchor wraps. Holding the slot ID without its lift can hold the wrong image. Filling a short gap can revive an image arbitrarily far outside the band, and dropping a one-frame incoming copy can remove the only in-window copy. Fractional sampling can also take the outgoing image farther than the stated bound. Define the band in fractional units, the enter/exit tests on a continuous image, and the precedence of hard spatial bounds over temporal smoothing. Specify whether the bound applies at sampled frames or throughout interpolation, and scope the coverage guarantee to base periodic membership before other cuts. `web/src/motion-compile/connectivity.ts:234`, `docs/ui.md:475`.
- **E §§3.6, 5.2–5.3 — The displayed bond can lose its displayed endpoint between frames.** Two atoms may both exist at `k` while their recipes at `k+1` refer to different lifts or neither copy exists there. Sampling the bond in a common lift alone does not put the spheres there. Define interval recipes based on the left frame’s physical images and each atom’s path increment, including which temporary endpoint points are shared by spheres, bonds, shells and computed points. Define the handoff at `k+1` and the interpolation of the centering transform. Conflicts with E §5.3’s frame-only recipes.
- **E §§1.1, 1.2, 3.1–3.2 and T §2 — “Exact” paths and coordinate switches are underspecified.** Float32 can round a wrapped fraction up to `1`, and Int32 cannot represent arbitrary drift. The precedence rule leaves `xu` versus `xsu`, and `x` versus `xs` when both have flags, undecided. Attaching a wrapped span only from the previous exact anchor can leave a large discontinuity at the next exact anchor. Specify total triplet precedence, how leading/interior/trailing wrapped spans attach, and how incompatible anchor joins are reported while preserving both anchors. State precision and count range explicitly. Define the diagnostic using observable raw data or exact-anchor disagreement, since minimum-image reconstruction can erase the jump it purports to detect. `docs/plans/reader-contract.md:27`, `docs/plans/reader-contract.md:179`.
- **E §§1.1, 3.1, 3.6–3.8, 5.3 — Changing cells and open axes lack one output transform.** E retains origins, describes the cell outline “from the origin,” and gives interpolation as fractions times lattice. It never says whether to add the interpolated source origin, and “as read” on open axes must still specify Cartesian-to-fractional conversion. A stationary Cartesian atom can move under fractional interpolation in a changing cell. Valid endpoint cells can even yield a singular interpolated cell. Specify one transform for points, limits, centering, outlines and card coordinates, including the changing-cell convention and when interpolation steps instead. Define which atoms determine the uncut outline and whether that outline moves with centering. Specify R16 precedence when a late real cell is ignored in a made-up-box run. `docs/plans/reader-contract.md:18`, `docs/plans/reader-contract.md:358`, `web/src/binary/steps.ts:109`.
- **E §§4.3, 5.4, 7.1 and T §6 — The settled frontier is incorrect.** With `m=4`, a run on frames 10–12 can be dropped or retained depending on whether it resumes at 16. At frame 14, `newest − m` already declares frame 10 settled. Splits, slot activation and derived primitives can add dependencies after bond debounce. Establish a frontier for each stage from its unresolved tail and compose those frontiers. Flush at the last successfully accepted frame on EOF or read failure. Pin the existing first/last-run exceptions explicitly. `web/src/motion-compile/connectivity.ts:234`.
- **E §§1.3, 4.3, 5.4, 7.1 — Independent generation counters do not define publication.** A topology edit can replay a prefix while newer batches arrive, a paint task can complete for a superseded rule book, and a normalization edit can invalidate both without changing the selected tab. Define a publication key containing tab, source/read generation, topology inputs, compatible style inputs and compiled frame range. Give a recompile an ordered catch-up cursor. Specify adoption on tab switches and transitions for further tuning edits and retune failures. To retain every valid frame before a read error, carry a prefix plus indexed failure out of scan and decode as well as normalization. The current scanner drains refs after `run`, and the reader throws on a refused batch. `web/src/scan/driver.ts:85`, `web/src/trajectory/read-job.ts:194`.
- **E §§4.3, 5.3–5.4, 6.1, 7.1 and T §6 — A single head bound cannot express resident ranges or replacement coverage.** A window at frames 80–120 has a lower bound. A fractional sample at 120 needs frame 121. An old revision can keep advancing ahead of a replacement, and a shorter replacement may never cover its head. Separate the requested seek from the committed frame, expose sampleable intervals, and define when playback holds, resumes, loops, or clamps after a shorter replacement. Pin or freeze the replacement target. Derive picks and exports from the committed view and motion snapshot. Let preparation finish under continuous playback, with supersession on seek or incompatible revision, so checking every head movement cannot starve commits. Conflicts with E §§5.3 and 7.1. `web/src/playback/model.ts:88`, `docs/plans/motion.md:468`.
- **E §§1.5, 4.2–4.3, 5.3 and T §6 — Window eviction breaks replay and does not bound resident memory.** Byte refs recover raw coordinates. R17 counts, fragment and edge state, and hull state depend on earlier frames. Keeping state for every pair a rule can draw still grows with visited pairs, and a pair or slot can produce arbitrarily many runs. Specify deterministic checkpoints or normalized spill storage, replay for seeks and edits, and eviction of candidate and scene/run chunks. Account for queued decoded bytes, worker/Wasm buffers, refs, old and new revisions, and buffers pinned by the presenter or export. Give credits in bytes with an oversize-batch policy and define gzip replay under the same budget. `docs/plans/motion.md:411`, `docs/plans/motion.md:454`, `web/src/trajectory/read-job.ts:160`.
- **T §§0, 4–6 — The numbered steps still require consumers before their inputs exist.** 3b promises paint-only updates while the current assembler embeds style in primitives and a recompile rebuilds bake rules. 4c requires the page to read v6 while the old whole-run assembler is still live until 4d and the page’s key consumers arrive in 4e. 4f promises a pure sink before 5a/5b provide publication and sampling. Land session ownership first with current behavior. Build and test the new producers and sampling inputs before activation. Make the behavior-neutral v6 switch include both writers, all page and Blender consumers, standalone version wiring and goldens. Enable new behavior and progressive presentation after their dependencies land. `CLAUDE.md:61`, `web/src/ui/trajectory-load.ts:115`, `web/src/ui/trajectory-motion.ts:53`.

### Earlier high findings

| Finding | Status and remaining fix |
|---|---|
| **#1** | **Partly resolved.** E §§3.4, 5.1–5.2 add slots and self-image sign canonicalization. Define member point keys and slot-to-lift segments before using them as primitive keys. |
| **#2** | **Partly resolved.** E §§3.5–3.6 give a lift equation, dedup and closing. Fix the wrapped-shift basis, interval endpoints, and the conflict with the frame-1-only pull inventory in `docs/ui.md:479`. |
| **#3** | **Partly resolved.** E §3.2 and T §2 preserve exact anchors and assign R2/R3 to Phase 1. Specify same-class precedence, leading spans and incompatible joins. |
| **#4** | **Partly resolved.** E §3.3 separates R17 from placement, covers winding edges and allows residue fallback in mixed systems. Specify the graph that lifts each frame-1 group and how that graph changes over time. |
| **#5** | **Partly resolved.** E §3.3 replaces extent with connectivity. Define fragment identity, replica inheritance, rejoin and the centering reference through splits. |
| **#6** | **Partly resolved.** E §§1.1, 3.1, 3.8 settle cell kind, raw/resolved PBC, synthetic axes and uncut membership. Specify the output origin and changing-cell sampling transform. |
| **#7** | **Partly resolved.** E §§3.4, 3.6 allow narrow-window gaps and choose sampled-frame transitions. Fix edge-band units and enforce a consistent precedence among membership, smoothing and interval sampling. |
| **#8** | **Partly resolved.** E §3.4 gives frame-1 context, tie-break, target and fallback. Define the reference lifts through splits and for the all-atoms fallback. |
| **#9** | **Partly resolved.** E §§5.3–5.6 and §6 give buffers, recipes, serialized positions and separate render inputs. Finish the window request boundary and supply all card, export and sampling data in the published result. |
| **#10** | **Partly resolved.** E §§3.7, 4.2 cover most stages, ghosts and hull modes. Restore the actual cluster and shell ordering, arrow eligibility and topology-mode defaults, or ledger the changes. |
| **#11** | **Partly resolved.** E §§2.3, 4.2, 9 fix the first challenger, fill-before-drop ordering and shared-context test. Specify endpoint exceptions, numeric evaluation before rounding, and how the history-free test disables fragment inheritance and locked hull history. |
| **#12** | **Partly resolved.** E §§4.3, 6.1, 7.1 choose old-revision hold and EOF handling. Replace the frontier formula and specify interpolation bounds and unreachable replacement heads. |
| **#13** | **Partly resolved.** E §§1.2–1.3, 4.3, 7.1 add generations, prefix retention and compile failure. Define composite adoption, scan/decode prefix delivery and the missing transition outcomes. |
| **#14** | **Partly resolved.** E §§1.4, 4.4, 8, 10 preserve the Python CLI and narrow scope. T §2 still needs a parser/API prerequisite and a supported-backend parity matrix. |
| **#15** | **Partly resolved.** T §§0, 5 state an atomic v6 switch with one version source. Move 4d/4e’s affected consumers into the activation dependency or cutover. |
| **#16** | **Partly resolved.** T §§2, 4, 6, 9 move full indices together, put session before progressive work and assign 8b. Fix 3b and 4f’s dependencies and state how full-index masks preserve old-engine output before later geometry changes. |
| **R2 P0-1** | **Partly resolved.** E §§3.4–3.5, 5.1–5.2 add replica-aware drawn keys. Correct face multiplicity, member keys and physical-image dedup. |
| **R2 P0-2** | **Partly resolved.** E §3.3 removes the half-cell extent trigger in favor of lost connectivity. Specify which connections split and how fragments inherit and rejoin. |
| **R2 P0-3** | **Partly resolved.** T §§1, 5, 8 sync the top-level choices and slot terminology. Complete the behavior ledger and reconcile the v6 activation order. |

### Medium

### New and remaining problems

- **E §§5.2, 7 — Chemical identity still changes on ordinary wraps.** A bonded pair at `.95/.05` uses wrapped shift `+1`. If the second atom crosses behind the first to `.99`, the same bond uses shift `0`. Canonicalize chemical shifts in a continuous path basis, while keeping wrapped shifts in placement. Normalize cluster shifts by a common translation and use canonical cycle order for rings that share a member set. Key arrows by start copy plus request identity when multiple displacement shells share a corner. Define epoch occurrence and deterministic selection fallback among visible replicas. `web/src/compile/clusters.ts:205`, `web/src/compile/pipeline.ts:430`.
- **E §§1.1, 2.3, 7 and T §2 — Identity has scope beyond a frame or an open tab.** T adds PDB serials while E sorts all source IDs, but binary positions are in topology-file order. Apply the same permutation to positions and metadata, or preserve topology order and treat serials as annotations for that adapter. Specify missing/late ID policy and 64-bit encoding through the adapter and JSON/card. For ID-less inputs, require a format row-order contract or reject unsupported input up front. Swapping identical rows cannot be detected by R16. Session `u1` IDs also cannot reopen an address or safely survive a changed source. Define durable address resolution and promotion/undo remapping. `web/src/binary/first.ts:15`, `web/src/binary/steps.ts:109`, `docs/plans/reader-contract.md:169`.
- **E §§2.1–2.3, 5.5 and T §§3, 8 — Promotion disables the remaining detections.** Promotion makes the list present, and list presence disables detection under the default policy. Give explicit detection enablement precedence over list presence, define the replacement domain, and preserve identity through promotion and undo. Include a shell/window discriminator or require canonical detection to emit one row per key. Define clear/reset behavior. Export an effective snapshot with chosen types and any derived visibility or styles needed for parity, or limit the parity promise to rule rows. T §3’s “no derived value” exit contradicts its own export rule. `web/src/ui/structure-model.ts:89`, `web/src/ui/export.ts:193`.
- **E §§3.5, 3.7–3.8, 4.2, 9 and T §§5, 8 — The static baseline omits real stages and changed defaults.** Static compile resolves polyhedron specs before adding clusters, places clusters by centroid and suppresses a cluster identical to a shell, then adds bonds, shell points and arrows before closing. Strict selection blocks bond-end completion while exact shell/highlight handling has its own rules. Arrows can have per-shell inward tests and hidden-atom eligibility. The current topology default is `topology_locked`, and the trajectory modes share the same hull behavior. Specify the complete stage order and add dynamic pulls, mixed residue fallback, outline changes and adaptive hull behavior to T §8 where they change output. Separate old-output preservation from new one-frame twin parity. `web/src/compile/pipeline.ts:171`, `web/src/compile/pipeline.ts:325`, `web/src/compile/pipeline.ts:430`, `web/src/compile/config.ts:215`.
- **E §§3.8, 4.2–4.3, 5.5 — The search and edit contracts still lack invalidation rules.** Batch-relative rebasing can change whether the same open-axis atom is far, so replay or a different cut can change results. Specify a deterministic search basis, zero-cutoff behavior and which stages the mask excludes, including whether an excluded atom still draws or centers. Scope “no new search” to resident candidates with matching coordinates, axes, pair domain and cutoff envelope. Distinguish structural rule fields such as `visible`, `complete`, `image_centers` and topology mode from appearance. Define how style-only changes refresh mesh grouping, bounds, picking and exports. `src/gemmy/compile/far_atoms.py:224`, `web/src/ui/trajectory-bake.ts:168`.
- **E §§0, 5.1–5.6, 6–7 — The middle contract underdefines its readers.** The card needs resolved atom metadata, source IDs, frame facts and geometry measurements. The panel needs rule provenance and authoring actions, including rules with no drawn primitive. The SVG needs alive state and positions from the same commit. Define the read-only scene facts consumed by each sink and give the authoring panel a session command interface. Have the session obtain missing window data before publishing a sampleable snapshot. Keep window replay and compile caches upstream of it. `web/src/ui/trajectory-motion.ts:38`, `web/src/ui/export.ts:128`, `web/src/ui/presenter.ts:119`.
- **E §§1.2–1.4, 8–10 and T §§2, 5 — The reader handoff and Python twin need explicit boundaries.** The scanner cannot classify single versus trajectory on its first push. The head uses lookahead and has a capped single-frame downgrade. A Python CLI selecting the last complete frame and a page starting with frame 1 need an explicit same-frame comparison, including a last frame with no cell. Require the flat convention/flag/exact-ID adapter API or text-side extraction before declaring Phase 1 parity. Scope fixture expectations by backend, including R26 and binary omissions, and distinguish browser batch requirements from Python’s selected-frame decode. `web/src/ui/trajectory-head.ts:111`, `web/src/ui/trajectory-head.ts:163`, `pyproject.toml:60`, `tests/test_reader_contract.py:133`.

### Earlier medium findings

| Finding | Status and remaining fix |
|---|---|
| **#17** | **Partly resolved.** E §2.2 adds defaults, a reset baseline, search reach and an export decision. Specify detect-plus-user rules after promotion, replacement, clearing and effective visibility on export. |
| **#18** | **Partly resolved.** E §§2.3, 5.2 add stable user IDs and separate hull epochs. Define detected-shell collisions, promotion identity, epoch occurrence and addressable IDs. |
| **#19** | **Partly resolved.** E §1.1 and §10 settle decoded rows, unique exact IDs and canonical refs. Define missing/late IDs, adapter encoding and topology-order preservation. |
| **#20** | **Partly resolved.** E §3.8 recomputes the mask by cutoff and keeps late frames playable. Define chunk-invariant rebasing, zero cutoff and exclusion scope. |
| **#21** | **Partly resolved.** E §§4.2–4.3, 5.5 name the tuning envelope and style regrouping. Specify cache coverage after evictions and field-level invalidation. |
| **#22** | **Partly resolved.** E §§1.2, 1.5 add the handoff, binary ranges and bounded queues. Fix classification timing and specify capped fallback and ownership of the paused gzip stream across input prompts. |
| **#23** | **Partly resolved.** E §§5.4, 6.1 commit time, style and selection and move attach outside the tick. Define a non-starving prep policy and commit view, picking IDs and buffer ownership together. |
| **#24** | **Partly resolved.** E §§1.5, 9 and T §§1, 6 restore windowing and staged benchmarks. E §8 and F §5 still conflate or underlabel measurements. Cite the comparable runs by stage and configuration. |
| **#25** | **Partly resolved.** T §§1, 5, 8–9 record the owner choices and assign hidden-center and live-reload work. Add the omitted behavior changes and align their activation with fixtures and goldens. |
| **#26** | **Partly resolved.** F §§1a, 3 now describe bake inputs, shared code and edit paths. Qualify the differential comparison and remove the blanket `h=0` equality claim. |
| **#27** | **Partly resolved.** F §2.1 corrects PDB serials and the late-ID observation. F §2.2 still describes full, resolved identity checks. State the actual retained batch checks and distinguish measured dump ordering from unknown backend order. |
| **#28** | **Partly resolved.** F §§2.1, 5 correct the pre-drop, Python no-cell box and ASE guessing. Add Python’s last-complete-frame behavior explicitly. |
| **#29** | **Partly resolved.** E §§6–7 define renderer inputs and link intent. F §§3–4, 8–9 still omit current PNG/SVG/config inputs and the render plan. T §4 needs a stable gallery example address. |
| **#30** | **Partly resolved.** E §§1.3, 1.5, 7.1 and T §§4, 6 add input/resume and budgets. Specify source/sidecar/input precedence and enforce the base and generated-copy budgets at the phases that change allocation. |
| **R2 P1-4** | **Partly resolved.** E §§1.1, 1.5 restore split coordinate storage, a frame window and backpressure. Define byte accounting, replay state, and eviction for runs and candidates. |
| **R2 P1-5** | **Resolved.** E §§2.3, 7 and T §3 use stable session IDs and limit positional IDs to serialization. Promotion and address lifetime remain separate gaps above. |
| **R2 P1-6** | **Resolved.** E §§3.8, 4.2 make hysteresis causal and exclude late far atoms with a note. The debounce frontier remains incorrect. |
| **R2 P2-7** | **Resolved.** E §8 and T §§2, 7 retain batch-adapter work and drop the C++ scanner/normalizer move. |
| **R2 P2-8** | **Resolved.** E §10 and T §§0, 5, 7 defer Python detection and trajectory compile and put TS behavior fixtures before the one-frame port. |
| **R2 P2-9** | **Partly resolved.** T §§0, 4–5 move session work earlier and plan phase-sized landings. The v6 cutover as numbered still requires edits to the old assembly or an unlisted combined activation. |

### Findings document claims that still need correction

- **F §§2.1–2.2, 7 — R16 checks less than the inventory says.** The coordinator checks whole-file atom count, then raw PBC and retained IDs/identity. The identity may be mapped labels or raw types rather than both resolved labels and elements. Dump batch ID order was measured. Exact-head/backend array order and LAMMPS data order are separate questions. Update the table and narrow the suspicion. `web/src/trajectory/coordinator.ts:74`, `web/src/structure/batch-frames.ts:31`, `web/src/structure/fastatoms-batch.ts:83`, `docs/archive/motion-log.md:559`.
- **F §§1a, 6 — “Equal at `h=0`” and “a rule change rebakes rather than re-reads” overstate current behavior.** The unqualified equality misses numeric, window and ragged-edge exclusions. A rebake can itself reread the source. State the differential exclusions and use the precise edit paths already listed in F §3. `tests/test_ts_differential.py:1`, `web/src/ui/trajectory-bake.ts:174`.
- **F §§3–4, 8–9 — The output diagram sends the wrong scene to exports.** PNG rerenders the staged Three.js scene at export scale. SVG uses the shown geometry and can derive pre-bake break lengths from session config. Config export merges the actual type map and structure name. Blender loads the serialized scene named by its render plan. Give each path its actual inputs. `web/src/ui/export.ts:89`, `web/src/ui/export.ts:128`, `web/src/ui/export.ts:193`, `web/src/ui/trajectory-motion.ts:41`, `src/gemmy/render/runner.py:360`.
- **F §§3, 6–7 — The state inventory omits existing revisions and overstates hidden-card behavior.** The current session already has config, pair and whole-run version counters, and the loader has explicit attempt state. Scope the absence of a revision model to authoring and atomic publication. The card and readout are not a single committed sample: the former describes drawn positions and its refresh is gated, while the frame label can lag. Qualify the dead-selection claim by naming the affected path. `web/src/ui/trajectory-load.ts:115`, `web/src/ui/trajectory-bake.ts:114`, `web/src/ui/presenter.ts:109`, `web/src/playback/model.ts:139`.

### Low

### Earlier low findings

| Finding | Status and remaining fix |
|---|---|
| **#31** | **Partly resolved.** F §§2.4, 3 name both v5 constants and the injection source. Say that centering writes `frame.shift`, `Loaded.doc` can alias the same scene, and implicit Auto exists in the model and is omitted on export along with selected defaults. `web/src/motion-compile/frame-shifts.ts:9`, `web/src/ui/structure-load.ts:391`, `web/src/compile/config-export.ts:27`. |
| **#32** | **Partly resolved.** F §§3, 7 correct fold/draft owners and separate the live retry defect from progress. Record the origin-highlight symptom and require invisible highlight with retained selection at the 4d/4e acceptance boundary. `docs/plans/release-2.md:1365`. |
| **#33** | **Partly resolved.** E §§3.8, 6.1 add the marker and intentional readout lag. Update F’s stale baseline and say explicitly that the made-up marker defaults the **unit-cell** outline off, while display-box visibility is a separate preference. `docs/ui.md:470`. |

### Findings document cleanup

- **F introduction and §3 — Baseline and scene ownership wording are stale.** The introduction still names `0c578559`. The audited source trees are unchanged from that commit, but the file should identify the audited HEAD. “A second copy” should be “another reference” on load. `web/src/ui/structure-load.ts:391`.
- **F §§4–5 — Separate model values, user choices and benchmark stages.** `scheme.atoms` defaults to `"auto"` in populated config and default-valued fields are omitted on export. The open-card label picks are user choices. The 8.3 s profile is the old reader, and the parity-checked batched runs measured 82–88 MB/s. E §8’s later pool numbers measure read completion before the bake is shown. Label each result and remove the broad conclusion about language cost. `web/src/compile/config-export.ts:27`, `web/src/ui/structure-load.ts:359`, `docs/archive/motion-log.md:525`, `docs/archive/motion-log.md:559`, `docs/archive/motion-log.md:750`.
---

# Gemini review of the interfaces (2026-12-01)

Gemini, at f2a6e387, against `data-model-interfaces.md`, the end state revision 3 and `architecture.md`. Kept verbatim.

## `release-2` Data-Model Interfaces Review (`data-model-interfaces.md`)

- **Reviewed Branch / Commit:** `release-2` @ `f2a6e387` (`74eced0f..f2a6e387`)
- **Worktree Inspected:** `/Users/chazeon/Projects/blender_ssp/.claude/worktrees/release-2-dadccd`
- **Documents Reviewed:**
  - `docs/plans/data-model-interfaces.md` (643 lines)
  - `docs/plans/data-model-end-state.md` (629 lines, Revision 3)
  - `docs/architecture.md` (72 lines)
- **Review Date:** 2026-12-01

---

### Executive Verdict

`docs/plans/data-model-interfaces.md` (`f2a6e387`) is **very clean, readable, and well-scoped**. The conventional naming (`AtomImage`, `InstanceKey`, `EntityKey`, `RuleBook`, `RunMachine`, `TabSession` reducer + effects, `Credits`, `FrameSource`) makes the architecture crisp and directly implementable.

Because the contract is now concrete TypeScript, it exposes **10 objective type, layer-boundary, and contract bugs** (4 P0, 4 P1, 2 P2) that will fail `tsc`, `tests/test_ts_boundaries.py`, or Phase 1–4 execution unless fixed first.

---

### P0 — Layer-Boundary Violations, Circular Bootstrap & Contract Bugs

### 1. Five Upward Layer Imports Violate `docs/architecture.md`
`docs/architecture.md` enforces a strict zero-exception DAG (`tests/test_ts_boundaries.py`) where lower layers cannot import higher layers (even type-only imports):

| Module (Layer) | Violating Import (Higher Layer) | Location in `data-model-interfaces.md` |
|---|---|---|
| `input-model/trajectory.ts` (Layer 0) | `FrameSource` from `trajectory/` (Layer 4) | `L18`, `L90`, `L616–L621` |
| `scene-model/` (Layer 0) | `RuleId` from `rules/` (Layer 3) | `L17`, `L426–L435` |
| `scene-model/` (Layer 0) | `StyleTable` from `rules/` (Layer 3) | `L17`, `L510` |
| `scene-model/` (Layer 0) | `Interval` from `engine/run/` (Layer 4) | `L17`, `L340`, `L464`, `L470` |
| `structure/normalize.ts` (Layer 2) | `ResolvedConfig` from `rules/config.ts` (Layer 3) | `L20`, `L168`, `L192` |
| `session/` (Layer 5) | `Source` from `scene/source.ts` (Layer 6) & `PresenterState` from `ui/presenter.ts` (Layer 8) | `L25`, `L555–L558`, `L579`, `L588` |

- **Fix:** Place pure interface/data types (`Interval`, `RuleId`, `StyleTable`, `FrameSource`, `Source`, `PresenterState`, `NormalizationChoices`) in Layer 0 (`input-model/` or `scene-model/`), keeping implementations in their respective higher layers.

### 2. Circular Bootstrap Between `normalizeHead` and `resolveConfig`
- `normalizeHead(head, config: ResolvedConfig)` (`L168`) requires `ResolvedConfig`.
- `resolveConfig(choices, input: TrajectoryRevision | AtomTableAndFrame1)` (`L226`) requires `AtomTable` and `Frame 1` produced by `normalizeHead`.
- Neither function can run first.
- **Fix:** Have `normalizeHead` take `(head, choices: NormalizationChoices, answers: UserInputs)` (`cells?.periodic`, `input?.convention`, `types`, `labelElements`), then run `resolveConfig` on the normalized `AtomTable` and `Frame 1`.

### 3. `DecodedFrames` Cannot Verify R16 on Frames `2..N`
- In `DecodedFrames` (`L144–L148`), `names`, `types`, `residues`, `residueOf`, and `masses` are all annotated `// frame 1 only`.
- If `types` and `names` are `null` for frames `2..N`, `normalizeBatch` (`L169–L171`) cannot enforce R16 (same atom elements, labels, and LAMMPS types per frame) on multi-frame LAMMPS dumps or extended XYZ files.
- **Fix:** Carry per-frame `types` / `names` (or compact per-frame identity codes) whenever the format stores atom identity per frame; keep only `residues` and `masses` frame-1-only.

### 4. Sign / Double-Count Bug in `E§3.6`'s `S_AB` Formula
- `docs/plans/data-model-end-state.md:297-298` defines:
  `S_AB = (B's unwrapped position minus A's, rounded to whole cells, plus the pair's whole-cell shift)` so `(A, n)` pulls `(B, n + S_AB)`.
- Counterexample: let `p_A = 0.95` (`c_A = 0`) and `p_B = 0.05` (`c_B = 0`), with wrapped pair shift `S_wrapped = +1` (B is across the right boundary at `1.05`). The formula gives `round(0.05 - 0.95) + 1 = -1 + 1 = 0`, placing `B` at `0.05` instead of `1.05` (`0.90` away!).
- **Fix:** On the unwrapped basis, `S_AB = S_wrapped + c_A - c_B` (or `round(p_A - p_B)` for minimum-image), ensuring `(p_B + S_AB) - p_A = (f_B + S_wrapped) - f_A`.

---

### P1 — Incomplete Interfaces & Machine Signature Mismatches

### 5. `RunMachine` Pipelines & `Compile` Wiring Gaps (`L350–L387`)
- **`O(F²)` cumulative `DrawnPair[]` inputs:** `DrawingMachine` (`L352`) emits cumulative `DrawnPair[]` runs, yet `FragmentMachine` (`L356`), `PullMachine` (`L366`), and `EpochMachine` (`L367`) accept `readonly DrawnPair[]` as per-frame `In`. Passing cumulative intervals on every frame step turns `O(F)` into `O(F²)`; pass a **per-frame active/delta slice** instead.
- **`ImageMachine` missing fragment members (`L363`):** Takes `units: readonly GroupId[]`, which only carries `{ kind: "fragment", molecule, lowest }` without each fragment's `members` list needed to compute its lifted center.
- **`Compile.addFrames` races with window eviction (`L381`):** Takes `readonly FrameNeighbors[]` without the `Frame`s themselves; reading frames back via `trajectory.frames.get(k)` (`L623`) races with `FrameSource` window eviction. Pass `readonly { frame: Frame; neighbors: FrameNeighbors }[]` so batches remain pinned until processed.
- **`retune` missing `RevisionKey` (`L387`):** `retune(compile, tuning)` needs the new `key: RevisionKey` so `adopt()` (`L613`) accepts the retuned revision.

### 6. Missing Style, Highlight & Type Definitions
- `StyleTable` (`L401–L408`) has no `arrow(...)` method for `ArrowPrimitive` (`L451`), and neither `PrimitiveBase` (`L444`) nor `StyleTable` carries ghost/highlight styling (`E§3.7`, `end-state.md:320`).
- `DecodeSetup` (`L153`) is referenced in `Decoder.decode` but never defined.
- `TabSession` (`L577–L589`) omits playback settings (`speed`, `endMode`) and `readGeneration` (referenced by `Effect` at `L607`, `L612`).

### 7. Open-Axis Coordinate Units Ambiguity (`L62` vs. `L100`)
- `FramePositions.wrapped` (`L62`) states `"fraction in [0, 1) on periodic axes; as read on open axes"`, while `unwrappedPosition` (`L100`) returns `"3, fractions"`.
- Clarify that open axes are stored in **fractions of `cell.lattice` measured from `cell.origin`** (just not wrapped into `[0, 1)`, with `imageFlags = 0`), not raw Cartesian Å — otherwise `samplePoints` (`L475`) multiplying by `cell` breaks on open/slab cells.

### 8. `SamplingBuffers.centering` Indexing vs. Windowed Frames (`L463–L467`)
- `frames` is windowed (`readonly Interval[]`), while `centering: Float64Array | null` is typed as a flat `3 per frame` array. Clarify whether `centering` is full-run (`0..N-1`, ~24 B/frame) or queried via `centering(k: FrameIndex)` like `frame(k)`.

---

### P2 — Typos & Node Test-Bridge Gotcha

### 9. Two Leftover Rename Glitches
- `SceneMetadata.frameNeighbors(k)` (`L485`): stray `facts -> neighbors` rename from `76cee4f7`; it returns `{ number, timestep, cell }` and should be `frameInfo(k)` or `frameMeta(k)`.
- `model/trajectory.ts` (`L635`): should be `input-model/trajectory.ts` to match `§0` (`L18`) and `§1.1` (`L34`).

### 10. `BigInt64Array` in JSON Node Test Bridges (`L44`, `L143`, `L484`)
- `BigInt64Array` works cleanly over `postMessage` / worker transfers, but `JSON.stringify` throws on `BigInt` values in `tests/ts_bundle.py`. Document that node test-entry bridges serialize/deserialize `sourceId` at the JSON boundary.

---

### Bottom Line

Fixing **#1–#4** (Layer 0/2/5 upward imports, `normalizeHead ↔ resolveConfig` cycle, R16 per-frame identity in `DecodedFrames`, and the `S_AB` sign in `E§3.6`) alongside the `RunMachine` / style / setup signatures (**#5–#9**) makes `data-model-interfaces.md` ready to copy straight into Phase 1–5 contract commits.

---

# Codex audit 3: the interfaces, revision 2 (2026-12-01)

`codex exec --sandbox read-only` at 595d7ed8 (interfaces revision 2, after Gemini's interfaces review). Kept verbatim.

### High

1. **Published motion can change after publication.** Interfaces §1.8 puts the trajectory’s live `FrameSource` inside `SamplingBuffers`. Eviction can make `get(k)` return `null` while the same revision still advertises `k` as sampleable. Its methods also prevent structured cloning, and transferring a buffer can detach it from an older revision still used for a pick or export. End state §§5.3–5.4 require immutable, self-contained samples. Keep frame lookup, replay, and pinning behind the session. Publish immutable coordinate, cell, and translation slices with explicit ranges and leases held through preparation, display, and export. Define when an integer frame can be sampled without its successor. Put the lease and transfer rules in transition §6a Phase 5. [Interfaces:155](docs/plans/data-model-interfaces.md#L155) · [Interfaces:325](docs/plans/data-model-interfaces.md#L325) · [End state:413](docs/plans/data-model-end-state.md#L413)

2. **Whole-molecule placement loses the offsets that make a molecule whole.** In end state §§3.4–3.5 and interfaces §§1.7, 1.8, 2.3, a bonded molecule with unwrapped fractions `.95` and `.05` and bond shift `+1` needs member coordinates `.95` and `1.05` before applying any common group translation. Giving both members the same `n` leaves them split, and averaging the stored positions puts the center at `.50`. `Molecule.offsets` exists, but neither the placement formula nor the fragment handoff applies it. Derive integer member offsets from the frame-1 shift graph. Use those offsets for centering and placement, and publish each member with total image shift `groupShift + memberOffset`. Preserve the offsets across splits and specify deterministic rejoin behavior in Phase 4. Include self-image and parallel edges in the winding test and define how later winding edges affect a group whose classification was fixed on frame 1. [End state:251](docs/plans/data-model-end-state.md#L251) · [Interfaces:584](docs/plans/data-model-interfaces.md#L584) · [Interfaces:628](docs/plans/data-model-interfaces.md#L628) · [molecules.ts:121](web/src/compile/molecules.ts#L121)

3. **The ordered machines cannot propagate revisions to earlier frames.** Interfaces §2.3 now passes one frame’s output downstream, but a later frame can fill a bond gap, undo a fragment split, or change an image run already consumed by pulls and hull assembly. `emit` exposes only closed runs, so it also cannot publish the settled prefix of a bond that stays present for the whole trajectory. End state §§4.2–4.3 and transition 5a disagree on whether epoch decisions can hold the watermark. Define whether downstream stages consume settled frames with delay or receive indexed corrections and replay. Publish settled prefixes of open runs. In Phase 4, specify per-stage input and output frontiers, dependency composition, and flush order. In Phase 5, test that an unresolved short run followed by a fillable gap cannot advance the watermark past the start of that run. [Interfaces:615](docs/plans/data-model-interfaces.md#L615) · [End state:363](docs/plans/data-model-end-state.md#L363) · [Transition:136](docs/plans/data-model-transition.md#L136) · [connectivity.ts:234](web/src/motion-compile/connectivity.ts#L234)

4. **Candidate search and assembly lack the inputs needed to draw the contracted primitives.** `frameNeighbors` receives neither atom names nor an atom table. `RunMachine.start` receives only `PlacementContext`, which lacks the rule book and tuning. `DrawnFrame` carries bonds only, yet the engine needs independent polyhedron links, hidden-rule participation in placement, and the full ligand shell around each eligible center. `PullMachine` has no selection or shell inputs, and `EpochMachine` has no placed or pulled images. There is also no assembly handoff for closing bonds, clusters, arrows, or ghosts. Phase 4 should define the immutable search inputs and ordered outputs explicitly, including the rule semantics for frame-1 connectivity, per-rule ligand links, resolved selection, and displacement data. Preserve placed versus pulled provenance until hop limits and shell/highlight exceptions have been applied. [Interfaces:589](docs/plans/data-model-interfaces.md#L589) · [Interfaces:613](docs/plans/data-model-interfaces.md#L613) · [Interfaces:634](docs/plans/data-model-interfaces.md#L634) · [End state:295](docs/plans/data-model-end-state.md#L295) · [pipeline.ts:164](web/src/compile/pipeline.ts#L164)

5. **Revision keys cannot order updates or safely combine paint with topology.** Interfaces §§1.9, 1.11 and 2.5 omit the compiled range required by end state §4.3. Two publications for the same inputs can arrive out of order. Undo can return to the same hashes while an earlier job is still completing. Matching the whole key also lets a paint edit reject an in-flight topology result whose geometry is still valid. Separate job identity and publication sequence from input compatibility. Carry compiled coverage and its exclusive settled end, define the style-to-topology compatibility check, and specify adoption for a fixed replacement target, a shorter result, and an evicted target interval. Phase 3 needs stale-job and undo tests. Phase 5 needs out-of-order and coverage tests. [Interfaces:352](docs/plans/data-model-interfaces.md#L352) · [Interfaces:429](docs/plans/data-model-interfaces.md#L429) · [End state:370](docs/plans/data-model-end-state.md#L370) · [End state:429](docs/plans/data-model-end-state.md#L429)

6. **The read contract cannot preserve a valid prefix across scan or decode failures.** `Decoder.decode` returns a complete batch or rejects. Only normalization can return a prefix plus indexed failure. The scanner currently drains refs after `run`, so a throw can also discard refs accepted in the same push. In addition, `readHead` returns a bare `NeedsInput` and loses the paused cursor, buffered bytes, and live gzip iterator from its result. Add an indexed prefix-and-failure outcome at every stage and an owned, cancellable continuation for prompts. Specify accepted frame count separately from scanned or estimated count. Phase 1 should test a failing middle frame, a later worker result arriving first, and prompt/resume without rescanning. Revise end state §1.2’s “first push” language to allow lookahead or a sufficiently decisive push. [Interfaces:134](docs/plans/data-model-interfaces.md#L134) · [Interfaces:473](docs/plans/data-model-interfaces.md#L473) · [Interfaces:517](docs/plans/data-model-interfaces.md#L517) · [End state:106](docs/plans/data-model-end-state.md#L106) · [driver.ts:85](web/src/scan/driver.ts#L85)

7. **The decoder payload erases information normalization is supposed to decide.** Interfaces §2.1 has one head-fixed column list, two convention booleans, and batch-wide nullability for flags, IDs, and timesteps. It cannot distinguish an unspecified wrapping convention from explicit wrapped input, represent a flagged frame followed by a flagless one in the same batch, or supply competing triplets to the normalizer that owns precedence. A fixed atom count with no per-frame header or indexed error also leaves a count change unrepresentable. Use per-frame descriptors or enforce homogeneous batches and carry the chosen triplet, field presence, and indexed rejection explicitly. Preserve the source metadata needed for R8–R13, including separate labels and element evidence, type labels or Masses comments, and CIF partial occupancies. Add a Phase 1 fixture for a source-periodic axis opened by config with nonzero explicit image flags. Define the order of source-coordinate reconstruction and resolved-axis storage so the override cannot silently discard the exact position promised by §10. [Interfaces:123](docs/plans/data-model-interfaces.md#L123) · [Interfaces:493](docs/plans/data-model-interfaces.md#L493) · [End state:120](docs/plans/data-model-end-state.md#L120) · [End state:598](docs/plans/data-model-end-state.md#L598) · [Reader contract:102](docs/plans/reader-contract.md#L102)

8. **Replay and byte accounting have no usable provider contract.** `frameWindow(budget, credits)` receives no source, ref index, replay callback, or insert/evict operation. Compile checkpoints have no compatibility key. `retune` promises a synchronous replacement from retained candidates even when those candidates have been evicted or a job is still advancing. Meanwhile, complete refs, per-frame cells and centering, checkpoint state, and the entire primitive/run inventory grow with the run. Define a replay provider, checkpoint compatibility by stage and input key, and cancellable ordered catch-up for seek, recompile, and retune. Specify which indexes and chunks can be evicted or spilled, including frame 1’s retained context, and bound pinned work and oversize allocations. `Budget` also needs the promised sidecar and candidate limits. Transition §6a Phase 5 should test replay after eviction and overlapping display, export, and replacement leases. [Interfaces:325](docs/plans/data-model-interfaces.md#L325) · [Interfaces:456](docs/plans/data-model-interfaces.md#L456) · [Interfaces:647](docs/plans/data-model-interfaces.md#L647) · [End state:145](docs/plans/data-model-end-state.md#L145) · [Transition:169](docs/plans/data-model-transition.md#L169) · [read-job.ts:54](web/src/trajectory/read-job.ts#L54)

9. **The Python compile returns a type the twin table excludes.** Interfaces lines 670–671 return `SceneMotionRevision`, while §§0.1 and 3 explicitly exclude motion and revisions from Python. There is no Python writer signature that closes the gap. Factor a one-frame scene and style contract shared by both engines, have Python return it and write `SceneFile` from it, and let the browser add motion and revision state. Resolve a second ambiguity in Phase 1: the existing CLI decodes the last complete frame, but the page’s normalization depends on frame 1’s cell policy, identity, and preceding wrapped frames. Specify which context the CLI obtains and whether parity compares two standalone selected frames or a selected CLI frame with the trajectory-normalized page frame. Apply the same definition in end state §§1.4, 9 and transition §§2, 6a. [Interfaces:48](docs/plans/data-model-interfaces.md#L48) · [Interfaces:670](docs/plans/data-model-interfaces.md#L670) · [Interfaces:718](docs/plans/data-model-interfaces.md#L718) · [End state:139](docs/plans/data-model-end-state.md#L139) · [lammps_dump.py:84](src/gemmy/readers/lammps_dump.py#L84)

10. **The Phase 4 cutover still uses contracts assigned to Phase 5.** Transition 4c omits 4g from its prerequisites despite needing the Python writer. Step 4e reads a committed revision, which 4f assigns to Phase 5, and the final `SceneMotionRevision` already requires Phase 5 sampling buffers and a watermark. Moreover, 4c is labeled behavior-neutral while activating 4d’s changed folding, pulls, dissociation, and smoothing. Make 4g an explicit prerequisite. Define the Phase 4 sampling and presentation contract over complete resident runs, or move the dependent activation. Separate the schema cutover from activation of changed geometry, or name the behavior changes and their golden updates in the activation commit. [Transition:104](docs/plans/data-model-transition.md#L104) · [Transition:179](docs/plans/data-model-transition.md#L179) · [Interfaces:359](docs/plans/data-model-interfaces.md#L359)

### Medium

11. **The layer table and the central-model rule disagree about ownership.** Architecture §Layers has no `model`, `rules`, `engine`, or `session`. Under the proposed placements, importing current `TypeCensus`, `TypePreset`, or `TypeMap` into `model/` would still violate its import rule. Keeping `RuleBook` in `model/rules.ts` and `keyOf(RuleId)` in `model/scene.ts` also invites a cycle if rule lookup imports the latter. Amend the architecture table in the commits that introduce the areas. Put shared input payloads and rule-ID canonicalization in their defining model modules. Keep `CoordinateConvention` and `NormalizationChoices` with the read unless independently consumed downstream. Keep decoder, worker, replay, and effect state at the lowest consuming layer, and narrow §0.1’s blanket “crosses a layer” criterion accordingly. [Architecture:8](docs/architecture.md#L8) · [Interfaces:20](docs/plans/data-model-interfaces.md#L20) · [Interfaces:163](docs/plans/data-model-interfaces.md#L163) · [structure/types.ts:59](web/src/structure/types.ts#L59) · [type-presets.ts:8](web/src/ui/type-presets.ts#L8)

12. **Step 0e is a relocation only if it defers the model purity rules.** `web/src/config.ts` is runtime viewer configuration with injected constants, fonts, and a CSS formatter. `gemmy/settings.py` resolves presets and imports geometry and render looks. `gemmy/scene.py` includes validation and JSON I/O. Moving these modules verbatim therefore does not produce the types-first model in interfaces §0.1. Move the existing scene wire shapes under their v5 names, keep viewer constants and render behavior at their current owners, and split render-plan records from methods in the phase that changes that boundary if the records are to move. Update boundary globs, package and Blender tests, affected-test paths, and version injection with the relocation. Keep v6 declarations for 4c. [Transition:46](docs/plans/data-model-transition.md#L46) · [config.ts:7](web/src/config.ts#L7) · [settings.py:20](src/gemmy/settings.py#L20) · [scene.py:207](src/gemmy/scene.py#L207) · [test_import_boundaries.py:29](tests/test_import_boundaries.py#L29) · [areas.toml:19](tests/areas.toml#L19)

13. **The Pydantic split fails if Python mirrors `ResolvedConfig` field for field.** `ResolvedConfig.choices: UserConfig` would make the stdlib model depend on the outer Pydantic schema. Runtime NumPy imports would likewise breach the Blender boundary, and frozen dataclasses alone leave arrays, lists, and dicts mutable. Give the shared resolved records plain immutable fields and let `gemmy/config.py` own parsing and conversion. Type numeric buffers without importing NumPy in Blender-facing modules and enforce read-only ownership in the outer process. Compare only shared records in twin tests, applying explicit field-name and wire-encoding mappings. End state §8 also calls config export a twin while interfaces §2.2 calls it page-only. State which serialization behavior Python owns. [Interfaces:54](docs/plans/data-model-interfaces.md#L54) · [Interfaces:204](docs/plans/data-model-interfaces.md#L204) · [Interfaces:571](docs/plans/data-model-interfaces.md#L571) · [Interfaces:730](docs/plans/data-model-interfaces.md#L730) · [End state:566](docs/plans/data-model-end-state.md#L566) · [CLAUDE.md:52](CLAUDE.md#L52)

14. **Config presence, authoring identity, and serialized choices share one shape.** Interfaces §§1.4–1.5 call `UserConfig` the file shape but wrap rules with session-only IDs and canonical keys. `Partial` does not establish recursive presence or readonly fields, `ConfigEdit` can carry any path and value, and no parser maps Python-compatible keys such as `element_styles` or carries the structure name. Phase 2 should define the wire-to-session conversion, validation, presence at nested fields, and the effective export format. Explicitly preserve unsupported-format errors and existing alias handling. Transition 2b must include explicit detection enablement taking precedence over list presence. Its exit criterion must allow the effective detected rows that §10 requires exporting. [Interfaces:176](docs/plans/data-model-interfaces.md#L176) · [Interfaces:232](docs/plans/data-model-interfaces.md#L232) · [Interfaces:546](docs/plans/data-model-interfaces.md#L546) · [Transition:72](docs/plans/data-model-transition.md#L72) · [config.py:392](src/gemmy/config.py#L392)

15. **Detection, rule lookup, and style resolution need explicit domains.** `resolveRules` cannot tell which detected rings a user cluster replaces without a shared canonical key domain. The map key `"labelA|labelB"` is ambiguous when a name contains the separator. `resolveStyle` receives no atom names even though it returns a label-indexed table with element fallback, and that index cannot distinguish one label associated with different elements unless normalization guarantees uniqueness. End state §5.5 also describes element-based lookup. Phase 2 should define canonical typed keys, the scope of hidden rules for each query, and name or atom-table inputs for style resolution. Specify how promotion preserves panel and selection identity while undo restores the detected row. [Interfaces:234](docs/plans/data-model-interfaces.md#L234) · [Interfaces:268](docs/plans/data-model-interfaces.md#L268) · [Interfaces:553](docs/plans/data-model-interfaces.md#L553) · [End state:175](docs/plans/data-model-end-state.md#L175)

16. **Several geometry fields still cannot express the required cases.** `WindowSpec` loses `cells.eps`; `PlacementContext.band` is a scalar despite edge eligibility being a per-axis test with different cuts and an open-axis case. `Int32Array` for bond shifts is insufficient even when both atom flags fit Int32, because `S + c_A - c_B` may overflow. `PolyhedronPrimitive` has one face array per key while end state §4.2 permits a new hull within the same ligand-set epoch. Carry epsilon and define the units and applicability of the band, widen or range-check derived integer shifts, and give each adaptive hull its own occurrence or an indexed face schedule. Include a tilted partially periodic cell, large opposite image flags, and a same-ligand hull change in the relevant Phase 1 and 4 fixtures. [Interfaces:217](docs/plans/data-model-interfaces.md#L217) · [Interfaces:293](docs/plans/data-model-interfaces.md#L293) · [Interfaces:596](docs/plans/data-model-interfaces.md#L596) · [Interfaces:603](docs/plans/data-model-interfaces.md#L603) · [End state:278](docs/plans/data-model-end-state.md#L278) · [End state:358](docs/plans/data-model-end-state.md#L358)

17. **Sidecars, panel state, and asynchronous session outcomes are unrepresentable.** `Source` carries a dropped file’s name without the file or a handle, and `TabSession` has no sidecars, detected reset baseline, folds, drafts, or presenter state. Interfaces line 450 explicitly assigns presenter state outside the session, contradicting end state §§6.1 and 7. `runEffects` receives neither a session snapshot nor an explicit runtime context, and the event union cannot represent a read prompt, live reload, retry, view change, playback tick, or compile failure. Add Phase 3’s missing must-specify list for ownership, commands, effects and outcomes, address restoration, undo invalidation, and cancellation by job kind. Keep renderer preparation handles private and give the tab-owned runtime their lifecycle. Send resolved label and displacement inputs to normalization or compile as appropriate. [Interfaces:395](docs/plans/data-model-interfaces.md#L395) · [Interfaces:414](docs/plans/data-model-interfaces.md#L414) · [Interfaces:450](docs/plans/data-model-interfaces.md#L450) · [Interfaces:684](docs/plans/data-model-interfaces.md#L684) · [End state:473](docs/plans/data-model-end-state.md#L473) · [Transition:87](docs/plans/data-model-transition.md#L87) · [pipeline.ts:277](web/src/compile/pipeline.ts#L277)

18. **Renderer and file interfaces leave out data required by their consumers.** Point recipes lack an explicit existence-run reference. Scene metadata has residue indices without records and a single display outline despite changing cells and uncut extents. A ghost style supplies appearance without identifying which primitives are ghosts. Arrows omit the existing line/arrow and tail/tip choices. `FramePrep` does not capture selection, `Shown` omits the view, and PNG receives no committed render target or transparency setting. `SceneFile` leaves `FileAtom` through `FileArrow` undefined and its per-primitive style as a comment. Phase 4 should define these records and the sample-to-file conversion, including file-local rule IDs and canonical keys for reopening. Phase 5 should define the committed render payload and ownership used by picking and exports. End state §§0 and 6 also name video without a consumer contract. Assign it a committed-sample interface or mark it future scope. [Interfaces:306](docs/plans/data-model-interfaces.md#L306) · [Interfaces:319](docs/plans/data-model-interfaces.md#L319) · [Interfaces:373](docs/plans/data-model-interfaces.md#L373) · [Interfaces:690](docs/plans/data-model-interfaces.md#L690) · [End state:449](docs/plans/data-model-end-state.md#L449) · [export.ts:89](web/src/ui/export.ts#L89) · [scene.py:100](src/gemmy/scene.py#L100)

19. **Phase 1 and Phase 2 require pieces introduced later.** Transition 1c’s normalizer takes `NormalizationChoices` projected from the Phase 2 `UserConfig`. Phase 1’s paused read needs a prompt owner, while Phase 3 introduces the session machinery. Phase 2’s rule-ID exit includes folds and drafts, which 3c owns. In Phase 1, define the normalization projection from the config available then and give the existing loader ownership of resumable reads until Phase 3. Land the normalized frame contract with a resident implementation and defer window/replay operations to Phase 5. Limit the Phase 2 exit to rule identity and panel row keys, and test fold and draft persistence in Phase 3. Transition §8 should date exact-coordinate behavior to 1b/1c and paint-only updates to the actual style activation, since 3b still recompiles. [Transition:52](docs/plans/data-model-transition.md#L52) · [Transition:72](docs/plans/data-model-transition.md#L72) · [Transition:95](docs/plans/data-model-transition.md#L95) · [Transition:179](docs/plans/data-model-transition.md#L179) · [Interfaces:533](docs/plans/data-model-interfaces.md#L533)

20. **The one-frame parity test has no way to supply its shared context.** End state §9 requires compiling trajectory frame `k` with the run’s placement context. `compileOneFrame(inputs)` takes neither a frame argument nor a placement context, and `placementContext(trajectory, …)` does not declare its frame-1 residency requirement or how to bootstrap candidates before the context exists. Give the internal testable entry point an explicit frame and prebuilt context. Separate frame-1 search inputs from placement outputs, and specify which history-dependent stages are disabled in the Phase 4 fixture. Keep the public one-frame entry for ordinary standalone structures. [End state:587](docs/plans/data-model-end-state.md#L587) · [Interfaces:579](docs/plans/data-model-interfaces.md#L579) · [Interfaces:665](docs/plans/data-model-interfaces.md#L665) · [Transition:165](docs/plans/data-model-transition.md#L165)

### Low

21. **Names obscure the coordinate basis and key roles.** End state §§3.4 and 11 alternate between *placement unit* and *placement group*, while interfaces uses `Group.unit`. Use `PlacementGroup` and `PlacementGroupId` consistently. Use `AtomImage.shift` or `imageShift` for the integer vector currently called `AtomImage.image`, and qualify `CandidatePairs.shift` as the unwrapped-basis bond shift. Rename `FramePositions.wrapped` to `fractions` or `fractionalPositions`, since it also stores unwrapped open-axis fractions. In the glossary and transition checklist, use *image flags* for stored offsets and *lattice shift* for the translation applied to an image or bond. These distinctions follow the LAMMPS, ASE, and OVITO terminology. [End state:251](docs/plans/data-model-end-state.md#L251) · [End state:608](docs/plans/data-model-end-state.md#L608) · [Interfaces:110](docs/plans/data-model-interfaces.md#L110) · [Interfaces:285](docs/plans/data-model-interfaces.md#L285) · [LAMMPS dump documentation](https://docs.lammps.org/dump.html) · [ASE neighbor lists](https://ase.gitlab.io/ase/ase/neighborlist.html) · [OVITO periodic wrapping](https://www.ovito.org/manual/reference/pipelines/modifiers/wrap_at_periodic_boundaries.html)

22. **Several public names and variants drift from their contracts.** `PrimitiveBase.identity` and `Selection.identity` should be `entityKey` to match the glossary. `PointKey`’s centroid branch should accept a cluster instance key specifically, and each primitive should restrict its key to its own variant. Rename the watermark field to `settledEndExclusive` or define that exact convention once and use it everywhere. `EndMode` adds unsupported `bounce` and changes `once` to `stop`; use the existing `loop | once` values unless the behavior ledger explicitly adds a mode. Remove the unexplained `SceneMotionRevision.points` count or define it as derived from `motion.points`. [Interfaces:282](docs/plans/data-model-interfaces.md#L282) · [Interfaces:330](docs/plans/data-model-interfaces.md#L330) · [Interfaces:399](docs/plans/data-model-interfaces.md#L399) · [End state:546](docs/plans/data-model-end-state.md#L546) · [playback/model.ts:45](web/src/playback/model.ts#L45)

23. **A few cross-references still describe earlier revisions or behavior.** Transition’s opening names end state revision 2, and end state §8 lists Python’s final scene schema at `scene.py` while interfaces puts it in `model/scene_file.py`. End state §3.8 should name the **unit-cell outline** as the one defaulted off for a made-up box. Schedule the UI contract updates for dynamic pulls, mixed residue fallback, and periodic-axis edits with their activation. “Instance slot” can remain where it means renderer storage or names the old selection mechanism being removed. Use *periodic image* for the geometry still described as a “copy” in the UI contract. [Transition:3](docs/plans/data-model-transition.md#L3) · [End state:324](docs/plans/data-model-end-state.md#L324) · [End state:566](docs/plans/data-model-end-state.md#L566) · [Interfaces:389](docs/plans/data-model-interfaces.md#L389) · [ui.md:470](docs/ui.md#L470)