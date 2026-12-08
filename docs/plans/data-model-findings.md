# The data model: findings (the code as it is, 2026-12-01)

One place for every data concept gemmy has: what it is, what identifies it, who owns it, whether it is derived or
pushed, where it is saved, and how it turns into the next concept. It describes the code at release-2 b2a619d2 (the source tree is unchanged since 0c578559; corrected after the reviews in
`docs/plans/data-model-audit.md`), not a design. It is the input to the planned end state (`docs/plans/data-model-end-state.md`); the transition plan
(`docs/plans/data-model-transition.md`) goes from here to there.

Sources: four read-only inventories of the code (reading and frames; config, compile and scene; motion and playback;
session, UI and persistence), each citing file:line; their digests are in the session's notes folder. Paths below are
relative to `web/src/` unless they start with `src/gemmy/`, `tests/` or `docs/`. Designs compared against:
`docs/plans/trajectory-clean-design.md` (layers L0-L9, state ownership), `docs/plans/motion.md`, `docs/ui.md`,
`docs/plans/reader-contract.md`, `docs/plans/rule-book.md` (parked).

## 1. The pipeline at a glance

| Layer | Concepts | Owner (TS) | Python twin |
|---|---|---|---|
| L0 bytes | `ByteSource` (plain, gzip), BOM | the read job | `readers/formats.py` |
| L1 scan | `FrameRef` {number 1-based, byte range, timestep, header}, `StepRef` (binary), `ScanCursor`, canonical frame text | `TextFrameSource`, `TrajectoryRead` | `readers/scan/` (mirror, differential-tested) |
| L2 decode | `Structure` / `AtomRecord` (one frame), `BatchFrame` / `RawFrame` (Float64, ids, identity), chemfiles `ChemFile`, `StepFrame` | parse workers | `readers/` with ASE or the fastatoms binding (one frame only) |
| L3 coordinate | `FirstFacts`, `BatchIdentity`, R16 checks, id order, R17 unwrap, kept atoms | `Coordinator` (motion worker) | none (Python reads one frame) |
| L4 store | `PageFrame` (Float32 less `pageBase`), `FrameStore` | `playback.frames` + `Session.read` (split) | none |
| compile | `SceneConfig`, `Site`, point key, `PointTable`, specs, `MaterialTable`, `FirstFrame` {scene, molecules, centering, outside} | `StructureModel.compiled` | `compile/` (twin, parity-tested) |
| scene | `SceneDocument` {materials, points, topologies, primitives, cell, display_box} | `Loaded.doc`, stage `loaded` | `scene.py` (the contract), Blender reads it |
| L5 bake | `BakeRules` (kinds, kind-pair tables), `PairTrace`, runs, `BakedPairs` | `Baker` (worker), `Session.bake` (page) | none |
| L6 whole-run | `PointImages`, wander images, `AliveTable`, whole-run scene | `Session.whole` | none |
| L7 motion | `MotionMap`, playhead {k, alpha}, frame shifts | `LoadedMotion`, presenter | none |
| L8 playback | `t`, playing, speed, end mode; supply, hold limit | `playback` singleton | none |
| L9 present | `Shown`, `MotionFrame`, placements, instances, highlight, card, readout | presenter, picking, readout | none |
| session | `Tab`, `Loaded`, `Source`, `StructureModel`, ownership sets, page prefs | loader `state`, WeakMaps, React state | CLI files only |

## 1a. Compile and bake are one computation, split by the frame-1 scene

The compile and the bake answer the same question: which atoms, bonds and polyhedra are drawn, by which rule, and at
which images. The compile answers it for one frame; the bake (with the whole-run assembly) for every frame. Today they
are two implementations, and the frame-1 scene is the seam between them: the compile writes it, then the bake and the
whole-run assembly read it back as their input and reconstruct what the compile had decided but did not write down.

Each static concept has a time twin written separately:

