# Release 2

Integration branch `release-2`, started from `motion-plan` at 51a59b93 (2026-11-30). Release 1 is finished on
`motion-plan` in another session; when it lands on `main`, `release-2` is merged onto the new `main`.

Order (owner, 2026-11-30): 1. molecule-aware unwrap; 2. Keep centered and the molecule defaults; 3. differential tests
between the trajectory bake and the static compile; 4. the rest, one owner go per item.

## Decisions

- D1 (lead, 2026-11-30). R17's molecules are frame 1's bonded components under the *default* bond windows
  (`compile/default-rules.ts`, `DEFAULT_DETECTION`), not the scene's bond rules. The unwrap is a reader rule: it must not
  depend on the config, or a style edit would re-read the trajectory. Residues are the fallback only when no two atoms
  are linked. Contract text: reader-contract.md R17 (commit e295953a).
- D2 (lead). The unwrap is per link, not per atom: each parent-to-child vector of the molecule's breadth-first tree is
  unwrapped by the minimum image of its change, then the molecule moves by whole cells so its center's step is in
  [-0.5, 0.5). Identical to the old rule whenever all steps are under half a cell, so well-sampled trajectories and
  crystals are unchanged; a molecule keeps its frame-1 shape however far apart frames are.
- D3 (lead). The batch property holds: a batch unwrapped from its own first frame differs from the coordinator's unwrap
  by whole cells per atom, the same on every frame of the batch (`candidates.ts batchOffset`). Proof: shifting the
  previous unwrapped coordinates by integers n_i shifts every provisional position by the same n_i (minimum images
  absorb integers), and leaves the mean step, hence the center shift, unchanged. So `batchUnwrapped` must use the same
  forest as the coordinator, and pass 1 stays valid.
- D5 (owner, 2026-11-30: "Yes, residues = molecule"). A file whose atoms carry residues (PDB, GRO, a TPR topology) is a
  molecule even with a periodic box; a file with no periodic axis is a molecule too; anything else is a crystal. So an MD
  file like chignolin `2.gro` gets Whole molecules and Keep centered on by default and Auto colors pick Jmol. A contract
  change, in its own commit on the Keep centered branch.
- D6 (owner, 2026-11-30: "Yes, as proposed"). The refactor plan is approved as proposed: steps 1-9 in order (1-3 in
  parallel), then step 10, TS as the one compiler, staged last. Node becomes a requirement of `gemmy compile` and of
  building the wheel. The dated decision logs move out of motion.md, ui.md and the trajectory design into an archive.
- D7 (owner, 2026-12-01: "Yes, add them"). The Gemini review's plan changes are adopted: step 3c (a verified bug
  sweep before step 4; the periodicity-edit bug, the hanging Stop and the zombie bake worker fixed first), step 7 with
  the CompilePlan interface and stable rule ids end to end, step 8 as the TabSession design (explicit states,
  revisions, one AbortController per load, paint / topology / projection edits), a new step 8b for the runtime, and an
  installed-wheel smoke test in step 1. Branch and worktree pruning stays the owner's call.
- D4 (lead). The forest is computed on the page from frame 1 as the compile reads it (after far atoms are left out,
  `kept`), the way `kept` is, and sent in the motion worker's open request. The worker never imports the config code.

## Item 1: the unwrap forest (implementation design)

New module `web/src/structure/unwrap-forest.ts` (structure layer: it reads a Structure and a NeighborSource):

```ts
// Frame 1's molecules as R17 walks them. Typed arrays only, so it posts to workers as is.
export interface UnwrapForest {
  // Every atom once, molecule after molecule, each molecule in breadth-first order from its lowest atom.
  order: Int32Array;
  // Per atom: the atom that reached it in the walk, or -1 for a molecule's root.
  parent: Int32Array;
  // Per atom: its molecule's index (molecules numbered in `order`).
  molecule: Int32Array;
  // Per molecule: its atom count.
  size: Int32Array;
}
export function unwrapForestOf(structure: Structure, source: NeighborSource): UnwrapForest;
```

- Links: frame-1 neighbor pairs whose distance is inside their element pair's default window. Reuse default-rules.ts's
  windows (export what is needed from there, e.g. the window function and longest reach; do not copy the table).
  If default-rules.ts pulls in config/zod, split the pure window part into its own module rather than importing zod into
  the structure layer.
- No link at all and the structure has residues: each residue is a molecule, every member's parent is the residue's
  first atom. Otherwise every atom is its own molecule (parent -1, size 1).
- Walk order: molecules by their lowest atom; inside a molecule, breadth-first, neighbors in ascending index.

`batch-frames.ts`: `unwrapStep(previous, previousRaw, raw, pbc, forest)` implements R17 (contract text in
reader-contract.md) per periodic axis:

```
for atom a in forest.order:
  p = parent[a]
  if p < 0:  v[a] = U[a] + mi(R[a] - U[a])
  else:      v[a] = v[p] + (U[a] - U[p]) + mi((R[a] - R[p]) - (U[a] - U[p]))
  sum[molecule[a]] += v[a] - U[a]
for each molecule m: s[m] = -floor(sum[m] / size[m] + 0.5)
U'[a] = v[a] + s[molecule[a]]
```

`mi(x) = x - floor(x + 0.5)` as today. Note `previousRaw` is no longer needed (R[a] - U[a] already carries the step's
whole cells); drop it if unused. Non-periodic axes are as read. O(atoms) per frame, no allocation per atom beyond the
output and one scratch per molecule (reuse scratch across frames where it is easy).

Callers: `Coordinator` (constructor takes the forest), `batchUnwrapped` (takes the forest), `parse-batch.ts`
(`candidatesOf`) gets it through the parse rules (`BatchSpec` or the `rules` message; the spec is posted once per
worker). The page computes the forest where it computes `kept` (`ui/structure-load.ts`, `ui/loader.ts`,
`scene/motion-client.ts` → `motion/protocol.ts` OpenRequest → `motion/entry.ts` → `TrajectoryRead` input).
Check whether the parse batch's frames are the kept atoms; the forest's indices are the coordinator's atoms.

Tests (node, under `tests/`, as `test_ts_unwrap.py` does):
- a synthetic molecule (a 6-ring, bonds 1.4 A, C atoms) in a 10 A cubic cell translating 0.45..0.7 of a cell per frame
  stays whole: every frame-1 bond keeps its length within 1e-9 after the unwrap, and the center moves continuously by the
  minimum image;
- the ring stays compact (max pair distance unchanged);
- the same in a triclinic cell (60/70/80 degree angles);
- a crystal or slow trajectory gives exactly the old per-atom result (small steps);
- the existing `test_ts_unwrap.py` cases still pass (single atoms);
- the batch property: `batchUnwrapped` of a batch differs from the coordinator's frames by whole cells per atom,
  constant across the batch, on a fast-moving molecule.
- The real check on the desktop: chignolin 2.gro (`/mnt/nvme1n1p8/tmp/repin-data/chig2.gro`) has no frame-1 bond longer
  than 2 A on any frame after the unwrap (before: 57 A at frame 765); same for the FLuc XTC there. Measure the load time
  before and after (it must not grow noticeably). These data files are never committed.

## Item 2: Keep centered and molecule defaults

Branch `keep-centered` (b4222117 contract, 939efefb, f49ecb2a, e917016b), based on old motion-plan 45056ce4. Brought onto
`release-2` by cherry-pick; the American English pass renamed files (`centring.ts` → centering), so conflicts are expected.
The contract commit stays its own commit. Open question for the owner: count a file with residues (PDB, GRO, TPR) as a
molecule even with a periodic box (also switches Auto colors to Jmol for it).

## Item 3: differential tests (bake vs static compile)

### Item 3: what the differential test compares

Files: `tests/test_ts_differential.py` (the cases and the drifts), `tests/diff_cases.py` (seeded generator, hand-built
trajectories, the comparison), `web/test/entries/differential.ts` (`differentialShown`). The whole file runs in about 2 s; the slow variant (30 seeds, 12 frames, big moves, two open cells)
about 3 s more.

**Path A, "bake, then show frame k"** (the page's own, `ui/trajectory-bake.ts`, `ui/trajectory-motion.ts`):
`compileScene` of frame 1, `motionMap`, `bakeRules` (`motion-rules.ts`), a `Baker` over fastatoms' `neighborPairsBatch`
(`motion/bake.ts`) fed the coordinator's unwrapped frames, `scanWanderHits` and `wholeRunScene` (`motion-topology.ts`, with
`motion-bonds.ts`, `motion-polyhedra.ts`, `motion-images.ts`, `motion-box-runs.ts`, `motion-wander.ts`), then at play head k
`scenePositions` and `drawnScene(scene, alive, k, positions, null)` (`render/motion-frame.ts`: the same `pieceHidden` and
`runsHide` rules `MotionFrame.update` hides by).

**Path B, "the static compile of frame k"**: the text of frame k alone through `readStructure`, `neighborSource` and
`compileScene` (`compile/pipeline.ts`) with the same config.

**Compared, per frame**, as sorted lines, an atom named by (trajectory atom, whole cells from the atom as the frame's file
wrote it); the static side reads it from the point's `ref`, the bake side from its motion point:
- atoms: identity, label, element, radius, resolved material style (so ghost/alpha and colors);
- bonds: both ends with their label, element and half of the color, radius, style (solid, dashed, dotted); the rule that
  drew a bond shows as its radius, color and style (every rule in the cases has its own);