| The compile (one frame) | The bake and whole-run assembly (all frames) |
|---|---|
| the window: base box, whole box, box copies (`compile/lattice`, `sites`) | in-box runs and wandering images (`motion-box-runs.ts`, `motion-wander.ts`, its own `boxSpan`) |
| the drawing rule at a distance (`bestBondRule`) | the drawing rule per frame with hysteresis (`connectivity.ts` `drawingAt`; the differential test compares the two outside its stated exclusions: near-threshold distances, hull faces, some ragged edges) |
| one-hop pulls, completion, closing bonds (`findBonds`, `completeLigand`, `closingBonds`) | pulls and alive runs per primitive (`atomsAndBondsAlive`, `wholeRunBonds`) |
| polyhedra per center (`findPolyhedra`) | ligand-set groups over time (`wholeRunPolyhedra`, `groupsOf`) |
| the shown set and the scene's primitives | the `AliveTable` and the appended primitives |
| a site and its image shift, written as a ref from the wrapped position (`siteRef`) | an image measured from the frame-1 absolute fraction plus centering (`imageOf`) |
| rules matched per site (`ruleNameMatches`, precedence in `bonds.ts`, `polyhedra.ts`) | rules matched per kind through fake sites (`bakeRules`, `siteLike`), stored as positions in per-pair lists |
| the far-atom drop at the bond cutoff, per compile (Python) | the kept list frozen at load, applied to every frame (TS) |

Precisely: the bake's rules are built from the frame-1 scene with the outside atoms appended, the resolved config and the
atom count (`bakeRules`, `ui/trajectory-bake.ts` `rulesFor`); some code is already shared (the static name matchers,
`rulesNaming`, and the pull predicate `pullsInFarEnd`); what is re-derived is listed below.

What the seam costs, all of it re-derivation of information the compile had:
- No primitive carries its rule, so the bake re-derives rules through kinds, maps rule positions back with `bondRuleOf`
  and `linkRulesOf(...)[i]`, and adopts frame-1 polyhedra by center name and `polyhedronName` (`ownedByCenter`).
- Point refs are parsed back into trajectory atoms (`motionMap`), and wander newcomers mint refs by a second convention.
- The bake's rule and window logic was copied from the compile and drifted (release-2 drifts 1-6, step 7's three
  copies, the hidden-center findings 3c-3).
- A differential test (`tests/test_ts_differential.py`, bake against the static compile frame by frame) exists to hold
  the two implementations together.
- Python has only the one-frame half, so trajectories exist only on the page.

## 2. Identity chains

### 2.1 An atom has about ten names

| Name | What it indexes | Defined / made | Stable across | Who uses it |
|---|---|---|---|---|
| File row | the atom's line in the file, 0-based | the backend's array order | the file | nothing directly once ids are sorted |
| File's own id | LAMMPS id, extended XYZ id (PDB serials are not surfaced: the chemfiles adapter uses file order) | TS `ReadStructureResult.ids`, `BatchFrame.ids`, `FirstFacts.ids`; Python sorts dump rows by id but never surfaces ids; a later id column is ignored when frame 1 had none | frames (`sameIds`) | R16 checks only; dropped before any message to the page |
| Rank by id ("file index") | the read's order: ascending id when the file has ids, else rows | dumps: gemmy sorts (Python text, TS `sortedFrame`); extxyz: TS `inIdOrder`, Python does not (strict xfail R11); LAMMPS data: assumed from the backend (unverified) | frames, the file; not Python vs TS for extxyz | label file, displacement data file (`keyedByKept`) |
| Kept index | place after far atoms are left out; `kept[i]` = file index | TS `model.kept`, fixed at load (with generated defaults, a 0.1 A pre-drop composed with the bond-cutoff drop; with a supplied config, the bond-cutoff drop only); Python drops once per compile at `bond_cutoff(config)` | TS: everything after load; Python: changes when a rule edit changes the cutoff | `Site.index`, config refs, the trajectory atom index (frames carry kept atoms only), `BakeRules.kindOf` |
| Site + shift | a site (kept index) and an image shift in whole cells | `Site` (`compile/sites.ts`, `sites.py`) | one compile | the compile's stages |
| Point key | (index, shift): Python tuple, TS string `"5:1,0,0"` | `point_key` / `pointKey` | compiles with the same kept index | `PointTable` dedup, bond pair keys |
| Ref text | `"5"`, `"5+1_0_-1"`: kept index plus shift measured from the wrapped position | `site_ref` / `siteRef`; parse `parse_site_ref` / `parseSiteRef` | meant to be stable across rebuilds | config `select`, `highlight`, `shell_of`; `Point.ref`; selection keys; motion (`motionMap` parses it back) |
| Point id | `p<k>` by first insertion; `o<n>` outside atoms; motion mints `p${index}` | `PointTable` | one scene build | primitives |
| Point place | index into `scene.points` | `pointIndexOf` (WeakMap per scene) | one scene object | flat position buffers |
| Image / imageKey | (trajectory atom, whole-cell image) measured from the frame-1 absolute fraction plus centering | `imageOf`, `imageKey` (`motion-images.ts`) | one whole-run build | wander, whole-run bonds and polyhedra |
| Kind | one distinct (label, element) of the scene's atom points (step 7, parked: element alone when no label rule) | `bakeRules` | one `BakeRules`; renumbered per recompile by first-seen order | bake tables |
| Instance slot | (layout group, slot) in an instanced mesh | `placementsOf`, computed twice per scene (meshes, `MotionFrame`), matched by position | one scene | picking (`userData.atoms[slot]`), hidden = zero matrix |
| Label / style key, element | label (file, map, label file) else symbol; element from file or overrides | readers, `labels.elements` | frames (R16 identity) | everything styled; config `elements.*` is keyed by label |
| Residue | lowest file index of its residue (TS only) | chemfiles adapter | file; not remapped after far atoms | molecules, structure kind, unwrap forest |

Conversions written twice: file -> kept re-key (Python `pipeline.py` inline and `far_atoms.py`; TS `keyedByKept`);
canonical pair order (`pairs.ts` and `pair-trace.ts`); the box test (`lattice.ts` `insideBox` and the wander scan's own
`boxSpan`).

### 2.2 Frames

- A frame is named by its number (1-based) in the file; the store indexes it 0-based (`k`), the readout shows `k + 1`.
- Every frame must have frame 1's atoms (R16). What the coordinator checks: the whole-file atom count, then raw pbc and
  the retained ids and batch identity, where the identity is mapped labels or raw types (not resolved labels and elements
  together). Binary frames carry a copy of the setup's identity, so for them only the count is checked. Dump batch id order
  was measured; the backend's array order for the exact head read and for LAMMPS data files is an open question.
- Atom identity across frames is gemmy's own code, layered on per-frame models (ASE `Atoms`, fastatoms `Atoms`,
  chemfiles `Frame`): sorting by id (reader), checks against frame 1 (coordinator), the kept list (read job), unwrap
  (coordinator), the motion map (compile -> motion), images (wander).
- Frame 1 is read twice (exact read for the compile, batch read for the facts); the two orders are assumed equal and
  never compared.

### 2.3 Rules

- A rule is its place in `config.bonds`, `config.polyhedra` or `config.clusters`. That is the only id edits use
  (`config-edit-draft.ts`); it shifts on insert and remove.
- Several rules may name one pair (O-H covalent and O...H hydrogen bond) or one center (two shells).
- No primitive carries its rule. `BondSpec` and `PolyhedronSpec` carry the rule object; it is lost when the primitive is
  made (only `bond_<n>_<rule.a>_<rule.b>` and `poly_<n>_<name>` echo it as text).
- Downstream re-derives the rule: the bake's rule position in a pair's list (`rulesNaming` / `linkRulesOf` order),
  mapped back by `bondRuleOf` and `linkRulesOf(...)[i]`; the whole-run scene adopts frame-1 polyhedra by center name and
  `polyhedronName` (`ownedByCenter`); the panel finds a picked bond's rule from its 3-decimal length text and a picked
  polyhedron's from its title (`styleTargetOf`).