- polyhedra: center, the set of ligands, resolved material style (hidden rules are absent on both sides);
- `offAtom`: no shown point is off its atom by more than 1e-3 cell (a position check on both sides).
Not compared: polyhedron faces (a run's hull is built from its first frame, topology locked), the ids and order of
primitives, scene point numbering.

**Inputs that avoid legitimate differences.** Hysteresis 0 and debounce 0 (the bake's hysteresis and debounce hold a bond
or an atom's window membership on purpose, motion.md section 4, 10.7i); random positions, so no pair sits at a rule's
distance within rounding; every frame is redrawn until no atom is within 1e-3 of a display box edge or a cell face (the
window's eps is 1e-4); the file holds wrapped coordinates, so the unwrap runs, with steps far below half a cell (R17's
molecule rule is item 1's); frames move small (0.05 A) with the odd 0.6 A jump. Molecule membership: `whole_molecules` is
run only on open cells, where nothing is placed by a center that moves across a face (the bake keeps frame 1's molecules,
D1 of this plan; the static compile of frame k re-finds them).

**The cases.** Open cells (no periodic axis, cluster in the middle of a 20 A cell, cubic and triclinic): bonds, polyhedra,
both, hidden rules, ghost material, colored and dashed rules, whole molecules, `complete = "none"`; they must agree and do,
on 6 seeds each, and 30 more on 12 frames in the slow test. Periodic cells (cubic, orthorhombic, triclinic, 6 to 8 A, up to
about 30 atoms, a window of [0, 1.5] by [-0.25, 1] among the configs): 4 seeds each; 32 of the 84 cases drift and are listed in
`KNOWN_DRIFT` (strict xfail each, named). Each drift also has a hand-built minimal case.

**Drifts found** (none fixed; `bake` is motion code, `static` is `compile/pipeline.ts` and friends):

D1 `min_distance` is never baked. `bakeRules` carries each kind pair's largest `max_distance` only (`motion-rules.ts:27`,
`largestMaxDistance`), so the worker keeps a pair up to the max and a bond closer than the rule's min is drawn
(`motion-bonds.ts` runs from `bondRuns` over `bondForm`, `motion/bake.ts:60`). Static: `findBonds` (`bonds.ts`) applies the
window. Minimal: Fe-O pair at 0.8 A with window 1.0-2.4 A (open cell, 3 frames); seeds `min`, 3 of 8 open seeds, in the
exploration. Already listed in motion.md 10.7h as a known limit ("takes the first rule that names its pair").
D2 The rule of a bond is the frame-1 bond's, or the first rule naming the pair for a new bond
(`motion-bonds.ts:56`, `bondRuleNaming`), whatever distance window the pair is in on frame k. Static picks the rule whose window
holds the distance. Minimal: rules 0-2.0 solid and 2.0-2.8 dashed, a pair at 2.3, 1.5, 2.3 A. Same root as D1 (windows never
reach the bake) but a different symptom (wrong rule, not extra bond).
D3 `complete` and the window are ignored for baked bonds. `wholeRunBonds` (`motion-bonds.ts:23`) draws a bond for every
baked pair whose two points exist, and `atomsAlive` (`motion-topology.ts`, "alive on the union of the runs of the bonds ...
that touch it") shows an atom whenever a bond to it is alive. A point exists because the wander scan adds it (an image that
enters the window on a later frame, `motion-wander.ts`), so on earlier frames its bond and the atom itself are shown
outside the window, even for a `complete = "none"` rule, and for a bond between two points that are both outside. Static:
a bond end outside the window is pulled in only by `complete = ends` (or `polyhedra`) and only when the other end is in
the window (`findBonds`, `closingBonds`). Minimal: Fe at the face, O across it, entering the window on frame 1,
`complete = none`. 30 of the 32 periodic cases (one of them also D4).
D4 Points that first become necessary after frame 1 are never added (edge rule A, motion.md 10.7h: "no point is added"). A
bond end or ligand outside the window that comes within a rule's reach on frame k is pulled in by the static compile, one hop
(docs/ui.md, "window model"), but the bake's scene has no point for it unless frame 1 or the wander scan made one. Minimal:
Fe near a face, O 3.5 A away through it on frame 1 and 2.3 A on frame 2. 3 of the 32 periodic cases. The plan says this is
on purpose (ragged edge); docs/ui.md says "bonds and polyhedra still pull in their neighbors just outside the window ... for
every frame". They disagree: decide which one holds.
D5 A polyhedron stays on its frame-1 center after the center leaves the window (center images are not wandered,
`motion-polyhedra.ts`, "polyhedra center only on frame-1 box centers", motion.md 10.7j). On the frame the center crosses a face
the static compile shows the polyhedron around the in-window image, the bake the one around the outside image (the ligands
drawn follow the same shifts). Minimal: a 4-ligand tetrahedron crossing a face over 3 frames. Does not show up in the random
periodic cases (4 seeds); the minimal case is the evidence.
D6 An atom outside a display box cut on frame 1 is never shown when it moves in (non-periodic axis; periodic axes have wander
images). The point table is frame 1's plus wander images. Static shows everything inside the window on frame k. Minimal: one
atom at x = 0.55, then 0.45 of the cell, window a = [0, 0.5].

**Not covered (known).** Hysteresis and debounce > 0 (differences on purpose); `cells.box` with `whole_molecules` on a
periodic cell (Keep centered, being ported in another branch: the open-cell run proves only the no-wrap case); clusters
(rings, molecules) and displacement arrows; variable cells; a window with non-periodic cut combined with polyhedra whose
ligands straddle it (D4 and D6 together); `complete = polyhedra`.

## Log

- 2026-11-30: branch created; R17 contract committed (e295953a).
- 2026-11-30: owner approved (via the release-1 lead) a parallel main pytest run: pytest-xdist `-n auto`, shared-state
  tests fixed at the root, check.sh switched; the browser suite stays in the one-slot desktop queue. Branch r2-xdist.
- 2026-11-30: the desktop is shared through a one-slot tsp queue (`TS_SOCKET=/tmp/gemmy-check.tsp`) for browser phases
  only; full checks go through remote-check.sh. Ad-hoc non-browser pytest runs go directly over ssh, capped at `-n 8`.

## Item 3b: fixing the drifts (lead's design, 2026-11-30)

The differential test (merged 717ceb23) found six drifts, named here "drift 1–6" to keep them apart from the decisions.
Calls:
- **Drift 4 is by design** (edge rule A, motion.md §10.7h, the ragged edge the owner accepted): a bond or polyhedron that
  needs a neighbor point frame 1 does not have is not drawn on those frames. docs/ui.md is amended to say so; the
  minimal case becomes a test of that behavior (not an xfail), and the random cases exclude it from the comparison.
- **Drifts 1, 2, 3, 5, 6 are bugs** and are fixed so the bake and the static compile decide each frame with the same
  functions. Each fix turns its strict xfails into passes; no xfail is loosened.

### Drifts 1–3: one bond rule and one completion rule per frame (agent A)

- *Which rule draws a pair* is `bonds.ts bestBondRule`, which is "the first of `rulesNaming(rules, a, b)` whose window
  holds the distance". The bake gets, per kind pair, that ordered list as windows `(min, max, rule index)`
  (`BakeRules`, built on the page in `motion-rules.ts` from `rulesNaming`, so the worker still never sees a rule). Pass 2
  tracks per pair the rule drawing it: on a frame, a pair drawn by rule r stays with r while the distance is inside r's
  window widened by the hysteresis (`breakDistanceOf` on the max; the same factor inwards on the min), else it takes the
  first window that holds the distance, or none. Runs are per (pair, rule); debounce applies to each. Hysteresis 0 gives
  exactly `bestBondRule`. `min_distance` is thereby baked (drift 1).
- *The whole-run bonds* (`motion-bonds.ts`) make one bond primitive per (point pair, rule) with that rule's style and
  that run set; a frame-1 bond keeps its index and takes its rule's runs (drift 2).
- *Whether a bond between two points is drawn on a frame* is the static compile's completion rule, made one function in
  `bonds.ts` and called by `findBonds`/`closingBonds` and by the bake: both ends shown → drawn; exactly one end shown →
  drawn when the rule pulls in a far end (`complete` is not "none", and no strict selection); neither shown → not drawn.
  "Shown" on frame k is the point's inside-the-window runs (the box runs the window scans already compute). A bond's runs
  are its (pair, rule) runs intersected with that condition's runs, and a completion point (outside the window) is alive
  on the union of the runs of the drawn bonds and polyhedra that reach it from a shown point (drift 3).

### Drifts 5–6: points that come in later (agent B)

- *Drift 6:* along a non-periodic axis the window cuts, and an atom of the trajectory that walks into the window must be
  shown, as the window rule says. The window scans (`motion-wander.ts`, `motion-box-runs.ts`) consider every trajectory
  atom, not only frame 1's points, with shift 0 on non-periodic axes, and add a point (with its runs) for one that comes
  in, as wander images are added along periodic axes.
- *Drift 5:* a polyhedron is centered on any shown center point on the frames it is shown, wander images included (the
  known gap of motion.md §10.7j), and is not drawn while its center point is not shown.

Both agents keep the differential test as their acceptance test and add the minimal cases' expectations as plain tests.
File ownership: A owns `bonds.ts`, `motion-rules.ts`, `connectivity.ts`, `baked.ts`, `motion/bake.ts` (pass 2 only),
`motion-bonds.ts`, and `motion-topology.ts`'s `atomsAlive`; B owns `motion-wander.ts`, `motion-box-runs.ts`,
`motion-images.ts`, `motion-polyhedra.ts`, `motion-points.ts`, and may change `motion-topology.ts` only where it calls
those. The unwrap agent owns `batch-frames.ts`, `coordinator.ts`, `parse-batch.ts`, `pool-protocol.ts` and `bake.ts`'s
pass-1 spec.
- 2026-11-30: item 1 merged (87ba791b). Chignolin 2.gro: worst frame-1 bond 58.1 A (frame 1256 of 1501) before, 1.66 A
  after; FLuc XTC 1.97 A both (frames close together). FLuc read 3.10 s -> 3.37 s (one noisy run); forest 5-23 ms.
  The bond windows moved to structure/bond-windows.ts (config-free). Found: a pre-existing bug, the parse workers' pass 1
  runs on the file's atoms while the spec and the forest index the kept atoms (far atoms left out); fixed separately.
- 2026-11-30: item 2 merged (a2650978) with D5. Side effect accepted: a periodic PDB/GRO gets rings, not polyhedra, as its
  default shapes (the same kind rule). Python reads no residues, so its kind rule stays the periodic-axes rule.
- 2026-11-30: new item from the owner (via the release-1 lead): dragging a large structure lags behind the cursor
  ("should it abort if not catching up or something"). Measure first (agent, Mac with a real GPU, one Chrome), then the
  lead's design goes to the owner before any build. Candidate pieces: latest-position-only input coalesced per frame;
  lighter drawing while dragging, restored on release; no per-move main-thread work but the camera; stepping quality down
  when frames exceed a budget.
- 2026-11-30: release 1 landed 55 more commits on motion-plan (audit fixes), several in the bake: 18a3229a (one min floor
  per kind pair), f084b0e5 (rule chosen when a bond first forms), 0eecbe7f (link floor), f03d6afa (hidden rules feed the
  matchers), 52ecd9ba (complete = ends across a cropped face), f6862aec (kept atoms in pass 1, duplicating b4b839df).
  r2-sync merges motion-plan into release-2 first. Agent A's r2-bake-bonds (drifts 1-3, green on its base) is a superset
  of 18a3229a/f084b0e5: per-(pair, rule) windows replace the single floor, and a pair follows the rule whose window holds
  it on every frame. Decision (lead): after r2-sync, A's tracker replaces bondFloor and linkFloor (links get windows too),
  the rule index stays consistent with f03d6afa's hidden-rule matching, release 1's audit tests keep their intent, and
  drift 3 (shownRuns, bondIsDrawn, closeBonds) comes over as is.
- 2026-11-30: agent B's r2-bake-points (drifts 5-6) is green on its base, viewer not rebuilt. Drift 5 (polyhedra on any
  shown center, cut to the center's runs) is small and merges after r2-sync, combined by hand with f491f02f/734184f3
  (keep one intersectRuns). Drift 6 is heavier than designed: an "entrants" scene (frame 1 compiled without the box)
  threaded through seven page modules, and entrants are not baked (no bond or polyhedron forms with an atom that walks
  in). Lead's review: hold drift 6 for a simpler design (the window scans already sweep every frame; entrants should be
  points of the frame-1 scene's point table, not a second scene) rather than merge the threading as is. Also found:
  whole_molecules defaults on for a non-periodic file, and with no bonded molecules the static compile then cuts no atom.

### Drift 6, redesigned (lead, 2026-11-30)

B's first version compiled frame 1 a second time without the box (an "entrants" scene) and threaded it through seven page
modules; entrants were then shown but never bonded. The redesign keeps one scene and one path:
- The frame-1 compile of a trajectory also returns its *outside atoms*: every atom the window cut along a non-periodic
  axis on frame 1, each with the atom primitive the compile would give it (style, material, radius) and its frame-1 base
  point. It travels in the compile result next to `molecules` and `centering`, so no new page parameter is threaded.
  The scene itself is unchanged (static output and goldens stay as they are).
- The wander scan (`motion-wander.ts`) scans the outside atoms too, with shift 0 on the non-periodic axes and the usual
  whole-cell shifts on periodic ones; a hit becomes a newcomer copied from its outside-atom primitive, exactly as a
  wandering image is copied from its shown source. Molecules are tested by their center, as now.
- The bake gives the outside atoms their kinds (`bakeRules`), so a bond or polyhedron forms with an atom that walks in.
  Pass 1 grows only by the atoms a non-periodic cut leaves out.
- Done when the D6 strict xfail passes and a new case shows a bond to an atom that walked in. Run after A's and B's
  ports merge (it touches motion-rules.ts and motion-wander.ts).

**Done (branch r2-drift6, 2026-11-30).** As designed: `compile/outside-sites.ts` (`outsideAtomsForScene`) and the pure `compile/outside-atoms.ts` (`OutsideAtoms`,
`withOutside`, `NO_OUTSIDE`: the viewer's graph keeps motion-rules and motion-wander free of the pipeline); `pipeline.ts` gives `windowOf` (the head of `compileStructure`, shared) and `labelsOf`. The outside atoms travel
as `molecules` and `centering` do (`outsideOf` in `ui/structure-model.ts`, the session's `outside`, `startTrajectory` and
`sceneRecompiled`, `compiler.outsideAtomsForScene`). `scanWanderHits` and `wholeRunScene` take `outside` where they took the motion
map (they build it from `withOutside(scene, outside)`); `bakeRules` is given that scene and its map; `wanderKey` includes the outside
points. The
scan counts the zero shift for outside atoms only (entering points are sorted last, one index compare in the hot loop).
The D6 xfail passes and is gone; `test_a_bond_forms_with_an_atom_that_walked_into_a_cut_window` shows the bond; the scene and
the goldens are unchanged. Cost: motion.md section 10.7h ("Outside atoms"): the bake's pass 1 and 2 about double on the
synthetic case (twice the atoms take part), the scan gains 15 ms.

**Drift 4 as a test of the design.** The hand-built xfail became two plain tests (an end, and a ligand of a polyhedron, that
come within reach across the face after frame 1 are not drawn by the bake; the static pieces for them are listed as
`ragged`). The differential summary (`web/test/entries/differential.ts summarize`) leaves out, on both sides, every piece that
stands on a point the bake's table has none for (the static compile pulls it in), and the polyhedra of the same centers (their
ligand sets differ by the missing ligand). `KNOWN_DRIFT` is gone and the matrix has no xfail; all 196 differential tests and
the 2 slow ones pass. Nothing new turned up: the exclusion fires in exactly the five seeds that were D4 (84 cases), and no other seed
disagrees.

## Drag lag: measurement (2026-11-30)

Measurement only, no product code changed. Script and data kept outside the repo. Chrome 158 headless on the Mac, ANGLE
Metal, renderer `ANGLE (Apple, ANGLE Metal Renderer: Apple M6)`; 1280x800 CSS px at device pixel ratio 2 (canvas 2560x1600),
3 s synthetic drags through CDP `Input.dispatchMouseEvent` at 120 Hz (not awaited, so events queue as a real device's would).
Structures: synthetic SrTiO3 supercells, Ti-O bonds (6 per Ti), the `p` series adds TiO6 polyhedra; apoferritin (33,552 atoms,
34,104 bonds) is the real case. GPU time is an `EXT_disjoint_timer_query_webgl2` query around each frame's draw calls.

### Code reading: what runs while dragging
- No per-move render and no hover. The canvas has `pointerdown`/`pointerup` listeners only (`ui/picking.ts:54,57`, the
  raycast runs on release of a click, not on move); there is no hover raycast and no BVH (plain `Raycaster`, `picking.ts:12`).
- Per pointermove: TrackballControls' `onPointerMove` -> `onMouseMove` (three `TrackballControls.js:449,582`) only stores the
  pointer position; `ui/pivot.ts:72` (capture listener, a distance check). It uses `setPointerCapture` (`TrackballControls.js:426`);
  no `getCoalescedEvents`, no coalescing code of ours. Wheel: `onMouseWheel` (non-passive listener, `TrackballControls.js:813`).
- Per animation frame, always, via `requestAnimationFrame(frame)` (`render/loop.ts:107`): `fly`, `controls.update()` (applies
  the stored position, dispatches `change` -> `requestRender` and `keepInPlace` when looking), `readBack`, `presentFrame`,
  then `drawView()` only when dirty (`loop.ts:123,126`): `syncClip`, `renderer.render` (atoms and bonds as InstancedMesh,
  each drawn twice: shell outline pass with `outlineMaterial`, `draw.ts:132`, then the toon pass), `renderTriad` (a second small
  WebGL render), `drawLiveTriad` (2D canvas), `showZoom` (a signal write; React only re-renders when the text changes).
- So rendering is requestAnimationFrame-driven and the input is sampled once per frame (`update()` reads the latest position).
  `staticMoving: true` (`ui/stage.ts:38`), so there is no damping tail.
- Sphere geometry is 48x24 segments (`draw.ts:27`), 2,208 triangles per atom, drawn twice (outline shell + toon), 96 triangles
  per bond (288 indices), twice. No level of detail. Pixel ratio is `min(devicePixelRatio, 2)` (`draw.ts:34`).

### Numbers (120 Hz drag, dpr 2, outlines on). Draw interval = time between drawn frames; GPU = timer query per frame
| structure | atoms | Mtri/frame | rotate draw p50 / p95 ms (fps) | pan p50 (fps) | zoom p50 (fps) | GPU ms p50 (rotate) | main-thread JS per frame |
|---|---|---|---|---|---|---|---|
| b10k / p10k | 10,985 | 53 | 16.7 / 16.8 (58) / 16.7 (59) | 16.7 (60) | 16.7 (60) | 15.7 / 14.9 | 0.4-0.9 ms |
| apoferritin | 33,552 | 158 | 33.3 / 33.4 (37) | 33.3 (37) | 33.3 (38) | 27.5 | 0.8 ms |
| b50k / p50k | 53,240 | 259 | 66.6 / 66.7 (18) | 66.6 / 50 (18) | 50 / 66.7 (20) | 59.9 / 59.0 | 0.5-0.9 ms |
| b100k / p100k | 98,415 | 479 | 100 / 133 (10) ; 100 / 117 (11) | 100 (11) | 83 (12) | 100 / 103 | 0.7-1.2 ms |
| b200k / p200k | 196,520 | 940 | 183 / 367 (6) ; 183 / 367 (6) | 183 (6-7) | 167 (6) | 187 / 191 | 0.4-1.2 ms |

- The scale: GPU frame time is about 0.2 ms per 1k atoms at 2560x1600 (10k 15 ms, 50k 60 ms, 100k 100 ms, 200k 187 ms) and the
  draw interval is that time rounded up to the vsync step. Main-thread JS per frame is under 1.5 ms at every size; a CPU
  profile of a 3 s rotate at 100k shows the main thread 96% idle (3.58 s of 3.75 s idle; `renderObjects`,
  `renderBufferDirect`, `TrackballControls.update`, `getImageData` are 1 ms each).
- 250k atoms was not measurable: `gemmy compile` refuses a display box above MAX_BOX_SITES = 200,000 sites ("narrow the box
  range"). The largest size is 196,520 atoms.
- Polyhedra cost nothing visible: the TiO6 series (140k triangles at 100k atoms, one non-indexed draw) is within noise of the
  bonds-only series (100 ms at 100k), and skipping the polyhedron draws changed nothing (100.1 vs 103.0 ms GPU).

### Experiments at 100k (b100k, dpr 2, 120 Hz), by turning draws off inside the page (GL wrapper) or changing the pixel ratio
| experiment | rotate draw p50 ms (fps) | GPU p50 ms | note |
|---|---|---|---|
| base | 100 (10.9) | 100.7 | |
| outline pass off | 50 (21) | 44.5 | the outline shell re-draws every atom and bond: 55% of the GPU time |
| atoms not drawn | 16.7 (60) | 10.0 | spheres are about 90% of the frame; bonds, polyhedra, triad are 10 ms |
| bonds not drawn | 66.7 (15.5) | 69.5 | bonds (116k cylinders, 96 triangles each) are about 30 ms |
| pixel ratio 1 (canvas 1280x800) | 83 (12.9) | 83.8 | 17% less: the cost is vertex and triangle count, not fill |
| pixel ratio 1 and outline off | 33 (25.8) | 38.8 | |
| hover picking off | no change possible: there is no hover picking | | the only raycast is a click, see below |
Same experiments elsewhere: apoferritin 37 fps -> 59 fps with outlines off (GPU 27.5 -> 12.9 ms); b200k 6.3 -> 10.6 fps with
outlines off (GPU 187 -> 87 ms).

### Lag: how far the view trails the pointer
- Drag (rotate, pan): input to the end of the drawing frame's JS (event creation to `drawView` done), p50 / p95 ms:
  10k 9 / 17, apoferritin 14 / 28, 50k 30 / 58, 100k 52 / 100, 200k 100 / 230. Add the frame's GPU time to see it on screen:
  about 60 ms at 10k, 110 ms at 50k, 200 ms at 100k, 380 ms at 200k, since the frame is drawn only after the whole previous
  one finished (the draw interval equals the GPU time).
- Moves are not queued past the frame: the page saw 351-359 of 360 injected moves at every size; the input delay (creation to
  handler) stays 7-8 ms p50 even at 100k, and the last drag event is drawn one frame later (rotate 1-60 ms at 100k, 76-143
  ms at 200k). The main thread is free, so the queue never builds.
- Several moves arrive per frame once frames are slower than the input: events per frame 2 at 10k, 7 at 50k, 12 at 100k (60 Hz
  injection: 8 at 100k). TrackballControls rotates by only the last pair of positions of a frame (`_movePrev` is the event
  before the last, `TrackballControls.js:583`), so the rotation applies a smaller share of the pointer path: 49% at 10k
  (120 Hz injection, 2 per frame), 16% at 50k, 10% at 100k, 5% at 200k. Real hardware mice are aligned to the frame by Chrome
  (one event per frame, coalesced), so this share is an artifact of CDP injection, which Chrome does not coalesce; a real
  device would instead hold 1 event per frame, whose position span is the whole frame. Treat the share as the upper bound of
  a rotation that does not keep up, not as measured user behavior.
- Wheel (zoom) is the worst: the wheel listener is non-passive, so Chrome delivers one wheel event per frame and queues the
  rest. At 120 Hz injection the page received 126 of 360 wheel events at 50k, 104 at 100k and 101 at 200k; input to handler p50 /
  max ms: 10k 18 / 20, apoferritin 50 / 122, 50k 736 / 1,712, 100k 1,500 / 4,800, 200k 3,200 / 10,700. A 3 s zoom burst is still being
  applied 5-11 s after it ended at 100-200k atoms. This is the one place where moves really are queued and replayed.
- A click pick (raycast over every instance, once on release): 2-21 ms at 10k and apoferritin, 16-45 ms at 100k, 32-68 ms at
  200k. Not a per-move cost today, but it would be one on every move if hover picking were added.

### Reading
The cause is (c), per-frame GPU draw cost, not (a) or (b) except for wheel. Main-thread work per move and per frame is under
1.5 ms, there is no hover raycast and no React work during a drag. Drawing 2,208-triangle spheres, twice (outline, toon), without any level of detail
costs 479 M triangles per frame at 100k atoms, which the Apple GPU takes 100 ms for; the frame rate falls as 1 / atoms from 10k
(60 fps) on, and the camera trails by the frame time plus the rest of the frame in front of it. The outline pass is
55% of it, spheres are about 90% of it, bonds 30%, polyhedra 0, pixel ratio 17%. Wheel zoom adds a queue (a) of
non-passive wheel events that grows with the frame time. Every experiment above is in the page only; none was committed.

## Drag lag: proposed design (lead, for the owner's go)

The measurement says the main thread is idle while dragging (96% at 100k); the cost is the GPU drawing 2,208-triangle
spheres twice (outline shell + toon pass): ~0.2 ms per 1k atoms, so the view stops following at ~33k atoms (37 fps) and
runs 10 fps at 100k. Wheel zoom is the one input that queues: Chrome feeds the non-passive wheel listener one event per
frame, so a 3 s zoom at 100k is still applying 5 s later. Proposal, in order of payoff:

1. **Zoom never replays.** Wheel deltas are summed as they arrive (a passive listener) and applied once per frame. A
   frame that takes long eats the backlog instead of trailing it. (Fixes the 1.6-4.8 s lag at 100k on its own.)
2. **Rotate and pan follow the whole pointer path since the last frame.** The trackball rotates from where the pointer
   was at the last drawn frame to where it is now, not by the last pair of move events, so a slow frame turns the view by
   the full drag instead of a fraction of it.
3. **Lighter drawing while the view moves (drag level 1).** From the first move of a drag or wheel until 150 ms after
   the last: no outline pass, spheres at 16x12 segments (~10x fewer triangles), bonds at 8 sides. On release the full
   drawing comes back in one frame. Estimated 100k: ~100 ms -> ~20-25 ms per frame.
4. **Step down when it still can't keep up (drag level 2).** If level 1 frames take more than 50 ms for 5 frames in a
   row, the drag drops further: pixel ratio 1 and 10x8 spheres. The level a structure needed is remembered for its next
   drags, so the second drag starts light. Nothing is skipped outright: every frame is drawn, just simpler.
5. **Later (not in this step):** sphere impostors (one quad per atom, shaded in the fragment shader) would make full
   quality cheap at any size, but the toon and outline shading must be redone for them; worth its own design.

docs/ui.md gets a section "Interaction while dragging" with rules 1-4 once the owner agrees. The picking raycast stays
on click only (no hover), as now.
- 2026-11-30: correction from the owner (via the release-1 lead): the lag they meant is scrubbing the player bar's slider
  on a large trajectory, not rotating the view. The camera-drag measurement and design stay, waiting for the owner's go.
  A scrub measurement runs the same way (r2-scrub-measure). Likely design: seek to the latest slider position once per
  frame, never replay; light drawing during a scrub as for a camera drag; at-rest work (details card, readout) deferred
  until the scrub pauses. Both designs go to the owner together.
- 2026-11-30: parity merged (908ee13b): ~70 reader edge cases across ASE, fastatoms and the page (pbc R25 was untested
  before), ~600 render-geometry cases (dashes, dots, splits, arrows agree to 1e-7 A). Mismatches: (1) the page's POSCAR
  read fails on lone-CR line ends (fastatoms wasm vasp parser) — fixed on the page by a length-preserving CR -> LF before
  the read (r2-lone-cr); the root fix belongs upstream in fastatoms' vasp reader (for the upstream ledger);
  (2) ASE's CIF read gives no atoms on lone-CR line ends — ASE is the fallback reader, kept as a strict xfail.
- 2026-11-30: owner approved ("yes", via the release-1 lead): an entanglement audit and a refactor plan are release 2's
  next step. New feature work (camera drag, scrub, export window) pauses until the owner has seen the plan; in-flight
  work (drift 6, the scrub measurement) finishes and merges. Audit, read-only, three Sonnet agents: (1) change coupling,
  hub files, merge conflicts, context cost per release-1 fix; (2) import graph, cross-layer parameters, shared state,
  multiple notions of one concept; (3) duplication inventory, the one-compiler question, tests keyed on UI text, the
  committed built viewer. Reports in the side-session notes folder; the plan becomes a decision document for the owner
  plus docs/architecture.md.

## Refactor plan: the owner's decision document (lead, 2026-11-30)

**What the audit measured** (three read-only reports, re-runnable scripts, side-session notes folder):
- A release-1 audit fix changed a median 44 lines in 3 files across 3 layers, but needed about 50k tokens read first
  (p90 115k, max 171k): ~87 lines read per line changed. The worst threaded one value (the periodic axes) through 8
  files for 62 lines.
- 65 of the last 150 merges conflicted; 53 of them in the committed built viewer, 32 *only* there. The built viewer is
  touched by 579 of 1,572 commits and is ~41 MB of the 100 MB pack.
- The test registry `web/test/compile-entry.ts` (2,621 lines) is in 144 commits, 27% of the audit fixes, and the most
  conflicted source file (11 merges).
- 69% of files that change together cross layers; the reader → worker → bake → player path is one 17-29 file cluster
  with no seam.
- The periodic axes exist in 7 shapes across 31 files and take 7 hops; `openTrajectory` takes 9 parameters; 19
  functions take 7+. Atom identity has 7 forms and 6 hand-written conversions; "atoms shown" has 11 notions.
- 132 module-level mutable values in web/src; the playback singleton is read in 10 files, a style-panel module included.
- Docs: ~120k tokens in all; motion.md (31k) is ~80% dated decision logs; half the fixes needed a doc read first.
- Python/TS twins: config changed on both sides in 28 commits, pipeline 21; they have already diverged (residues,
  labeler, auto-detection, keep centered).
- Browser tests: ~60 copy strings, 165 Tweakpane-internal class selectors, a row-finding helper pasted 22 times; 24% of
  UI commits also edit a browser test.

**Candidates, in the proposed order.** Payoff from the numbers above; cost in agent-days; each step lands green on its own.

| # | Step | Payoff | Cost | Risk |
|---|---|---|---|---|
| 1 | Stop committing the built viewer: gitignore it, build in `worktree-setup.sh`, `check.sh`, the site scripts and a wheel build hook | removes the cause of 53/150 conflicts and every "viewer: rebuild" commit | 0.5 | low: wheels then need node to build |
| 2 | Split the test registry: one test entry per area, built on demand by `ts_bundle.py` | the top source hub and conflict file goes | 1 | low |
| 3 | Docs by area: a short README per area (what it owns, its rules, its tests); motion.md, ui.md and the trajectory design keep rules only, dated logs move to an archive; `architecture.md` is the entry map | an agent reads ~5k instead of ~30-50k tokens before a fix | 1 (lead writes) | low |
| 4 | Layering enforced: `test_import_boundaries.py` extended to web/src with the layer table; the 11 upward value imports fixed; `compile/` split into `compile/` (static) and `motion-compile/` | the viewer core untangles; violations fail a test | 1.5 | low-medium |
| 5 | Context objects: `ReadContext` (periodic, kept, forest, …) built once on the page and passed whole through OpenRequest, worker, coordinator and parse workers; `DisplayBox` (cell, periodic, eps, box) through the compile; one frame-1 compile call returning scene + molecules + centering + outside atoms (today three calls each re-running `baseSitesOf`) | a new per-read value is 1-2 edits, not 8 files; signatures shrink | 2 | medium (the hottest path) |
| 6 | One atom-identity module: file index ↔ kept index ↔ point id ↔ ref, one place, used by the bake, refs, labels.file and the panel | the 6 hand-written conversions go | 1 | medium |
| 7 | The bake's last three re-implemented rules call the static ones (rule window choice, window edges = `axisRange`, the ghost set) | the differential test then guards shared code, not two copies | 1 | low (the test is in place) |
| 8 | One owner per state: playback read through an interface the panels get, not the singleton; the loader's intent flags replaced by explicit user-change events | fewer cross-area reads | 1.5 | medium (UI behavior) |
| 9 | Stable test IDs: `data-testid` on every row and control the tests touch; one shared row helper | renames stop breaking tests | 1.5 | low, broad churn |
| 10 | One compiler (see below) | ~5,950 Python lines and the numpy/scipy/ase/pydantic stack go; no twin edits | 5+ | high |

**The one-compiler question.** Python's compile serves `gemmy compile`, `gemmy serve` and the tests; Blender, `gemmy
render`, `gemmy view` and the hosted site never call it. The page's TS compile runs on every style edit and for
trajectories, so "Python only" would mean no live recompile and no static site (or Pyodide with numpy/scipy/ASE in the
browser): not viable. "TS only" means `gemmy compile` runs the TS compile in node (already done by the tests'
`ts_bundle.py`), Blender keeps reading scene.json, and the Python compile, config validation, readers and scanner
(~5,950 lines, plus ~5.7k test lines) go; ~6.4k lines of parity tests become golden tests. Costs: node becomes a
runtime need of the CLI; ASE-only formats and the labeler hook are lost unless ported; no second implementation catches
TS regressions (the goldens must). Proposed order if chosen: after steps 1-9, in stages — a node `compile` entry
producing scene.json checked against the Python goldens; `gemmy compile` calls it; then the Python compile, readers and
scanner are deleted with their parity tests.

**Questions for the owner (one decision):**
1. Steps 1-9 in this order? (Each is small and lands on its own; 1-3 can run in parallel.)
2. The one compiler: TS only (recommended), keep both twins, or decide later?
3. If TS only: is node acceptable as a requirement of `gemmy compile` and of building the wheel?
4. Docs: move the dated decision logs out of motion.md, ui.md and the trajectory design into an archive?

Also queued behind release 1 landing on main: the review of release 1's ~45 audit fixes for disentangling (A2.6
periodic threading → step 5; A4.11 two-rule windows → done in drift 2; A5.6/A5.8 loader flags → step 8; A2.5, A4.10,
A5.12 behavior choices → owner questions), folded into these steps.

## Scrub lag: measurement (2026-12-01)

Measurement only, no product code changed (the unminified viewer used for the CPU profile was built into a scratch folder with
`build.mjs`'s minify turned off). Same machine and Chrome as the drag measurement: Mac, headless Chrome 158, ANGLE Metal
(Apple M6), 1280x800 at device pixel ratio 2. Trajectories are SrTiO3 supercells with a thermal random walk wrapped into the
cell (extxyz plus a config with Ti-O bonds; the "poly" ones add TiO6 polyhedra), dropped on the hosted viewer. FLuc is the real
`fluc.xtc` (2,835 atoms, 10,002 frames) with `em_protein.pdb`, never committed. Each run waits for the whole file and the bake,
then presses the slider's thumb and moves across the bar for 3 s at 120 Hz (CDP `Input.dispatchMouseEvent`), left to right and
back, then once more under the CPU profiler (200 us). Seek and React-commit counts come from wrapping `playback.seek` and a
React devtools-hook stub in the page (not committed). 250k atoms is not possible: the page refuses a display box above
MAX_BOX_SITES = 200,000 sites, and 196,520 atoms make 200,006 on a periodic cell; the largest size is 179,685 atoms. Frame
counts: 11k x 300, 50k x 200, 100k x 100, 180k x 100 (a text trajectory of 180k atoms is 0.5 GB per 100 frames).

### The seek path, in code
1. The slider is Radix: `onValueChange={([t]) => playback.seek(t)}` (`react/player-bar.tsx:203`), once per slider value change,
   that is per pointer move that moves the thumb. `onPointerDown` pauses (`:204`).
2. `seek` (`playback/model.ts:277-281`) only writes the signal `t` (clamped to the hold limit). There is no queue: a later write
   replaces an earlier one, so a seek means "set the latest time". The slider and the readout re-render in React on `t`
   (`useSignal`, `player-bar.tsx:179,246`), about 2 commits per seek.
3. The drawing is not in the seek. Each animation frame `frame()` runs `presentFrame()` (`render/loop.ts:122`,
   `playback/presenter.ts:51`): it reads `playback.t.peek()`, and `movePoints` (`presenter.ts:81`) calls `drawHead`
   (`ui/trajectory-motion.ts:51`) when the frame or share changed. Then `drawView()` renders if dirty.
4. `drawHead`, all synchronous in that rAF task: `scenePositions` (`render/motion-frame.ts:295`: every moved point from the
   frame's fractions, the wander/image shift and the lerped cell, `motion-compile/motion.ts:111 pointPositions`), `cellAt`,
   `MotionFrame.update` (`motion-frame.ts:104`: a matrix for every atom and bond instance, hidden by the alive runs; then every
   polyhedron's corners, normals and edges), `applyMotion` (`render/animate.ts:26`: copies each group's matrices into the
   instanced mesh, sets `boundingSphere = null`, and for polyhedra calls `computeBoundingSphere()` twice, `animate.ts:38,40`).
5. Back in the presenter: the readout gate, and `describe` for the details card when the frame changed
   (`presenter.ts:103-112`).
6. `drawView` (`loop.ts:126`): `renderer.render`. three then recomputes each instanced mesh's bounding sphere (it was nulled):
   `projectObject` -> `computeBoundingSphere`, a loop over every instance.

### What a scrub does, in numbers
Seeks, pointer events and React: a seek is called once per pointer event that reaches the page (355 moves, 355 seeks). At 50k atoms
and up Chrome delivers one or two moves per frame, so at most 2 seeks per drawn frame (9 at 11k, where frames are short); an
older seek's value is overwritten, so nothing queues and nothing replays. A seek call itself takes 0.003 ms. React costs 0.2-0.5 ms
per drawn frame at every size, about 2 commits per move (slider and readout), no growth with atoms.

| trajectory | atoms | frame interval p50 / p95 / max ms (fps) | GPU draw ms p50 | CPU prep per frame (drawHead) ms | seek to drawn frame p50 / p95 ms | last pointer event to drawn frame ms |
|---|---|---|---|---|---|---|
| FLuc | 2,835 x 10,002 | 16.7 / 16.7 / 33 (60) | 6.0 | 0.6 | 2.2 / 4 | 13 |
| 11k poly x 300 | 10,985 | 16.7 / 33 / 67 (55-59) | 17 | 3.7 | 6-7 / 13-16 | 8-11 |
| 50k bonds x 200 | 53,240 | 66.7 / 66.8 / 84-117 (17) | 61-63 | 11.3 | 61-62 / 62-68 | 96 |
| 100k bonds x 100 | 98,415 | 100 / 117 / 117 (10) | 105 | 21.5 | 105 / 110 | 124-193 |
| 100k poly x 100 | 98,415 | 100 / 117 / 117-217 (10) | 104 | 31.3 | 103 / 106-111 | 150-163 |
| 180k bonds x 100 | 179,685 | 183 / 183-383 / 383 (6) | 181-185 | 39.1 | 179-184 / 183-378 | 328-353 |
| 180k poly x 100 | 179,685 | 183 / 200 / 200 (6) | 182-183 | 61.0 | 182 / 192 | 292-362 |

(50k poly is within 1-2 ms of 50k bonds: 17 ms CPU prep, 61 ms GPU.) From 50k atoms on, the frame interval equals the GPU draw
time rounded up to the 60 Hz step. The thumb and the structure trail the pointer by about one frame interval, and the last
pointer position is on screen about two frame intervals later (the next tick prepares and submits it, the GPU finishes it one
frame after).

### CPU preparation of one seeked frame, by part (ms per drawn frame, CPU profile)
| part | 11k | 50k | 100k bonds | 100k poly | 180k bonds | 180k poly |
|---|---|---|---|---|---|---|
| positions: `scenePositions` (wander/images, centroids) | 0.2 | 0.7 | 1.4 | 1.4 | 2.6 | 3.2 |
| `MotionFrame.update`: instance matrices + alive-run visibility (inlined, not separable) | 1.7 | 9.8 | 18.6 | 24.1 incl. polys | 33.7 | 47.0 incl. polys |
| of it: polyhedron corners, normals, edges | 0.6 | 0 | 0 | 2.2 | 0 | 4.2 |
| `applyMotion` copy into instance and polyhedron buffers | 0.6 | 0.2 | 0.4 | 5.0 | 1.0 | 8.8 |
| polyhedron `computeBoundingSphere` x2 in `applyMotion` | 1.4 | 0 | 0 | 4.0 | 0 | 7.5 |
| details card / readout refresh (`describe`; with an atom picked it would be more) | 0.2 | 0 | 0 | 2.5 | 0 | 4.7 |
| React render and commit of the bar | 0.4 | 0.2 | 0.3 | 0.4 | 0.3 | 0.5 |
| whole `drawHead` | 3.7 | 11.3 | 21.5 | 31.3 | 39.1 | 61.0 |
| in the render: three recomputing the instanced meshes' bounding spheres (`projectObject`) | 0.2 | 4.4 | 7.9 | 7.9 | 14.4 | 14.4 |
| in the render: blocked in `bufferSubData` waiting for the GPU | 0 | ~40 | ~70 | 61 | ~110 | 86 |

(The bounding-sphere row of the render is `computeBoundingSphere` seen under `projectObject`; for the bonds-only sizes the
number is the profile's total for that function, which is all render-side there.)

CPU preparation is linear in the number of instances: about 0.2 ms per 1k atoms for bonds only, 0.3 with polyhedra. What grows is
`MotionFrame.update` (86-92% for bonds, 77% with polyhedra), then the polyhedron buffer copy and bounding spheres. The
wander/images lookup is a cheap per-point read (3-6% of the prep); the alive-run test is inside the update loop. The React and
card parts do not grow with atoms.

### Does preparing one frame exceed a budget?
- 16 ms: bonds-only from about 70k atoms (22 ms at 100k, 39 ms at 180k; 11 ms at 50k); with polyhedra from about 50k (17 ms at 50k,
  31 ms at 100k, 61 ms at 180k). 33 ms: bonds-only at 180k (39 ms), polyhedra at 100k (31-33 ms, a few frames over) and 180k (61 ms).
  FLuc and the 11k case stay under 4 ms.
- What makes it exceed: `MotionFrame.update` (the per-instance matrix writes and the alive-run test) first; with polyhedra also
  `applyMotion`'s copy, the two `computeBoundingSphere` calls and the card refresh. The GPU draw is 105 ms at 100k and 183 ms at 180k,
  3 to 5 times the preparation, so the preparation does not set the frame time today: while frame n is on the GPU the page prepares
  frame n+1 (22-61 ms), then blocks in `bufferSubData` until the GPU is free. It will set it once the GPU draw is made cheap (the
  camera-drag design): the preparation is then the floor, 22-31 ms at 100k.
- It runs synchronously in one task, the rAF callback (`frame()` -> `presentFrame()` -> `drawHead`), so it cannot be interrupted
  today; the points and buffers are written in full before the render, so a half-written frame is never shown. The draw calls
  cannot be aborted once submitted; the preparation can only be stopped between pieces.
- Natural slice points, in run order: the per-point loop of `placeMovedPoints` (`motion-frame.ts:308`, 1-3 ms at 100k-180k, not
  worth cutting); the instance loop of `MotionFrame.update` (`motion-frame.ts:105-109`; `p.group` and `p.slot` give disjoint
  ranges, so chunks of a few thousand instances can run in turn); the polyhedron loop (`:111`); `applyMotion`'s per-group copies
  (`animate.ts:27,34`). A chunk would check whether `playback.t` has moved on since the seek it prepares and drop the rest. The
  buffers are the live upload source, so a dropped frame leaves a mix of two frames: it needs a second set of matrices (double
  buffer) written by the slices and swapped when complete. Two cuts need no slicing: do not null `boundingSphere` every frame
  (three's loop over every instance, 4-14 ms from 50k to 180k), and compute the polyhedron bounding spheres only when the head
  stops.

### Bake and FLuc
- Scrubbing during the bake (100k poly, started as soon as the last frame had arrived): the bake swapped the scene in during the
  first sweep, one frame took 200 ms (the swap), then the same rates as after the bake. The bake landed 0.6-5 s after the last
  frame (11k 0.6 s, 50k 1.2, 100k 1.6-2.5, 180k 3.1-5.1 s).
- FLuc, a real 10k-frame run on a small structure, scrubs at 60 fps with 0.6 ms of CPU preparation and 6 ms of GPU draw: the lag
  the owner saw is a large-structure effect, not a long-trajectory one. It loads in 33 s here (read plus compile), the bake lands
  1.1 s later. Side finding: `fluc.xtc` dropped as an in-memory `File` (built from a fetch in the test page) failed with "could not
  read XTC header ... I/O error" at frame 75, while the same file given through the file input (`DOM.setFileInputFiles`, a
  disk-backed `File`) read all 10,002 frames. Not investigated further; it may only affect a `File` built in memory.

### Reading
The scrub lag at 50k atoms and up is the GPU draw, as for the camera drag (61 ms at 50k, 105 at 100k, 183 at 180k; 5-6 fps at
180k), not the seek: seeks do not queue, there is one per pointer event and the latest value wins, React costs 0.2-0.5 ms a frame,
and the CPU preparation of a frame (4 ms at 11k, 11-17 ms at 50k, 22-31 ms at 100k, 39-61 ms at 180k) hides behind the GPU while
the GPU is the slower one. The CPU part grows with atoms (the matrix and polyhedron buffer writes) and becomes the limit once the
draw is cheap: at 100k it already exceeds 16 ms, at 180k with polyhedra it exceeds 33 ms.

## Scrub lag: proposed design (lead, for the owner's go, with the camera-drag design)

The scrub measurement says the same thing as the camera drag: from 50k atoms the frame interval is the GPU draw (61 ms
at 50k, 105 ms at 100k, 183 ms at 180k), the seek is already latest-value-only (no queue, no replay), and React and the
card are negligible. The CPU preparation of a frame (22-31 ms at 100k) is hidden behind the GPU today and becomes the
floor once the draw is cheap. So one design serves both:

1. **One "view in motion" quality level** for camera drags, wheel zoom and scrubbing alike (the camera-drag design's
   items 3-4: no outline, low-poly spheres and bonds, step-down when frames stay over budget, full quality ~150 ms after
   the last move or slider change).
2. **Two cheap cuts in the frame preparation:** stop nulling every mesh's bounding sphere each frame (the scene's
   bounds are known; 4-14 ms at 50k-180k), and compute polyhedron bounding spheres and the details card only when the
   play head rests (up to 12 ms with polyhedra).
3. **Then the CPU floor:** `MotionFrame.update` writes a full 4x4 matrix per instance per frame; atoms only move, so a
   per-instance position attribute (scale and color fixed) would cut that loop and its upload several-fold. Measure
   after 1-2 before deciding.
4. **No slicing or abort for now.** A half-prepared frame is never shown (buffers are written whole before the draw),
   and the draw can't be aborted; slicing pays only once 1-3 have made the GPU cheap and the CPU prep still exceeds the
   budget. Revisit with numbers then.

Side finding to check later: an XTC dropped as an in-memory File (built from a fetch) failed at frame 75 with an XTC
header I/O error, while the same file from disk read all 10,002 frames.
- 2026-12-01: step 3 merged (docs by area). Reads before a fix: trajectory 54k -> 16k tokens, player bar 55k -> 11k,
  style panel 23k -> 7-9k; compile, reader and render +1-1.5k (new READMEs). Docs found contradicting code (follow-ups):
  motion.md §11.9-11.10 pool and window contracts still describe the pre-clean layout (pool-read.ts, frame-index.ts) and
  need a check against read-job/coordinator; compile/hull-cache.ts is imported only by tests (dead in the product; step 4
  removes or wires it); web/README says plain TS never imports React, but ui/panels.ts does (a step-4 layer violation).

## State at the pause (2026-12-01, owner: release 1 first, token budget)

**Merged on release-2** (tip 6d234849 plus this note): R17 molecule-aware unwrap (item 1); Keep centered and the
molecule defaults with D5 (item 2); differential tests, and every bake/static drift fixed: 1-3 (per-rule ranges,
completion), 5 (polyhedra on any shown center), 6 (outside atoms), with 4 tested as the edge rule (item 3); parallel
pytest; kept atoms in pass 1; Python/TS parity for reader edges and render geometry; lone-CR fix; motion-plan eb66840a
(release 1's audit fixes); the three browser fixes; refactor step 3 (docs by area). Last full desktop check
(r2-browser-fixes, before step 3's docs): main 5,082 passed, browser 221 passed, 0 failed.

**In flight, paused** (each agent commits its current step and stops):
- refactor step 1, branch `r2-step1-unbuilt`, one commit 9d6d7a17 (built viewer untracked and gitignored; built by
  worktree-setup.sh, check.sh, build_site.sh, and a setup.py build_py/sdist hook; tests marked `viewer` build it once
  under a flock). Mac: 5,078 passed. Desktop: non-browser passed; the browser phase showed one failure partway, not yet
  identified (log /private/tmp/claude-501/r2s1-remote.log). Before merging: find that failure (step 1's or already on
  release-2), and review the setup.py hook (editable installs skip the build).
- refactor step 2, branch `r2-step2-entries` (one test entry per area): some areas moved; merge release-2 into it
  (passOneForTest is new in compile-entry.ts), finish the rest, check, merge.

**Next, in order (D6, D7):** finish steps 1-2 (step 1 with the installed-wheel smoke test); a full desktop check of
release-2; step 3c, the verified bug sweep (the three state-corrupting bugs first); steps 4-7 (7 with the CompilePlan
and stable rule ids); step 8 (TabSession); step 8b (runtime: one worker level, settled close, transferred contiguous
batches, frame 1 read once, bounded FrameStore, capped binary lanes); step 9; then 10 (TS as the one compiler, staged); the review of release 1's audit fixes once release 1 is on main, folded into those steps; then
merge release-2 onto the new main. Waiting on the owner: go/no-go for the camera-drag and scrub designs (one "view in
motion" quality level). Later checks: motion.md §11.9-11.10 against the clean read layout; the in-memory-File XTC read
failing at frame 75; ASE's lone-CR CIF; the upstream fastatoms vasp lone-CR fix.

## Gemini redesign review (lead, 2026-12-01)

Gemini's report (`/tmp/gemmy-motion-plan-redesign.md`, multi-agent: Codex plus four subagents) audits release 1's
`motion-plan` at 14b92832. It never saw release-2, so part of what it finds is already fixed here. Its claims are
unverified against release-2 until tested.

**Where it agrees with this plan** (same diagnosis, often the same numbers):
- *The root cause.* The bake is built downstream of a cropped, flattened frame-1 scene and re-derives the static
  compile's rules, so the two drift apart. Our audit and items 3/3b say the same.
- *Hygiene.* Stop committing the built viewer (step 1). Archive the diary docs (step 3, done). Split
  `compile-entry.ts` (step 2). Enforce the import DAG across web/src (step 4). Fewer threaded values (step 5).
  One session owner (step 8).
- *The target shape.* Its "CompilePlan" (an all-atom plan with stable rule ids that both the static compile and the
  bake evaluate) is our steps 5 + 7 with drift 6's outside atoms, stated as one interface.

**Already fixed on release-2** (its Failure 1, in essence):
- Cropped atoms entering the window later are shown and bonded (drift 6).
- Merged rule windows and the first-formed style lock are gone; there are per-(pair, rule) ranges (drifts 1-2).
- `complete` is honored (drift 3).
- Polyhedra center on wandering images and leave with their center (drift 5).
- Its "3-way differential gate" exists as two halves: the bake vs the static TS compile (differential tests, all
  84 periodic cases equal) and Python vs TS (golden and parity tests).

**What it misses:**
- *The molecule-aware unwrap.* R17 was the actual cause of the stretched rings: a per-atom minimum image tore molecules
  when frames are far apart (chignolin: 58 A bonds before, 1.66 A after).
- *Keep centered, D5 (residues mean a molecule), and the defaults by structure kind.*
- *The one-compiler decision (D6: TS only, staged).* Its plan keeps three implementations and only gates them. Under
  TS-only, its "move the scanner into fastatoms C++ so Python and TS share it" is unnecessary: the Python scanner goes.
- *Measured scrub costs.* It blames React re-renders and the card per tick. Our measurement: React is 0.2-0.5 ms per
  frame, the card at most 4.7 ms, and the GPU draw dominates from 50k atoms. Its slider decoupling is cheap but not
  the fix.

**New findings worth taking.** None are verified on release-2; each needs a failing test first:
- Bake:
  - `wholeRunSteps` builds its MaterialTable without `scene.materials` (`_1` variant collision).
  - `complete: "polyhedra"` with both ligand and partner outside turns `[]` into "never alive" (agent A noted the same
    gap).
  - Hidden polyhedron centers are skipped by the scans.
  - Omitted non-periodic axes default to [0, 1] in the motion scans, while `axisRange` exempts them (step 7 makes
    them call `axisRange`).
  - `kindCount²` Float64 tables can grow without limit.
  - The Float32 page base loses precision for atoms diffused far from frame 1.
- Runtime:
  - `WorkerPool.close()` leaves pending promises unsettled, so a Stop mid-batch can hang the read.
  - A nested bake worker that fails after "ready" keeps receiving batches.
  - Frame 1 is read 3-4 times per load.
  - Gzip batches are cloned, not transferred.
  - Thousands of ArrayBuffers are transferred per batch.
  - The FrameStore has no limit.
- Session and UI:
  - Editing `cell.periodic` mid-trajectory mixes the old unwrapped frames with the new periodicity (it calls this P0).
  - Inspector readout race with picking.
  - A stale session's late error stops the new tab's trajectory.
  - Live reload stamps its version before the fetch succeeds.
  - `stopWatching` lets compiles bleed across tabs.
  - `shapes-nodes` lacks `isFirstOfPair`.
  - `styleTargetOf` guesses rules from 3-decimal length strings.
  - The Tweakpane `folds` map leaks across tabs.
- Readers:
  - `structure/grammar.ts` still exists, with weaker regexes than `scan/`.
  - A `masses` vs `mass` key lookup.
  - Python/TS scanner divergence despite the "1:1 mirror" claim.
- Session design: one `TabSession` with explicit states, revisions and impact-classified config edits
  (paint / topology / projection). Projection edits re-read and swap atomically, which fixes the periodicity bug by
  design. This is a better-specified form of our step 8.

**Changes to the release-2 plan:**
1. *New step 3c, a verified bug sweep, before step 4.* A Sonnet agent reproduces each finding above on release-2 with
   a failing test, or marks it stale. The confirmed ones are fixed in the step that owns their files: bake → step 7;
   session/UI → step 8; readers → a reader step; runtime → step 8b. The periodicity-edit bug, the hanging Stop and the
   zombie bake worker are fixed first, as standalone fixes, because they corrupt state or hang.
2. *Step 7 adopts the CompilePlan interface and stable rule ids end to end.* Agent A's per-rule index already exists in
   the bake; carry it to the scene and the style panel, so `styleTargetOf` stops guessing.
3. *Step 8 adopts the TabSession design:* explicit states, revisions, one AbortController per load, and edits
   classified as paint / topology / projection.
4. *New step 8b, the runtime.* One worker level (no nested bake), `close()` that settles everything, transferred
   contiguous batch buffers, frame 1 read once, a bounded FrameStore, and capped binary lanes.
5. *Step 1 gains an installed-wheel smoke test* (`pip install dist/*.whl` outside the repo, serve the viewer), run by
   check.sh `--slow`.
6. *Owner's call, not done by agents:* pruning the ~246 local branches and ~66 worktrees (destructive; a list first).
7. *Not adopted:*
   - extracting orthogonal tracks onto main (moot: release 1 lands whole);
   - the scanner in C++ (superseded by TS-only);
   - React slider decoupling as the scrub fix (measured insignificant; the "view in motion" design stands).
- 2026-12-01: restarted (owner: "go"). Steps 1 and 2 merged (54b00649, 13d26729). Full desktop check of release-2 at
  54b00649 green: main 5,082 passed, viewer built, browser 221 passed, 0 failed (step 1's earlier partial-run failure
  did not recur). Step 3c verification running (two agents: bake/runtime/readers; session/UI).

## Step 3c: verified (session, UI)

Checked on release-2 at 54b00649 against Failure 4 of `/tmp/gemmy-motion-plan-redesign.md` (which audited the older
14b92832; line numbers below are release-2's). Nothing is fixed. All nine claims hold (none is stale); four have tests, in
`tests/test_3c_session.py`, strict xfails named `3c-S<N>`, with the node entry `web/test/entries/session3c.ts`. The loader,
structure-config, picking and Tweakpane modules cannot be imported in node (they build the renderer and DOM at load), so
claims 2, 3, 5, 6 and 9 have a file:line trace and no test. Claims 3, 5, 6 and 9 need a browser test when their step is
done; none is written, because none can be run now (the desktop is busy) and an unrun driver would only guess at the page.

| # | Claim | Verdict | Test | Owner |
|---|---|---|---|---|
| 1 | `cell.periodic` edit mixes old unwrapped frames with a new-periodicity rebake (P0) | holds | `test_a_periodic_edit_reads_the_frames_again_instead_of_rebaking_with_the_new_periodicity` (S1) | fix first, standalone; then step 8 (projection edit) |
| 2 | `scene.motion` is mutated in place and the presenter polls | holds (design, no wrong output shown) | trace | step 8 |
| 3 | pick bumps `picks` before the readout is described | holds | trace; browser test needed | step 8 |
| 4 | a stale `guardedAsync` failure stops the new tab's trajectory | holds | `test_a_late_failure_of_the_old_tab_leaves_the_new_tabs_trajectory_alone` (S4) | step 8 |
| 5 | live reload stamps `servedVersion` early; `LoadStopped` shows a banner | holds (both halves) | trace; browser test needed | step 8 |
| 6 | `stopWatching` flushes a closed tab's compile after notes are cleared | holds | trace; browser test needed | step 8 |
| 7 | `shapes-nodes` lacks `isFirstOfPair` | holds (polyhedra and rings) | two tests (S7) | step 7 (rule ids), step 8 |
| 8 | `styleTargetOf` guesses rules from the length string and by title | holds (both halves) | two tests (S8) | step 7 (stable rule ids) |
| 9 | Tweakpane `folds` map is global and leaks across tabs | holds | trace; browser test needed | step 8 |

**1. Periodicity edit (P0).** The release 1 fix (6a24ae2a) makes the read unwrap the axes the config makes periodic:
`trajectory-load.ts:91` passes `config.cell.periodic` to the worker's `read`. An edit does not read again.
`structure-config.ts:90-96` calls `sceneRecompiled`, which sets the new `current.config` and rules
(`trajectory-bake.ts:166-180`) and keeps `current.read.frames` (only `setFrameShifts` touches them, line 172). The rule
sets differ in `pbc`, so `canRetune` is false (`sameExceptTuning`, baked.ts:67-71) and `rebake` runs (line 221), posting
a `rebake` open with `current.config.cell.periodic` (line 247) and `onFrames: () => undefined` (line 238): the pairs are
baked on frames unwrapped with the new periodicity, and the whole-run scans (`wanderHitsOf`, `showWholeRun`) read the held
frames, unwrapped with the old one. The test turns z off for an atom that crosses the z face: the page holds z = 1.05 for
frame 2, a read with the new periodicity gives 0.05, and the page posts a `rebake` with `[true, true, false]` while keeping
the frames. A fix may re-read (mode `read`, frames replaced) or hold the old periodicity; the test accepts only a read.

**2. In-place `scene.motion`.** `trajectory-motion.ts:91` sets `scene.motion = motion`, `trajectory-session.ts:164` sets
it to null; `loaded` is not notified. `presenter.ts:52` calls `attach()` on every tick and `versionOf` (lines 116-121)
compares `scene.motion !== motionSeen` to notice. It works; the cost is the polling and the second sink. Step 8's
snapshot removes it.

**3. Pick against Inspector.** `picking.ts:258` bumps `picks` on pointerup. `readout` is set only by `describe`, called from
`presenter.ts:112` in the next frame tick. `inspector.tsx:43-53` runs on the bump (`useSignal` is a
`useSyncExternalStore`, flushed in the same task) and reads `readout.peek()` at line 48, before that tick: the folder it
reveals is the previous selection's, or none on a first pick. A browser test would pick two different objects with the dock
open and compare the revealed folder.

**4. Late `guardedAsync`.** `guardedAsync` (trajectory-session.ts:194-199) calls `failTrajectory` (171-174), which calls
`stopTrajectory`, which ends the module's current `session` (155-167) and sets a banner, whatever session the failing build
belonged to. The test starts a build for tab A, shows tab B (stop, then a new session), then fails A's build: B's session
is gone and the banner names a.xyz.

**5. Live reload.** Stamp: `loader.ts:126-128` sets `servedVersion` before `fetchLive()` (line 129). When that fetch
throws, `reloadLive` (loader.ts:343-346) returns early for every later status with the same version, so a transient failure
is never retried until the version moves. (The comment at line 124 states why the stamp is early, for a status that
arrives during the load; the failure path was not considered.) Banner: `reloadLive` calls `loadSource` at line 351, whose
`stopIfStale` (attempts.ts:51-52) throws `LoadStopped` when the tab is closed or shown again meanwhile; nothing catches it
and `live.ts:57-59` shows "The live scene could not be reloaded" with the error text.

**6. `stopWatching` bleed.** `showCurrent` clears the note at `loader.ts:208`; the tab's scene then loads, and
`showLoaded` calls `showModel` (loader.ts:261), whose first line is `stopWatching()` (structure-config.ts:23). For a tab
left with a change not yet compiled, that closure compiles it (lines 104-115, `compileLatest`) and calls `note` for a
failure (line 74) or compile warnings (line 70), after the clear: the outgoing tab's message appears on the new tab. The
same at `hideModel` (loader.ts:185, 266, 374).

**7. `isFirstOfPair`.** `bonds-nodes.ts:225-227` limits automatic ownership to the first rule of a pair. `shapes-nodes.ts`
builds `change` and `isAutomatic` from the center alone (lines 195, 197) and the ring key alone (271, 273). With two
Mg rules and "Mg" owned, the second shows as automatic and editing it drops "Mg" from the owned set; likewise for two rings
with one name. Both tests assert the second is manual and the first stays owned.

**8. `styleTargetOf`.** Bond: `style-target.ts:34` reads `Number(selection.length)`, the 3-decimal string, and takes the
first rule whose window covers it (`coversLength`). A bond that one rule drew and hysteresis keeps alive past that rule's
window (2.43 A, window up to 2.4) resolves to a later rule. The readout has no rule index, so the test gives it one (`rule`)
and expects the key of that rule; step 7's stable rule ids supply it. Polyhedron: line 67 returns the folder title
(`polyhedronFolderTitle`), while `shapes-nodes.ts` keys folds by `polyhedron:<index>`; the adapter matches either
(`tweakpane-adapter.ts:131`), so two rules with one center and ligands (one title) always reveal the first. The test
expects the index key of the second.

**9. `folds`.** `tweakpane-adapter.ts:95` is a module-level `Map` keyed by `foldKey`, which is `bond:0`, `polyhedron:1` or
a title: not scoped to a tab. Set at lines 136 and 227, read at 226. Opening `bond:0` on one structure tab opens `bond:0`
on every other one. A browser test would open a folder on one tab and read the other's.

**Order for the fixes.** Claim 1 first, as its own commit, before step 4: the read and the rebake must agree on the
periodicity. The rest are step 7 (8) and step 8 (2-7, 9). Each owner deletes its marker with its fix.

## Step 3c: verified (bake, runtime, readers)

Each claim of the Gemini review's list ("New findings worth taking", bake / runtime / readers) checked against
release-2 at 54b00649 (agent, 2026-12-01). A claim that holds has a strict xfail test (`reason="3c-N: ..."`) that fails
today; the step that fixes it removes the marker. Nothing in `src/` or `web/src/` changed. The session and UI claims of the
review are not in 3c. Tests: `tests/test_3c_bake.py`, `test_3c_runtime.py`, `test_3c_readers.py`; their node probes are
`web/test/support/verify-bake.ts` and `verify-runtime.ts`, exported from the topology, trajectory, pool and bake entries.
Claims 2 to 4 run in the differential harness (`tests/diff_cases.py`), which compares "bake, then show frame k" with the
static compile of frame k.

| # | Claim | Verdict | Evidence | Test | Owner |
|---|---|---|---|---|---|
| 1 | `wholeRunSteps` builds its MaterialTable without `scene.materials`, so `_1` variants collide | Holds | `motion-topology.ts:49` `new MaterialTable(config.materials)`; `withMaterials` (l.129) then keeps the scene's entry for an id it has. Two rule colors that round to the same four decimals: frame 1 makes the id for the first, a bond formed later asks for the second in a fresh table, gets the same id, and is drawn in the first's color (probe: `[0.2, 0.5, 0.700003, 1]` expected, `0.7` drawn). The size of the error is the rounding (under 1e-4), so it is a wrong id, not a visible one; the fix is one line (start from `scene.materials`) | `test_a_new_bond_keeps_the_color_of_its_rule_when_a_frame_zero_variant_has_the_same_id` | 7 |
| 2 | `complete: "polyhedra"`, ligand and partner both outside: the partner is never alive (`[]` truthy) | Holds | `motion-topology.ts:189` `insideOn` returns `shown.get(point) ?? []` for an atom point not in the box, `:191` `touching` and `:211` `runs ? normalizeRuns(runs) : null` take `[]` as "alive on no frame". The ligand outside the window is held by the polyhedron, but the bond to its partner pulls on `insideOn(ligand) = []`, so the partner and the bond are never drawn, where the static compile of frame 1 draws both (probe: H and the O-H bond missing on every frame). Not in `motion-topology.ts` only: the successor must keep "held by a polyhedron" as inside for the pull | `test_a_partner_that_complete_polyhedra_pulls_in_beside_a_ligand_outside_the_window_is_drawn` | 7 |
| 3 | Hidden polyhedron centers are skipped by the wander and held scans; their neighbors stay alive for ever | Holds | A hidden center has no atom primitive: `motion-wander.ts:123` scans only points with one (`pointsOfAtoms.has`), and `motion-topology.ts:147-152` `heldBoxAtoms` loops over `scene.primitives.atoms`. With no runs for the center (`motion-polyhedra.ts` `centerRuns === undefined`), its polyhedron keeps only the ligand-set runs and the ligands it touches stay alive on frames the center is outside the window (probe: Fe hidden, cluster leaves the window on frame 1: 4 O and the polyhedron drawn, static draws none; with Fe shown the two agree). The images of a hidden center that wander in make no polyhedron either | `test_a_polyhedron_with_a_hidden_center_leaves_with_the_center` | 7 |
| 4 | An omitted non-periodic axis defaults to [0, 1] in the motion scans, the static `axisRange` exempts it | Holds | `lattice.ts:106` `resolveBox` gives `[0, 1]` to an omitted axis; the scans use it (`motion-images.ts:74`, `motion-box-runs.ts:31`) and `motion-wander.ts:201` (`?? [0, 1]`), where `axisRange` (`lattice.ts:149`) leaves an open axis uncut. Probe: an Fe-O pair at z = 19 A, 21 A, 19 A in a 20 A cell with c open (no periodic axis, and a slab with a b open): the static compile of frame 1 shows both atoms and the bond, the bake shows none. With `box: {c: [-1, 2]}` the two agree | `test_an_open_axis_with_no_box_is_not_cut_on_the_frames[open, slab]` | 7 (step 7 calls `axisRange`) |
| 5 | `kindCount^2` Float64 tables in `bakeRules` grow without bound | Holds | `motion-rules.ts:48,50` two `Float64Array(kindCount * kindCount)` plus `bondRanges` and `linkRanges`, one array per kind pair (`:56-62`), all posted to the worker. Measured (node, one Fe-O rule, distinct labels): 1,000 kinds: 16 MB typed, 2e6 range arrays, 0.15 s; 3,000 kinds: 144 MB typed, 1.8e7 arrays, 1.4 s; 10,000 kinds (not run, it would take 1.6 GB typed and 2e8 arrays, so computed from the formula `16 * k^2` bytes and `2 * k^2` arrays). A file with thousands of distinct (label, element) pairs, such as unique atom labels, hits it; ordinary crystals (tens of kinds) do not | `test_the_rule_tables_of_three_thousand_kinds_stay_small` (typed bytes at 3,000 kinds under 16 MB) | 7 (tables keyed by kind pairs a rule names) |
| 6 | Float32 page frames less frame 1's base lose precision for an atom diffused far | Holds, small | `store.ts:30-35` `pageFrame` subtracts frame 1's whole cells only. Measured error of one coordinate (10 A cell / 20 A cell): 0 cells 2e-8 / 4e-8 A, 100 cells 2e-5 / 4e-5, 1,000 cells 1.7e-4 / 3.5e-4, 10,000 cells 4.1e-3 / 8.2e-3 A. The `store.ts:26` comment's "0.0004 A" holds near frame 1 only. Invisible at 1,000 cells (a screen pixel is far larger); a jitter of the step at 10,000 cells. The threshold of the test (1e-4 A at 1,000 cells, 10 A) is a choice, change it with the fix | `test_a_page_frame_keeps_an_atom_that_diffused_a_thousand_cells_to_a_tenth_of_a_milliangstrom` | 8b, low priority (re-base per batch, or Float64 pages) |
| 7 | `WorkerPool.close()` leaves pending promises unsettled, so a Stop mid-batch hangs the read | Holds as a defect; not reachable today | `pool.ts:108-114` clears `pending` and `queue` without resolving; probe: two requests, `close()`, neither promise settles in 100 ms. But the only callers are `read-job.ts:86` (`stop.onCancel`) and `:97` (`finally`), and `stop.cancel` is called only from `run()`'s catch (`:94`) after `read()` has thrown, so nothing awaits a request then; the page's Stop is `motion-client.ts:173` `worker.terminate()`. It hangs the day a second caller cancels (step 8's AbortController per load) | `test_closing_the_pool_settles_the_requests_in_flight` | 8b (before 8: step 8's abort calls it) |
| 8 | A nested bake worker that fails after "ready" keeps being posted batches | Holds | `bake-sink.ts:170` `NestedBake.failed`: with `ready` it posts one bake-failed and returns; `fallback` stays null and the worker is not terminated, so `send` (l.152) goes on posting. Probe: after the failure three `frames` and a `finish` reach the dead worker (each `frames` first copies the batch with `.slice()`), and a second error event posts a second bake-failed. Wasted copies and a leaked worker, no wrong output | `test_a_bake_worker_that_failed_after_ready_is_not_given_more_batches` | Fix first (D7), small and standalone; 8b removes the nested worker |
| 9 | Frame 1 is read or scanned 3-4 times per load | Holds (traced; no count seam) | Scanned: the page's head scan (`trajectory-head.ts` `structureText`) and the worker's scan (`frame-source.ts` `open()`, `pull()`). Read: `type-resolution.ts:63` (the page; LAMMPS types add `:120` or `:134`), `frame-source.ts:178` (worker `open()`, `readFrameExact`), and again as the first frame of batch 0 (`read-job.ts:119` pushes every ref, frame 1 included; `parse-batch.ts` parses it, with pass 1 on it). So 2 scans and 3 reads, 4 for a LAMMPS file with a type map. No test: the reader has no hook to count at, and counting needs one in `fastatoms.ts` | none | 8b (frame 1 read once, passed on) |
| 10 | Gzip batches are structured-cloned to parse workers, not transferred | Holds | `pool.ts:130` `postMessage(entry.request)` has no transfer list; for a gzip file `frame-source.ts:220` makes `frames.bytes` with `window.slice` (a copy for that batch alone), so it could move. Probe: the pool passes one argument, the buffer is not transferred. A plain file sends a `Blob` slice (cheap), so only gzip pays | `test_a_gzip_batchs_bytes_are_transferred_to_the_parse_worker` | 8b |
| 11 | `structure/grammar.ts` still exists and is imported; weaker regexes than `scan/` | Holds for Properties; stale for the exponent | Imported by `species-text.ts:4`, `fastatoms.ts:20`, `lammps-dump.ts`, `lammps-data.ts`, `read-prep.ts`. `grammar.ts:87` `PROPERTIES` takes one `\S+` word or a double-quoted one, found anywhere in the comment, where `scan/extxyz.ts` `commentValue` reads single quotes, braces and only a top-level key. Probe (extended XYZ with a species column labeled Fe1, Fe2): single-quoted `Properties='species:...'` and a `Properties=` inside another value (`note="see Properties=pos:R:3"`, `note={a:{Properties=pos:R:3}}`) lose the labels (style keys `Fe`, `Fe`), where the plain and double-quoted forms give `Fe1`, `Fe2`. The Fortran `d`/`D` exponent: `grammar.ts:NUMBER` takes `[eE]` only, but the only user is `isPoscarText` (`fastatoms.ts:85`), whose miss falls through to fastatoms' own guess: a blank-titled POSCAR with `1.0d0` reads the same as `1.0e0` (passing test), so there is nothing to fix there but the duplicate | `test_a_species_column_of_a_single_quoted_properties_keys_the_atoms_by_its_labels`, `test_a_properties_word_inside_another_value_is_not_the_properties_key[quoted, nested braces]`; `test_a_fortran_exponent_in_a_blank_titled_poscar_reads_like_an_e_exponent` (passes) | A reader step (the one that deletes `grammar.ts` for `scan/`'s functions) |
| 12 | `fastatoms.ts` overwrites an "X" element by mass; the lookup reads `"masses"` in one place, `"mass"` in another | First half stale (by design); second half holds | `fastatoms.ts:256-262` `withDumpMasses` gives an `X` atom the element its mass names: R13 step 3 says so (the dummy X names no element), and it is the same for an explicit `X` in the element column (passing test). The keys are two arrays: `"mass"` is a dump's column (`:256`), `"masses"` a data file's per-atom masses (`:311`), but the census reads only `"masses"`, so a dump with a mass column has `signature.masses = null` where the elements were read from those masses. The type form and the saved presets (`types.ts:66`) lose the masses for dumps | `test_a_dumps_type_signature_holds_the_masses_of_its_mass_column`; `test_a_dump_with_an_explicit_x_element_takes_its_element_from_the_mass` (passes, by design) | A reader step (low priority; the owner may prefer dumps to carry no masses, then delete the test) |

**Order of the fixes** (from the table): first, standalone and small: 8 (the zombie bake worker). Then step 7 takes 1
to 5 (one MaterialTable from `scene.materials`; "held by a polyhedron" counts as inside; hidden centers get runs; the
motion scans call `axisRange`; kind tables keyed by the pairs a rule names). Step 8b takes 6, 7, 9 and 10, and 7 before
step 8's abort lands. A reader step takes 11 and 12.
Two items of the review's list are not in this table because they are session or UI claims (the TabSession step, 8): the periodicity
edit, the stale error, the live reload stamp, `stopWatching`, `isFirstOfPair`, `styleTargetOf`, the `folds` map and the
inspector race. Also not verified here: "thousands of ArrayBuffers per batch", "the FrameStore has no limit" and "Python
and TS scanner divergence" (the brief did not list them).
- 2026-12-01: fix-first done. 3c-S1 (fff33a11): an edit to the read inputs (periodic axes, kept, forest; compared in
  one place, `sameReadInputs`) restarts the read, the old frames stay on show until the new first batch, then swap in;
  a topology edit still rebakes from the held frames; desktop 0 failed. 3c-7/8 (e5969a25): the pool's close settles
  every request; a failed bake worker is closed once and gets nothing more. Wheel smoke test merged (7b65380a).
  Step 4 (layers, motion-compile split) started alone, as it moves files.
- 2026-12-01: owner "go" on the scrub design. docs/ui.md, Player bar, "Scrubbing a large structure" holds the rules
  (the lead's). Built after step 4 lands, since both touch render/ and playback/. The moving quality is one module the
  camera drag can later share (its own go is still pending).

## Scrub build: Haiku steps (lead's spec, 2026-12-01)

Rules: docs/ui.md, Player bar, "Scrubbing a large structure". Four steps; S1 and S2 run in parallel, S3 and S4 after.

**S1. `web/src/render/moving-quality.ts`** (pure, no three.js; node tests in `tests/test_ts_moving_quality.py`,
entry `web/test/entries/render.ts`):
```ts
export type Quality = "full" | "moving" | "moving-low";
export interface QualityTuning { settleMs: number; slowMs: number; slowFrames: number; fastMs: number }
export const QUALITY_TUNING: QualityTuning = { settleMs: 150, slowMs: 50, slowFrames: 5, fastMs: 16 };
export class MovingQuality {
  constructor(tuning?: QualityTuning);
  structure(key: string): void;          // a new structure: its remembered step-down applies from now
  press(now: number): void;              // slider pressed
  release(now: number): void;            // slider released (counts as a move at `now`)
  moved(now: number): void;              // a seek, a step or a drag
  drawn(now: number, level: Quality): void; // a frame was drawn at `now` in `level`
  level(now: number): Quality;           // the level the next frame draws in
  settlesAt(): number | null;            // when the level returns to full (for one redraw), null if it is full
}
```
- moving while pressed or `now - lastMove < settleMs`; else full.
- A structure moves only once it is known slow: the median of its last 5 full-frame intervals (consecutive full
  frames, at most 500 ms apart, drawn at any time: during moves or while playing) is at least `fastMs`. Until then, and
  for a fast structure always, `level` stays full. Known-slow is remembered per structure key, like the step-down.
  (Amended after S1's first version: the earlier wording measured full frames only while moving, which never happens.)
- While moving, the interval between consecutive moving frames over `slowMs` for `slowFrames` frames in a row steps
  down to moving-low for the rest of the scrub (until full returns) and is remembered for that structure key: its
  next scrub starts at moving-low.
- Playing is not a trigger (nothing calls it then), so playing stays full.

**S2. Apply a level to the stage** (`web/src/render/draw.ts`, `web/src/scene/load.ts`, new `web/src/render/quality-apply.ts`):
- draw.ts: next to `SHAPES`, `MOVING_SHAPES` with spheres 16x12 and cylinders/cones 8 sides, and `LOW_SHAPES` with
  spheres 10x8 and 6 sides (dots unchanged). load.ts sets `mesh.userData.shape` (the shape name) on each instanced
  mesh and its outline shell.
- quality-apply.ts: `applyQuality(drawn: DrawnMeshes, level: Quality, outlinesOn: boolean): void`, idempotent (does
  nothing when the level is unchanged): swaps each instanced mesh's (and its outline shell's) geometry to the level's
  shared geometry for its shape; sets `outlineMaterial.visible = outlinesOn && level === "full"`; sets the renderer's
  pixel ratio to 1 at moving-low, else `min(devicePixelRatio, MAX_PIXEL_RATIO)`, resizing as `render/draw.ts` does;
  sets `document.documentElement.dataset.quality = level`. Geometries are built once per level and shared.
- ui/stage.ts's outline effect calls applyQuality's outline rule instead of setting the material directly, so the
  toggle and the level agree.

**S3. Wire the triggers** (after S1, S2): one `MovingQuality` instance in the stage; `react/player-bar.tsx` slider
`onPointerDown` → `press`, `onPointerUp` → `release`; `playback/model.ts` `seek` and `step` → `moved`
(through a callback the stage passes in, not an import of render from playback); `render/loop.ts` `frame()`: before
`drawView`, `applyQuality(drawn, quality.level(now), outlines.value)`; after it, `quality.drawn(now, level)`; when
`settlesAt()` passes, request one redraw so full quality shows. A new structure calls `structure(key)` with its tab's
key.

**S4. Rest-only work** (after S1): `render/animate.ts` computes the polyhedra's bounding spheres only when the level is
full; `ui/presenter.ts` describes the details card only at full (the readout number stays live), and describes it once
when full returns. Then a browser test (desktop): a synthetic structure large enough to step down, scrubbed, shows
`data-quality` moving during the press and full after release; and the Mac measurement with the scratchpad's
`scrub.mjs` (one Chrome): scrub frame time before and after at 100k and 180k atoms, FLuc unchanged.
- 2026-12-01: scrub and camera moving quality merged (S1-S4, card fix 841461f0, camera 2035fe3e; the rules in docs/ui.md,
  Player bar "Scrubbing a large structure" and "Turning, panning and zooming a large structure"). Full desktop check of
  release-2 at af2291a7 green: main 5,106 passed, browser 231 passed, 0 failed (scrub 5, camera 5 included). Not yet
  measured on the Mac (memory was low while the owner tested). Not built (owner's go pending): zoom without replay,
  rotate along the whole path.

## Refactor step 5: Haiku steps (lead's spec, 2026-12-01; owner: "Go straight to step 5", no token baseline)

Measured before: a trajectory read threads `periodic`, `kept` and `forest` as three positional values through 8 files
(`openTrajectory` takes 9 parameters, `TrajectoryRead`'s input and `Coordinator`'s constructor 3 more each). Each style edit on
a trajectory runs `baseSitesOf` 5 times and `windowOf` twice (`structure-config.ts`: `centeringOf` twice, `compileScene`,
`moleculesOf`, `outsideOf`), and `startTrajectory` takes 8 parameters, 4 of them the frame-1 compile's answers. Three steps:
5a and 5b touch no common file and run in parallel; 5c after both. `DisplayBox` (cell, periodic, eps, box through the
compile's 21 signatures in 7 files) is deferred: it is the static compile's twin of Python, which step 10 rewrites anyway;
decided again after 5c.

**5a. `ReadContext` (read side).** New `web/src/trajectory/read-context.ts` (layer 4, types and one comparison only):
```ts
// What a read of a trajectory file depends on besides the file: built once on the page, passed whole to the worker.
export interface ReadContext {
  readonly options: ReadStructureOptions;
  readonly binary: BinaryOpen | null;
  readonly periodic: [boolean, boolean, boolean];
  readonly kept: number[] | null;
  readonly forest: UnwrapForest;
}
// Whether two reads of the same file give the same frames (today's sameReadInputs: periodic, kept, forest).
export function sameFrames(a: ReadContext, b: ReadContext): boolean;
```
- `OpenRequest` = `{ kind, file, context, bake, mode, cores, hold }`; `openTrajectory(file, context, bake, mode, handlers)`.
- `TrajectoryRead`'s input holds `context` in place of `options`, `periodic`, `kept`, `forest`; `Coordinator`'s constructor
  takes `(first, name, context: Pick<ReadContext, "periodic" | "kept" | "forest">)`. The pool's `BatchRules` and parse
  requests stay as they are (they carry the parse options with frame 1's box, which the read job derives).
- Page: `ReadInputs` and `sameReadInputs` go (`trajectory-session.ts`); `Session.inputs` becomes `Session.context:
  ReadContext`, built where the session starts from the request's options and binary plus kept and forest; `inputsFor`
  and `restartRead` return and take a `ReadContext`.
- Files: `motion/protocol.ts`, `motion/entry.ts`, `scene/motion-client.ts`, `trajectory/read-job.ts`,
  `trajectory/coordinator.ts`, `ui/trajectory-load.ts`, `ui/trajectory-bake.ts`, `ui/trajectory-session.ts`, the new file,
  and the test support that builds reads (`web/test/support/read-pipeline.ts`, `trajectory-read.ts`, entries
  `trajectory.ts`, `binary.ts`). No behavior change: `tests/test_ts_trajectory.py`, `test_ts_binary.py`,
  `test_ts_differential.py` pass unchanged.

**5b. One frame-1 compile call (compile side).** New `web/src/compile/first-frame.ts` (pipeline.ts is 704 lines already):
```ts
// A structure tab's compile: the scene, and for a trajectory the answers its motion needs, from one window.
export interface FirstFrame {
  scene: Scene;
  molecules: Molecules | null;   // as moleculesForScene gives today (frame 1 not centered)
  centering: Centering | null;   // null when not a trajectory or not kept centered
  outside: OutsideAtoms;         // NO_OUTSIDE when not a trajectory
}
export function compileFirstFrame(
  structure: Structure, source: NeighborSource, config: SceneConfig, files: FileSource,
  kept: readonly number[] | null, trajectory: boolean, warnings?: string[],
): FirstFrame;
```
- The labels file is loaded once; the uncentered base sites are built once (molecules and centering both read them);
  `windowOf` runs once with the centering, and the scene and the outside atoms are both made from that one window
  (split `compileStructure` and `outsideAtomsForScene` so each takes a window; they keep their names only if still
  called elsewhere). Results equal today's bit for bit: first add a node test that compares `compileFirstFrame` with the
  four old calls on the compile fixtures and a trajectory fixture with Keep centered and whole molecules, then delete
  `moleculesForScene`, `centeringForScene` and `outsideAtomsForScene` and their registrations; keep the test's fixture
  checks as the frame-1 test.
- `compiler/entry.ts` registers `compileFirstFrame`. Page: `structure-model.ts` gets one `compileModel(model, warnings?,
  neighbors?, config?): FirstFrame` in place of `compileModel`, `centeringOf`, `moleculesOf`, `outsideOf`; its callers
  (`structure-config.ts`, `loader.ts`, `structure-load.ts`) take the four values from that one result and pass them on
  to `startTrajectory` and `sceneRecompiled` unchanged (their signatures are 5c's).
- Files: `compile/first-frame.ts`, `compile/pipeline.ts`, `compile/outside-sites.ts`, `compiler/entry.ts`,
  `ui/structure-model.ts`, `ui/structure-config.ts`, `ui/loader.ts`, `ui/structure-load.ts`, test support and entries
  that call the old functions (`differential.ts`, `topology.ts`, `motion.ts`, `binary.ts`, `support/motion-map.ts`,
  `support/compile-fixture.ts`) and the new test. Python is not touched: the parity tests compare outputs.

**5c. The frame-1 result handed on whole (after 5a and 5b).** `startTrajectory(request, frame: FirstFrame, config,
atomCount, showScene)` and `sceneRecompiled(frame: FirstFrame, config, forestOf)`; `Session` keeps the `FirstFrame` it was
given (`frame`) in place of its separate `firstFrame`, `molecules`, `outside` and `centering` fields (`WholeRun.firstFrame`
stays a `Scene`: the scene it was built for, compared with `session.frame.scene`). Added from 5b's report:
- The model keeps its last good compile: `StructureModel.compiled: FirstFrame`, set by `finishStructure`
  (`structure-load.ts`) and by a recompile that worked (`structure-config.ts`, next to `model.neighbors`). `showLoaded`
  (`loader.ts`) starts the trajectory from `loaded.model.compiled`: no second frame-1 compile on load (5b made one).
- `compileScene` leaves the compiler's registration (`compiler/entry.ts`): no page code calls it.
- `docs/plans/motion.md` lines ~272 and ~276 name `outsideAtomsForScene` and `outsideOf(model, centering)`: they become
  `compileFirstFrame` (`compile/first-frame.ts`) and the frame-1 result's `outside`.
Files: `ui/trajectory-load.ts`, `ui/trajectory-bake.ts`, `ui/trajectory-session.ts`, `ui/loader.ts`,
`ui/structure-config.ts`, `ui/structure-model.ts`, `ui/structure-load.ts`, `compiler/entry.ts`, `docs/plans/motion.md`, and
the tests that build sessions (`web/test/entries/session3c.ts`, `motion.ts`, `support/motion-map.ts`, others by grep).

**5a and 5b, done (2026-12-01).** 5a (`r2-step5a`, merged f3da3d64): `ReadContext` in `trajectory/read-context.ts`;
`openTrajectory` 9 parameters to 5; `BinaryOpen` moved there too (left in protocol.ts it made a type-only cycle). 5b
(`r2-step5b`, merged c8bb8486): `compileFirstFrame` in `compile/first-frame.ts`; a trajectory style edit runs `baseSitesOf`
once (twice with Keep centered or far atoms; was 5) and `windowOf` once (was 2); the equality test became
`tests/test_ts_frame_zero.py`. The first desktop check after 5b failed 2 tests in `test_3c_session.py`: 5a's, its fake
worker typed the open message by hand and read `message.periodic`; fixed by typing it as `MotionMessage` (1b437817).
Lesson for briefs: name every test entry that builds the changed message, found by grep, not only the obvious ones.
Then the full desktop check was green at 475c5b21: main 5,118 passed, browser 231 passed. Left for step 6: with far atoms
and a label file, molecules and centering read the labels by file index on a structure indexed by kept atom (kept as it
was by 5b; a test for it goes with the atom-identity module).

**5c done, step 5 closed (2026-12-01).** `r2-step5c` merged b8372a60: `startTrajectory` and `sceneRecompiled` take the
`FirstFrame` whole; `StructureModel.compiled` holds the last good compile (the model is made with it: `ModelParts`), so a
trajectory load compiles frame 1 once (was twice) and a revisited tab starts from the latest edit; `compileScene` left the
compiler's registration. Full desktop check green at b8372a60: main 5,118 passed, browser 231 passed.

**web/README.md (2026-12-01).** Rewritten by Gemini on `release-2-webdoc` (04c55261; 2,546 to 1,380 words, trajectories
covered, a directory table pointing at area READMEs in place of the file-by-file list). The lead's check against disk
found one real miscount, which traced to the code: `web/test/entries/render.ts` was bundled by both node-test bundlers
(`test_ts_moving_quality.py` used `ts_entry("render")`, five others `viewer_entry("render")`). Fixed on `r2-webdoc-fix`:
the moving-quality test uses `viewer_entry`, and `tests/test_test_entries.py` checks each entry belongs to one bundler,
exists and is used. Owner's rule from this: a doc writer's mistake or failed lookup usually points at an inconsistency in
the code; fix both sides. Queued for step 9: fold `ts_bundle.py` and `viewer_bundle.py` into one bundler (they bundle the
same way and differ only in how a test calls them).

Each step: one Haiku agent in its own worktree, on the Mac only `npm --prefix web run check`, ruff and the named test
files; the lead merges and runs the full desktop check after 5b and after 5c.

## Main merged; tests in random order and in parallel (2026-12-01)

- Release 1 landed on main (f80c6112). Main's 17 commits (the re-audit fixes, the chemfiles vendor rebuild) merged into
  release-2 at fc7ceb09: built viewer files kept deleted, main's test helpers ported to the split entries, main's
  whole-count check laid over 5a's coordinator, main's dump-mass fix in fastatoms.ts.
- Its first desktop check errored all 27 trajectory browser tests ("the player to leave loading"). Cause: a race in the
  test hook's read hold. `motion/entry.ts` made the hold gate after two awaits, so a "release" sent while the worker was
  still starting was dropped and the read waited forever; only on a loaded machine. Fixed by making the gate before the
  first await. Test-only path; users never hold a read.
- The same check exited 0: `tsp -n -f` does not return the job's exit code. The fixed script writes the job's status to a
  file and exits with it (proven with a failing test). Until every session uses it, trust a check's summary lines, not
  its exit code.
- `pytest-randomly` added: three shuffled main runs, no order-dependent test (seeds hidden by `-q`: a follow-up). The browser
  phase runs `-n 6 --dist loadgroup`, one xdist group per module, scrub, camera quality and player in one "timing" group.
  Shared state found and fixed: each module's `build_site.sh` rebuilt the viewer others were reading
  (`GEMMY_VIEWER_BUILT=1`). Three full runs green (235 browser passed, 0 errors), but the browser phase only went from
  ~384 s to ~373 s: the scheme module's one Chrome scenario (~186 s of setup) is the critical path. Next: split the scheme
  and `test_browser.py` scenarios; explain why pytest charges the module setup to every test.
- Landed and pushed: release-2 at 91c6ff24.

## D8: the browser suite moves to Playwright Test (owner, 2026-12-01)

Owner: "definitely need to go to playwright, otherwise get trapped in chrome". Today each browser test is two halves: a
pytest module (site build, `http.server`, Chrome launch, assertions on JSON) and a hand-written node driver over our own
CDP client (`tests/browser/cdp.mjs`, its own `waitFor`, fixed sleeps). CDP ties the suite to Chromium; Playwright Test
drives Chromium, Firefox and WebKit through one API, so the viewer can be checked on Safari's engine and Firefox too.

What it replaces: fixed sleeps (auto-waiting locators and `expect`), one-scenario-per-module fixtures (a fresh page per
test), the xdist scheduler and its pytest 9 `loadgroup` breakage (Playwright's own workers, `--shard` for CI, serial
`describe` blocks for the timing tests), JSON dumps as the only failure output (trace, screenshot, video), and the
two-file edit per test change.

Language and place: TypeScript with the Playwright Test runner (`@playwright/test`), in `web/e2e/` with
`web/playwright.config.ts`, under web/'s tsc and Biome; the tests import the page's test-hook types. Not Python
(`pytest-playwright` has no runner of its own and would bring back xdist).

What stays: pytest for the Python and node-bundle tests; the site is still built by `gemmy view --hosted`, once, in
Playwright's global setup; CPU pinning carries over (the worker sets from `tests/scheduling.py`, applied around the
runner); the desktop's system Chromium via `executablePath` (no browser download there).

Coverage (owner asked, 2026-12-01): built into the Playwright setup from the start, behind `GEMMY_COVERAGE=1`. A
coverage build (`build.mjs` with source maps, unminified) is loaded; Chromium's V8 precise coverage is collected from the
page (`page.coverage`) and from each web worker (a CDP session per worker target: the motion worker and the parse pool
hold most of the trajectory code); a reporter (monocart-coverage-reports or v8-to-istanbul) maps it to `web/src/**/*.ts`
and writes HTML and lcov to `coverage/`. The node-bundle tests' V8 coverage (`NODE_V8_COVERAGE`) is merged in, so the
report shows TS covered by unit tests, by the browser suite, or by neither. Chromium only. Not in the normal check (speed
first): on demand, nightly on the desktop, later in CI. During the migration it is the yardstick: a module's Playwright
version must cover at least what the old one did.

Landed (r2-coverage, on demand): `npm --prefix web run coverage` runs Vitest (`@vitest/coverage-v8`, istanbul JSON) and
the Playwright suite under `GEMMY_COVERAGE=1`, then `web/coverage-report.mjs` merges them with monocart-coverage-reports
into `web/coverage/report/` and prints the summary per area. The browser suite covers the pages and their workers
(CDP `Target.setAutoAttach`, each worker paused until its Profiler and Debugger are on). The node-bundle tests' V8
coverage (`NODE_V8_COVERAGE`) is not merged yet: those tests' TypeScript is not in the report. Python has its own
pytest-cov report (`uv run pytest --cov=gemmy ...`). docs/testing.md "Coverage" has the commands.

Cleanup (owner, 2026-12-01, after ~75 test exports piled up in ~/Downloads): a test run writes nothing outside its own
output folder. Downloads are taken with Playwright's `page.waitForEvent("download")` and saved under
`testInfo.outputPath()`, or discarded; the global setup's site, any temporary profile and every server live under the
run's output folder and are removed (servers stopped) in teardown; a test that wants to look at an export reads it there.
Enforced, not trusted: the global setup records `~/Downloads` (its file names and times) and the global teardown fails
the run if anything new appeared there, naming the files. The pytest suite gets the same rule now (r2-test-downloads:
downloads go into the throwaway Chrome profile).

Waiting and deadlines (2026-12-01, after the flaky-timeout analysis): tests wait on state (`expect(...).toPass()`,
`expect.poll` on the condition the next step reads), never on time. Deadlines are set explicitly in
`playwright.config.ts` from the slowest machine we run on (a test timeout and an `expect` timeout well above Playwright's
5 s default), so a blown deadline means something is stuck (a lost message, a real bug), never "the machine was busy".
Tests stay small and independent so one slow step fails one test, not a module. One check on the desktop at a time (the
runner queues the whole check). `retries` only to detect: a test that passes on retry is reported flaky and fixed.
Setup cost: the gallery loop in `scripts/build_site.sh` builds example pages one after another (~19 s of every e2e run);
build them in parallel or give the e2e site a smaller gallery.

Order: after the in-flight speed work lands (splits B and C, sleep removal E, scheduling and pinning A and D), so the
check is fast in the meantime. Pilot: the scheme module (the slowest; 186 s as one scenario). Then module by module, each
landing green with the old module deleted in the same change. Python-side helpers the asserts need (scheme color
tables, goldens, pixel checks) move to JS with them. Cross-browser runs (Firefox, WebKit) are added once Chromium is
fully migrated; which tests must pass on all three is decided then.

## Browser phase 375 s to 97 s (2026-12-01)

Landed as ac8fb828 and pushed. Three desktop runs, each a different random seed, all green (main 5,160 passed, browser 235
passed): browser phase 97, 96 and 97 s, was 375 s. What did it: `--dist loadscope` (loadgroup is silently broken under
pytest 9.2: xdist sets `item._nodeid`, pytest 9 reads `_id`, so every worker had run every module's scenario);
`tests/scheduling.py` (worker count per machine, a "timing" scope on one worker, CPU pinning on Linux: timing on two
whole P-cores, the rest on the other cores; `GEMMY_PIN`, `GEMMY_TIMING_CPUS`, `GEMMY_BROWSER_CPUS`,
`GEMMY_BROWSER_WORKERS`); the scheme scenario as six parts (longest 66 s, was 187 s); waits in place of ten fixed sleeps
and a drawn-frame hook (`window.__gemmyFrames`); a test's downloads kept in its throwaway Chrome profile. Floor now:
`test_browser.py`'s unsplit ~95 s (its split is parked unverified on `r2-fast-main-wip` as a map for its Playwright port).
The desktop runner is installed at `.claude/tools/remote-check.sh` in the main checkout (untracked).
Lessons: a shared `pgrep -f` wait guard deadlocked five agents (each matched the others' shells); the lead orders Mac
browser runs instead. Playwright P1 (scaffold, `r2-pw-scaffold`) done; P2 (the scheme module) running.

## Stage-1 speedups: tried, mostly not landed (2026-12-01)

Branch `r2-fast-stage1`, parked. Measured on the desktop: rsync 1 s, `uv sync` 1 s, npm 2 s, viewer build 1 s, so the
check is main pytest (~45 s) plus the browser phases. A per-run on-disk cache of the node test bundles showed no
measurable gain (main 45-52 s either way): dropped. Running the main pytest beside the browser phase gave 111-119 s
against ~160 s when it passed, but 2 of 6 runs failed with browser waits timing out (labels fixture, show export menu)
while the desktop also carried other agents' checks (load ~12-13): not landed (a flaky speedup breaks the "testing must
not delay" rule). Revisit the overlap once the browser suite is on Playwright. Kept: the runner now queues the whole
check in the one-slot queue, not only the browser phase, so concurrent agents no longer load the desktop under each
other's browser waits; it prints phase lines and a total (installed at `.claude/tools/remote-check.sh`).

## Parked until the Playwright suite is merged (owner, 2026-12-01)

- `r2-dense-error` (17e67283): a structure far too dense (a unit mistake: GRO atoms 0.1 Å apart) failed with a raw wasm
  `std::bad_alloc` in the default bond search (`defaultBondRules`, `neighbors()` at the widest window, ~1.7 Å: ~1.1e9
  pairs). Now `neighbors()` estimates pairs from the cell density (the estimate moved from `pair-distances.ts` to
  `structure/neighbors.ts`) and refuses past `MAX_NEIGHBOR_PAIRS` = 1e7 with a message naming the spacing and the units.
  Unpark checklist: the full desktop check, plus opening the large examples and a large trajectory (180k atoms, polyhedra
  cutoffs past 3 Å) to prove no legitimate structure crosses the cap; if one does, scale the cap with the atom count or
  the radius. `neighborPairsBatch` and `farAtomsOf` have no budget yet.
- `r2-load-progress`: a load indicator from 150 ms after a load starts until the first frame: a determinate bar while
  the file's bytes are read, then a spinner with the stage name (elapsed seconds past 2 s); rule in `docs/ui.md` in the
  same branch. Unpark checklist: run its Playwright spec on both machines; the full desktop check.
- Also landed today: `r2-fast-xtc-test` (2ef40682): `readChemFile` mapped atoms to residues per atom, quadratic in a
  residue's size (a 50k-atom single-residue GRO took 10 s in the page); now one pass per residue, 91 ms; main pytest
  45 s to 30 s.
- Testing process (owner): agents iterate on the area's tests only; one full desktop check before merge, one after;
  shared code gets the full check before merge. A "tests to run" column for the "Where a change goes" table and
  `check.sh --area` follow once P3 lands.

## Queued: playback snaps to frames (owner, 2026-12-03)

Found on a sparse XTC (cobrotoxin, 3 frames, water moving up to 19.5 Å per frame): between frames the page lerps every
atom, so a bond the bake has alive at frame k and gone at k + 1 is drawn stretched across the interval (15 to 26 Å) until
k + 1 hides it. The compile (CLI at 2c988e9b and ff2b36ab, and the page's compile in node) and the bake at every whole
frame are clean (longest 2.67 Å Na-O); the lerp invents motion the file never recorded. Node probes:
`web/test-results/probe-cobro-*.ts` (gitignored).

The owner's direction: snap the drawn scene to the frame at or before the play head (the head stays a continuous time;
the readout already names the frame), so every drawn frame is one the bake checked. Decided (lead, 2026-12-04, the owner
asking to proceed): snap by default, with a Smooth motion checkbox in the speed menu, off by default (docs/ui.md,
"Frames, not in-betweens"). Rule in `docs/ui.md` first, then a Haiku
step on the presenter's position and visibility at a play head time (`motion-compile/motion.ts`, `motion-frame.ts`).

## D9: TS tests on Vitest; checks run the affected tests (owner, 2026-12-01)

Measured (desktop, 5,164 main-suite tests, every duration recorded): pure Python tests 40.8 s of summed test time
(19%); TS tests driven through the Python bridge (`ts_entry` / `viewer_entry`: a node subprocess per call, esbuild per
worker, JSON both ways) 126.6 s (60%); Python-vs-TS parity tests 44.4 s (21%). 76 of 145 pytest files are TS tests;
18 of them are parity tests. Top files: `test_ts_scan.py` 26.9 s, `test_ts_default_rules.py` 18.2 s,
`test_scan_strategies.py` 13.1 s, `test_ts_config_edit.py` 11.9 s (parity), `test_ts_compile.py` 10.7 s (parity).

Decision:
1. The TS-only tests move to Vitest (TypeScript, in-process, under `web/test/`): real types and typed arrays, no
   subprocess or JSON bridge; `tests/ts_bundle.py`, `tests/viewer_bundle.py` and the `web/test/entries/` bundles go when
   their last user moves (this settles step 9's "one bundler"). Vitest's V8 coverage merges with the Playwright
   coverage (D8).
2. The parity tests stay in pytest. Owner: "the parity may be ok, it is hard to get behavior right after all": two
   independent implementations catching each other is worth keeping. This bears on step 10 (D6, TS as the one
   compiler): they exercise only the lowest layers (scan 1, structure 2, compile 3), so under point 3 a UI branch never
   runs them (owner: "the parity part is low level, it shouldn't enter most UI work at all"); they cost time only on the
   low-level work they protect, and in the full suite after each merge. When step 10 comes up, the owner chooses again between deleting the Python compile (goldens carry the
   behavior) and keeping it as a test-only reference the parity tests compare against, with the numbers then (how often
   parity caught real bugs vs the cost of keeping the twin in step).
3. Checks run the affected tests. Owner: "if the scan component is a well-established boundary, this suite should not
   run when some UI code changes". A branch's pre-merge check runs the changed areas plus everything that imports them
   (up the import graph; the layers are enforced by `tests/test_ts_boundaries.py`, which already parses every import);
   shared or cross-cutting changes (build, `check.sh`, test infra, configs, the scene and settings contracts, the worker
   protocol, vendor) run everything; the full suite always runs after the merge into the integration branch, and a miss
   it catches fixes the map. Tools: Vitest `--changed <ref>`, Playwright `--only-changed <ref>`, and a small area map
   for pytest (a "tests to run" column in architecture.md's "Where a change goes" table, `check.sh --area` and
   `check.sh --affected <ref>`).

Estimate (to be measured by the pilot): the TS-only 126.6 s of summed time is mostly bridge overhead; in-process it is
perhaps 15-30 s. The main phase from ~27 s wall to ~10-14 s; a UI-only branch check to its own tests plus Playwright,
about a minute or less.

Order: after the Playwright migration (D8). Pilot first: port one heavy TS-only file (`test_ts_message.py`, 8.4 s, or
`test_ts_scan.py`, 26.9 s) to Vitest and compare its time and its findings; continue only if the saving holds. Then area
by area, each change green with its pytest files deleted in the same change, Haiku agents on disjoint areas; change-based
selection lands with the first areas on Vitest.

## Upstream notes (for the ledger branch)

Library: chemfiles.js, the node build (web/vendor/chemfiles/node/chemfiles.js). Bug: `MemoryReader` writes its bytes to a real file under `os.tmpdir()`, named by the name it is given, and never removes it. Two processes reading files of the same name collide: one overwrites the other's file, so a read fails with "does not contain any frames" (about 60% of reads wrong in the two-process repro; reads within one process do not collide, because the file is read at open). The browser build uses its in-memory FS and is unaffected. Fix the fork should get: `MemoryReader` gets a unique name by default (or uses the in-memory FS in node), and deletes its file on close or on `remove()`. gemmy's workaround, commit 170f6ae5: readers pass an empty name, so chemfiles picks an unused one, and close with `remove()`. Regression test: `tests/test_ts_chemfiles.py::test_two_gro_files_with_the_same_name_read_at_once_each_keep_their_own_atoms`.
Landed 2026-12-01: the fork's master 8d28e5c has the MemoryReader fix (GRO and PDB from WASM memory, TPR, XTC, TRR and DCD through a private temp file removed on close). Vendored in 44125ee5 and `memoryReaderOf` dropped its workaround in fc2e83f8 (r2-chemfiles-memory); the temp-file Vitest test is 22abc56b. TPR/XTC/TRR/DCD memory IO is still pending in the C++ branch chazeon/chemfiles binary-memory-io.

- chemfiles TPR re-read bug (found by the chemfiles.js session, 2026-12-01; in upstream master too): on one open TPR
  reader, a second read (`read_at(0)` again, or `read()` after `read_at(0)`) parses from wherever the stream stopped and
  throws `std::bad_alloc` (`TPRFormat::read_at`, TPR.cpp:582, sets the index and calls `read()` without seeking back).
  gemmy is not affected: `readChemFile` reads a TPR once per reader and closes it; the multi-frame `readAt` path takes only
  DCD, XTC and TRR. Constraint: never read a TPR twice on one reader. The upstream issue is the owner's call.

## D8 and D9 status: the browser suite is on Playwright (2026-12-01)

Landed through c3d01d74 (pushed). Every pytest browser module is ported to `web/e2e/` (TypeScript, Playwright Test) and
deleted, each old test ID mapped in `web/e2e/MIGRATED.md`: scheme (P2), test_browser.py (P3: 85 tests), labels, format,
cell, show, binary, pdb, followview, keep-centered, trace, capture (P4), trajectory, player, scrub and camera quality (P5).
The pytest browser runner, `tests/scheduling.py`, `tests/browser_chrome.py` and the browser/timing markers are gone;
`check.sh --browser` runs Playwright only. Tests wait on state; the kept time waits are the tests' own clocks, each
commented. `@timing` marks only tests whose assertions read elapsed time or frame intervals (15 of 243).
D9 wave 1 (ui, panel, trajectory side, structure, scan, binary) is on Vitest: about 1,000 tests; the 96 s scan file is
0.65 s; wall-clock pass conditions replaced by call counts.
Last full check: main pytest 23 s (4,148), Vitest 5 s, Playwright 137 s (243, 0 flaky). Floor: the one-worker timing
project (~110 s serial, mostly the 10 moving-quality tests at 6-13 s each). Next: pin the Playwright timing project to
the reserved P-cores with 3-4 workers, and run main pytest and Vitest beside Playwright; target a full check of ~1 min.
Found on the way and fixed: the read-hold race, the tsp exit code, xdist loadgroup broken under pytest 9, the quadratic
residue map (10 s to 91 ms), the chemfiles node temp-file collision (fork fix in progress: true in-memory MemoryReader),
test downloads in ~/Downloads, leaked Chrome profiles in the temp folder.

## D9's last step: the parity tests' TS half on Vitest (owner, 2026-12-01)

After D9 wave 2, the parity tests (Python vs TS: compile, readers, scanner, geometry, materials, …) are the bridge's
only users (`tests/ts_bundle.py`, `tests/viewer_bundle.py`, `web/test/entries/`): pytest runs Python, starts node through
the bridge per case, and compares (~44 s summed). Decision: invert the driver. Python writes its answers for every
parity fixture once into an expectations file (gitignored, built on demand, keyed by a hash of the fixtures and the
Python code, regenerated when either changes, never stale); Vitest runs the TS side in-process and compares with the same
normalization (ported to TS). What is checked does not change (Python == TS). Then the bridge is deleted: one runner and
one coverage report for all TypeScript. Order: after D9 wave 2; it may be reshaped by step 10 (if the Python compile
goes, parity becomes golden tests).

## Step 8's acceptance list: the browser tests that wait on it (2026-12-01)

Audit wave 2 moved about a fifth of the browser suite's class B tests to Vitest (motion 6 of 28, loading 7 of 39, panel
and cell 6 of 24 plus 9 rules under thin wiring tests). Most of the rest stayed because their decision logic is tangled
with WebGL or with the page's loader, not because a browser is what they test. That is step 8's subject (one owner per
state), so these tests are its acceptance list: when step 8 is done, each moves to Vitest with a thin wiring test left
where the audit says so (owner, 2026-12-01).

- Selection and highlight across a swap. `presenter.ts` imports the WebGL renderer and picking at load, so its rules
  cannot load in Vitest. Split the rules (which atom stays selected, highlighted and carded across a recompile, a rebake
  or a failed read) into a plain module the presenter calls. Tests: trajectory "a recompile mid-play keeps the head and
  the points", "a recompile while paused keeps the selection on the head", "a rebake while paused keeps the selection on
  the head", "a late frame keeps the highlight and the card through a bake and a recompile", "a failed read on a late
  frame puts the highlight back on frame one"; followview "the details card shows the shown frame's coordinates".
- The loader's intent flags (step 8's own item). Tests: trajectory "a second file shows its own count", "a revisited file
  starts again from its first frame", "two drops back to back show the last file's count", "a single frame dropped after
  it has no player"; single-file's compiler-absent path.
- Page counters read through hooks: "the whole-run scene moves nothing the eye sees" (the stage's lastSwap), "ignore blips
  in the motion section rebakes without a read" (the page's file-read counter): an owner per state gives them a seam.

Stays in the browser (a browser is the subject): real pointer input (Undo by click, the hue drag), toasts expiring on a
tab switch, the file island's layout, window drop listeners, the format card's DOM, the dock's section order (JSX), and
Tweakpane fields read back. Keep-centered's two tests waited only on a test helper (`web/test/support/motion-map.ts`
forced keep_centered off); that is fixed apart from step 8.

## Step 6: one atom-identity module (r2-step6, 2026-12-01)

**Inventory, before the code** (every form and every hand-written conversion in `web/src`, at cb28e796).

The forms an atom has:

1. the file index: the atom's row in the structure file (the key of a displacement file and a label file);
2. the kept index: its place in the `Structure` after the far atoms are left out (`kept[i]` is the file index of atom i;
   null when none was left out). It is also `Site.index`, "the unit-cell atom index" of the compile;
3. the identity of a drawn copy: `(index, shift)`, as the string `pointKey` ("5:1,0,0");
4. the ref: `"5"` or `"5+1_0_0"`, the index and the image's shift from the wrapped atom (what a config types and a point
   carries);
5. the point id `p<k>` in the scene, and 6. the point's place `k` in `scene.points` (`pointIndexOf`);
7. the atom primitive's place in `scene.primitives.atoms`.

The conversions written by hand:

| # | Conversion | Where (file:line at cb28e796) |
|---|---|---|
| 1 | ref text to (index, shift) | `compile/selection.ts:33` `parseSiteRef`; used by `motion-points.ts:24`, `motion-images.ts:129`, `motion-polyhedra.ts:167`, `motion-wander.ts:387` |
| 2 | (index, shift) to ref text | `compile/sites.ts:128` `siteRef` |
| 3 | point id to place in `scene.points` | `compile/point-index.ts` `pointIndexOf`, 11 callers; but also an ad hoc `new Map(scene.points...)` of refs at `ui/test-hooks.ts:173` and of positions at `:165`, and `loaded.value.points.get(id)?.ref` at `ui/selection-key.ts:9` |
| 4 | file index to kept index (a file-keyed record moved to the kept indices) | `compile/pipeline.ts:145` `movedTo` (labels and displacement vectors) |
| 5 | kept list from the far atoms, and its inverse (old to fresh index) | `structure/far-atoms.ts:14` `keptAtoms` and `:26` `pickAtoms` (`newIndex`) |
| 6 | two drops composed into one kept list | `ui/structure-load.ts:329` `composedKept` |
| 7 | kept list applied to a frame's per-atom arrays | `structure/batch-frames.ts:120` `keptFrame` (the worker's `motion/parse-batch.ts:103`, the page's `trajectory/coordinator.ts:129`) |

Not identity conversions, left alone: `draw-data/motion-frame.ts:161` finds a primitive's place by object identity.

**One disagreement found.** `compile/first-frame.ts` gives the *file-indexed* labels to `baseSitesOf` for the molecules and
the centering (`uncentered`), and the labels moved to the kept indices only for the scene's sites. With far atoms left out
and a label file, the molecules and the centering read atom i's label from the file's row i of a structure whose atom i is
file row `kept[i]`: the labels of the wrong atoms. The moved labels (what the scene uses) are right.

**Done (r2-step6).** `web/src/structure/atom-identity.ts` (layer 2: far-atoms and the frame batches convert there too).
API: refs `parseSiteRef`, `siteRef`, `atomOfPoint`; points `pointIndexOf`, `pointOf`; kept lists `keptWithout`,
`keptIndexOf`, `composeKept`, `keyedByKept`; `SelectionError` (moved with `parseSiteRef`, as the Python parity test
compares the error's type name). Removed: conversions 1 to 6 of the table (`compile/point-index.ts` whole,
`selection.parseSiteRef`, `sites.siteRef`, `pipeline.movedTo`, `structure-load.composedKept`, far-atoms' hand-built kept
list and inverse map), plus the test hooks' two ad hoc point maps. Conversion 7 (`keptFrame`) is not a conversion: the kept
list is the order it picks by, so it stays. The disagreement above is fixed (frame-1 reads the moved labels for every
stage; the scene's reading was the right one); test: `labels.file with atoms left out` in `web/test/atom-identity.test.ts`.
Not changed, found on the way: a config's refs (`select.indices`, `shell_of`, `highlight`) and the point refs the page
shows are kept indices, while the label and displacement files are file indices; with far atoms left out a user typing a
file index in a ref names the kept atom of that number. Behavior kept; the owner decides whether refs move to file indices.

## D9's last step paused; step 7's two open questions settled (2026-12-01)

**D9's last step is paused until step 10 is decided (owner, 2026-12-01).** The pilot (branch `r2-parity-pilot`, not
merged) proved the design: Python writes its answers to gitignored JSON stamped with a hash of its inputs, Vitest
regenerates stale files and compares with the ported normalization; both sides were broken on purpose and caught.
But the gain is small (materials 0.8 s to 0.93 s, clusters 2.15 s to 1.42 s; about 0.7 s staleness check per Vitest run;
the parity tests spread over the pytest workers, so moving all of them saves perhaps 5-10 s of main pytest), the rest is
large (17 parity files with 2,169 tests, 6 mixed with 285, a 196-test seeded differential), and it does not scale as is
(every area hashes all of src/gemmy; differential inputs would be megabytes; checks that run Python on TS output cannot
be expectations). Step 10 (one compiler) would turn most parity tests into golden tests, so the migration waits for it.
Until then parity stays in pytest, as docs/testing.md says. The pilot branch is the design if step 10 keeps Python.

**Step 7's kind grouping is correct as written.** With no rule matching by label, a kind is its element: a rule that
matches by element compares only `site.element` (`compile/sites.ts` `ruleNameMatches`), so labels cannot change a lookup;
when any rule matches by label every kind stays (label, element). No output changes; the differential passes. Left for
later: the table fill still loops over every kind pair (time, not memory, at thousands of kinds).

**A hidden polyhedron center that wanders is a bug, not a design choice.** The wander scan adds a newcomer by copying
an atom primitive; a hidden center has a point but no atom primitive, so its image is never added and its polyhedron
leaves the box when the center crosses a face, while the static compile of that frame shows it at the image. The bake
must match the static compile of each frame, and the scene already holds points without atom primitives, so the scan
reads the points polyhedron rules center on and adds the image's point (and an atom primitive only when the source has
one), with a differential case of a hidden wandering center. Queued after the step 7 Center-test bisect.

## Step 7a: one rule book; step 7 builds on it (owner, 2026-12-01)

Rule resolving has no owner. Rules are matched by a predicate per query (`ruleNameMatches`, compile/sites.ts) and every
question re-scans the rule list (`rulesNaming`, `bestBondRule`, `rulesForCenter`, `takesLigand`); "a label rule beats an
element rule" is written twice (`labelRuleNames` in compile/bonds.ts, `claimedByLabelRule` in compile/polyhedra.ts); the
bake invents kinds and fake sites (`siteLike`, motion-compile/motion-rules.ts) to fill kind-pair tables over every pair
(review 3c-5: 144 MB at 3,000 labels); a baked pair names its rule by its place in a per-pair list (`bondRuleOf`), and the
style panel guesses a row's rule from its length text and title (review: `styleTargetOf`, `shapes-nodes` pair notion).
About 17 files read the raw rule lists.

Decision (owner: "7 needs to build on top of the book"): a rule book, resolved once per config and structure, is step 7a;
step 7 is rebuilt on it. The book: every rule has a stable id; bonds resolve in two maps, the label pairs that label rules
name and the element pairs that element rules name, each to its visible rule ids in config order, and a pair's rules are
its label entry or, only when no label rule names it, its element entry (the precedence, once); polyhedra the same way by
center then ligand. The tables hold only the named pairs, so unique labels with an element rule cost one entry. The
static compile, the bake (its distance tables and rule ids; no kinds, no `siteLike`) and the style panel all read it;
baked pairs carry rule ids. Output does not change: the bake/static differential, the parity tests and the golden scenes
guard it. TS only; Python keeps its predicates (parity compares outputs) until step 10 decides.

Step 7 on `r2-step7` is rebuilt on the book: its commits that do not touch rule matching carry over (MaterialTable from
the scene's materials; a polyhedron touches its points first; a hidden center's own runs; the axisRange own-image test),
its two rule commits are dropped (b7e72938 the window choice, e875d506 the kind tables: the book replaces both), and the
followview Center failure is bisected first.

Step 7a's contract landed doc-only: `docs/plans/rule-book.md` (resolved bond and polyhedron rules, stable ids by config
place, label-over-element precedence stated once; audits A1.2, A4.9, A4.10, A4.11, A5.2 covered). Before code: one
Sonnet review against the current code. Its "Open for the owner" items go to the owner; code follows the rest now.

**Step 7a parked (owner, 2026-12-01).** The rule-book contract (`docs/plans/rule-book.md`, eff94a67) grew past the book
(tokens, ownership sets, primitive side tables, picking); the owner found it overcomplicated and parked it. The simpler
shape on the table when parked: the book only resolves rules (pair and center precedence written once, a rule is its
config index), the rest stays where it is and calls it, and an automatic rule is one exactly equal to a rule detection
produced (no tokens, no ownership set), which keeps O-H and O...H apart. Step 7, which builds on the book, waits with it;
its Center-test bisect finishes so the finding is not lost.

**Step 7's Center-test failure, bisected (2026-12-01).** First bad commit 7791b32d (a hidden polyhedron center held on its
own runs, review 3c-3), intended: the followview test's picked O is drawn only as a ligand of a polyhedron around a hidden
center, which now leaves the box with its center, so on the last frame the O is not drawn (as the static compile of that
frame shows). The test then read the selection highlight, which for an undrawn atom copies an empty instance and sits at
the origin (`ui/picking.ts` copyAtom, `ui/test-hooks.ts` highlight reading): 1.197 was the origin's projection. When step 7
resumes: pick after showing the last frame in that test, and make the hook return null for a selected atom with no drawn
instance, so no test can measure the origin silently.

**Parked for the data-model redesign (owner, 2026-12-01: settle, then redesign top-down).** `r2-hidden-center-wander`
(85acfbd5 failing differential case, ed48d9b9 the wander scan adds a hidden center's image as a point, d0aa7994 the
highlight hook returns null for an undrawn atom) is correct for the bake but exposes an unanswered question: what a
selection, its highlight, card and readout do on frames where the selected atom is not drawn. With the fix, a ligand held
only by a hidden center's polyhedron disappears on some frames, and three browser tests that assumed it stays drawn fail
(followview "the highlight moves with its atom", trajectory "a recompile while paused keeps the selection on the head",
"a rebake while paused keeps the selection on the head"). Also parked into the redesign: how refs number atoms (kept index,
position in the file, or the file's own ids; LAMMPS dumps of a group; extxyz ids sorted only on the page), rule identity and
detection's ownership (several rules per pair or center), and the live reload's missing progress bar.

## Step 10 (one compiler, TS only) is a no-go (owner, 2026-12-01)

The owner: "if you build just TS, Python has no way of using it." Python is a real consumer of gemmy (scripting, analysis,
the render pipeline), so the Python compile, config validation and readers stay first-class. Consequences:
- Two languages keep twin implementations wherever logic must exist on both sides; the parity tests stay, and D9's last
  step (parity tests driven from Vitest against Python's expectations, the `r2-parity-pilot` design) is live again as a
  test-speed question, not a removal.
- Logic both sides need, and that is heavy or format-near (decoding, per-frame normalization, the neighbor search), is a
  candidate for one C++ implementation in fastatoms, bound to Python and wasm, behind a flat-buffer API (one call per
  batch, typed arrays in and out). The measured load profile says the per-value crossing and per-frame object models are
  the cost, not the language, so the API shape decides whether C++ pays.
- The central data-model map (`docs/plans/data-model-findings.md`) is the input to the redesign; the redesign states, per concept,
  which side owns it: both (twin, parity-tested), C++ shared, or page only (frames, bake, session).

## D9's last step closed (owner, 2026-12-01)

Transition 0c: the parity tests do not move to Vitest by expectations files. They stay in pytest until the data-model
phase that replaces each (readers 1, rule book 2, one-frame scene document 4) retires it; the new parity tests are
fixture-based (one language-neutral `expected.json`, read by pytest and by Vitest each in its own runner). The pilot
branch `r2-parity-pilot` is not merged and stays as a reference.

## chemfiles.js f667dbc vendored (owner, 2026-12-01)

The fork fix noted above ("fork fix in progress: true in-memory MemoryReader") landed: chemfiles.js f667dbc (WASM from
chazeon/chemfiles `integration` d1bf7d12) reads TPR, XTC, TRR and DCD from memory with no temp file and fixes reading a
TPR twice. Vendored as 609603bd; full desktop check with the browser suite green.