- Page-only ownership keys: `pairOf` (sorted names, ignores match and window), `String(center)` (ignores match),
  `"ring <name>"`; detected-value keys `"bond <pair>"`, `"ring ring C6"`; and `centerKeyOf` (includes match) for another
  purpose. Four different functions are called a pair key.
- Precedence: bonds label-over-element per pair; polyhedra per ligand (`claimedByLabelRule`); clusters none.

### 2.4 Points, primitives, materials, scene

- Scene ids are positional counters per list (`atom_`, `bond_`, `poly_`, `disp_`, `topo_`); the motion code mints the
  same formats for what it appends.
- Material ids are the config name or a variant `<base>_<r>_<g>_<b>_<a>` with a `_1` suffix by insertion order.
- `SCENE_SCHEMA_VERSION = 5` is written in two places (`scene.py` and a literal in `pipeline.ts`); the page checks a scene
  against the value Python injects from `scene.py`. Python validates references; the page reads the scene with shallow
  checks only.

### 2.5 Selection and tabs

- Selection `Target` = a primitive plus a mesh plus slot(s) or a triangle range: bound to one loaded scene's meshes.
- Selection key: `"atom <ref|id>"`, `"bond <refA> <refB>"` (not normalized), `"polyhedron <centerRef> <name>"`; kept per
  tab in `FileMemory`; re-resolved on a scene change by `rebindSelection`. In a whole-run scene the key is not unique
  (two rules on one pair; successive ligand sets of one center) and the first match wins, even if dead on the frame.
- Tab = object reference; its list position shifts; its label is unique only among open tabs and is reused after close.
  `StructureModel` = object reference, new on every (re)load; it keys every page-only WeakMap.

## 3. State ownership

| State | Owner | Pushed or derived | Saved | Survives reload / tab switch / reloadTab / failed compile |
|---|---|---|---|---|
| Config (per structure tab) | `model.config` signal | pushed by edits; rolled back on a failed compile | export only | no / yes / no / reverted |
| Automatic bonds, polyhedra, rings; detected values | WeakMaps on the model | pushed inside the edit closure, before the compile | no | no / yes / no / **not reverted** |
| Structure, kept | `model.structure`, `model.kept` | fixed at load from the load-time config | no | never recomputed after an edit |
| Compiled frame 1 | `model.compiled`, plus `Loaded.doc` (another reference to the same scene, kept in step) | pushed by the watch | no | — |
| Frames | `FrameStore` (frames, arrivals, timesteps, `loaded`, `exact`, `estimate` pushed) and `Session.read` (base, atomCount, progress, consumed, indexed, done) | pushed; Keep-centered shifts written into the stored frames | no | restart at frame 1 on revisit |
| Bake rules, baked pairs | `Session.bake` (`rules`, `bakedRules` by object identity, `pairs`, `pairsVersion`, `owed`, `arrived`) | pushed | no | — |
| Scene on show | derived `sceneOnShow(session)` and the stage's pushed `loaded` (two, reconciled by an identity check) | both | no | — |
| Play head, playing, speed, end mode | `playback` singleton (read directly in about 10 files) | user events, the clock, and an effect clamping `t` | end mode only (localStorage) | — |
| Shown frame | presenter per tick; a copy in `LoadedMotion.shownFrame` read by export and test hooks | derived, plus a pushed copy | no | — |
| Selection, highlight | `selection` signal, `selectedKey`, highlight mesh | user picks, Esc, `openScene`, `rebindSelection`; highlight created on select | per tab in page memory (`FileMemory`) | key restored on tab switch |
| Readout, card | presenter (`readoutFrame`), `readout` + module `drawn` | derived, plus a pushed module variable | no | — |
| Open folds | module `folds` Map, keyed by config index or title | pushed | no | **shared across tabs**; index keys shift on Remove |
| Section drafts, Atoms filter, detection tolerance | React state in `sections.tsx` (not keyed by model) | pushed | no | **survive a switch between structure tabs** |
| Show toggles, unit-cell auto-hide | `state.ts`, `cell-box.ts` | pushed | no | global, not per tab |
| Prefs | localStorage: theme, outline scale, color scheme (seed only), atoms tab, type presets, end mode, panel and section folds | pushed | yes | yes |
| Address | `?scene=` / `?gist=` (original sources), `#view=` (the tab on stage) | pushed | URL | the pose applies to the first scene shown |

There is no TabSession: per-tab state lives in about eight places. Some version state exists (the trajectory session's
config, pair and whole-run versions; the loader's attempt counters), but there is no revision of the authoring state (a
config revision; reference equality is the dirty test), no atomic publication, and no cancellation token (attempt
counters and `LoadStopped`). The only
edit-impact test on the page is `cellKey` (periodic axes); the trajectory side re-reads on periodic, retunes, or rebakes.
Every recompile makes new bake rules, so a style edit cannot keep the current bake as it is: a recompile retunes, reads the
file again to rebake, defers to the read's end, or takes the no-pairs path (`ui/trajectory-bake.ts`, `trajectory-load.ts`),
and rebuilds the whole-run scene (reusing the cached wander scan for a style edit).

## 4. Choices and derived values

The color model's rule ("the config holds only choices", `docs/ui.md`) holds for colors. Elsewhere, derived values are
stored as if chosen:

1. Built-in materials are merged into the config at parse and written on export.
2. Editing one periodic axis writes all three, freezing the file's other two.
3. The browser's scheme choice is written into a default config.
4. Detection hides polyhedron centers (`elements` / `element_styles` `visible: false`).
5. Detection hides the bonds a polyhedron covers (`bonds[i].visible: false`).
6. The detected rules themselves; which rows are automatic lives only in page memory, lost on reload, export or import.
7. `configs/default.json` limits and its displacements block land in every default config.
8. The open card's label picks go into `labels.elements`.
9. Keep-centered frame shifts are written into the stored frames (a config-derived value in L4).

Derived and correctly not stored: scheme `"auto"`, null `periodic`, `whole_molecules`, `keep_centered`, rule and shape
colors.

## 5. Python and TS

- Shared data: the config (Python-valid, TOML or JSON), the scene contract, the scheme tables and `element_radii.json`.
- Twins held equal by parity tests: readers, scanner, compile, refs. Known differences: extxyz id order (Python file
  order); structure kind (TS counts residues as a molecule, Python reads pbc only), so `whole_molecules` and scheme
  `"auto"` can differ for PDB and GRO; far atoms (Python per compile, TS frozen at load); the partial-site note (Python
  counts before the far-atom drop, TS after); LAMMPS type keys (int vs string); residues and the no-cell corner marker (TS
  only; Python also makes a no-cell box, `readers/record.py`); outside the five formats TS reads what the binding guesses and
  Python's ASE backend reads what ASE guesses (R14), while the fastatoms backend refuses.
- Python has no trajectory reading, no bake, no session: everything from L3 up is TS only. Python reads the last complete
  frame of a multi-frame file (`gemmy compile`).
- Load cost, by measurement (archived, `docs/archive/motion-log.md`): the old per-frame reader on the 234 MB dump took
  8.3 s, of which the wasm parse was 24%, JS around the wasm (per-value embind crossing, a full `Structure` per frame) 28%,
  gemmy's text checks 11%, TS splitting 14%, unwrap and R16 2%. The parity-checked batched `readAll` runs measured 82-88
  MB/s; the later pooled runs (234 MB in 1.0 s, 1.1 GB in 3.3 s) measure read completion before the bake. The TS scanner's
  561-605 MB/s measures indexing. In that old reader, the per-frame crossing and object building cost more than the parse.

## 6. Where the code has left its designs

Against the clean design (`trajectory-clean-design.md`):
- L4 is split between `FrameStore` and `Session.read`; counts are pushed, not derived; frames are mutated by config
  (Keep-centered shifts).
- `Shown` holds the pushed stage scene, and `sceneVersion` is a presenter-local counter, not the bake or config version.
- The scene on show exists twice (session-derived and stage-pushed).
- `wholeRunScene` takes nine arguments, not (firstFrame, store, baked).
- Selection is not "user events only" and not resolved by id: it holds mesh and slots, `openScene` selects, the
  presenter rebinds; the highlight is pushed.
- `LoadedMotion.shownFrame` is read outside the presenter; `transferList` is used by one sender of three; no shared
  `box.ts` / `shift.ts`; no `PairSearch`.

Against `docs/ui.md` and other docs:
- No config undo exists; `ui.md` promises it in four places and denies it in one.
- Cluster default color uses the alphabetically first atom, not the first ligand.
- `motion.md`: no fade ramp, no bounce or stride, canonical order written twice, box atoms are not always alive, and a
  rule change takes one of the paths in §3 (a rebake may itself read the file again), not always a re-read.
- Reader docs cite missing files and wrong rule ranges; `atom-identity.ts` calls the id-sorted order "the row".
- Step 8 (one owner per state) and the TabSession design are not started.

## 7. Bugs and suspicions the inventory found

Confirmed by reading (no test yet):
- A failed compile reverts the config but not the ownership sets.
- Polyhedron and ring ownership have no first-of-key test (3c-7); keys ignore `match`.
- Folds (the Tweakpane adapter's module map) and section drafts and filter (React state in `sections.tsx`) leak across tabs;
  fold keys shift on Remove.
- `servedVersion` is stamped before the live fetch succeeds, so a failed fetch is not retried until the version moves; and a
  live reload shows no progress (two separate defects).
- Copy link on a gallery example reopens the start screen (not tried in a browser).
- A frame-1 polyhedron whose ligand set matches no baked group stays always alive.
- The readout describes dead polyhedra and dead selections; the selection key's first match may be dead.
- Every recompile makes new bake rules (see §3 for the paths it then takes).

Suspected (need a reproduction):
- `model.kept` frozen at load while Python re-drops per compile: kept indices can drift between Python and the page
  after a bond-window edit.
- Wander newcomers' refs measure the image from the frame-1 absolute fraction plus centering; compile refs from the
  wrapped position: the same image can get two refs (Keep centered, or frame-1 fractions outside [0, 1)).
- A stale selection target while a bake is pending can throw in the card after a recompile that renumbers points.
- The binding and ASE sorting LAMMPS data and dumps by id is assumed, not verified.

## 8. Not covered

The Blender side beyond reading the scene, the render settings and plan (Python only), the hosted site's build, and
caches that are not state (panel facts, wander cache) are out of this map except where they hold identity.

## 9. Today's flow as data and actions

```mermaid
flowchart LR
  FILES[("files")]
  CONFIG[("config<br/>choices + derived")]
  STRUCT[("structure<br/>one frame")]
  FRAMES[("frames<br/>TS only")]
  SCENE0[("frame-1 scene<br/>no rule ids")]
  BAKED[("baked pairs<br/>rule positions")]
  WHOLE[("whole-run scene<br/>+ alive table")]
  PIX[("canvas frame")]
  IMG[("PNG · SVG · config export")]
  BLEND[("path-traced render")]

  FILES -- "read (Python twin + TS)" --> STRUCT
  FILES -- "read · sort · check · unwrap" --> FRAMES
  STRUCT -- compile --> SCENE0
  CONFIG -- compile --> SCENE0
  SCENE0 -- "re-derive rules (kinds)" --> BAKED
  FRAMES -- bake --> BAKED
  CONFIG -- bake --> BAKED
  SCENE0 -- "adopt by name" --> WHOLE
  BAKED -- assemble --> WHOLE
  WHOLE -- render --> PIX
  WHOLE -- "PNG (staged canvas) · SVG (shown geometry, pre-bake break lengths from config)" --> IMG
  CONFIG -- "config export (+ type map, structure name)" --> IMG
  SCENE0 -- "render (Blender)" --> BLEND
```
