# Phase 4 contract: one compile and the scene contract

Phase 4 of the [data-model transition](data-model-transition.md) (§5): one engine compiles a structure (N = 1) and a run
(N frames); scene schema v6 keys every point and primitive; the bake and the whole-run assembly are deleted. The target is
[data-model-end-state.md](data-model-end-state.md) §3 to §6. This page pins what transition §6a asks of phase 4. Each pin
says what today's code does (the inventories at 3fc0802e: side-session notes `p4-facts-1.md` to `p4-facts-4.md`), and the
rule the engine follows. Where the end state is silent or says something the code shows to be wrong, the decision is
marked **(lead)**.

Revision 2 (2026-12-05) settles the 24 findings of Codex's review of revision 1 (side-session note
`review-phase4-contract.md`, 14 blockers, 10 should-fix); each is marked **(R2)** where it lands. Revision 3 settles the
re-review of revision 2 (`review-phase4-contract-r2.md`: 18 findings still open, 4 new blockers, 2 new should-fix);
those pins are marked **(R3)**. Revision 4 settles the third review (`review-phase4-contract-r3.md`: 3 still open, 7 new
blockers), marked **(R4)**. Revision 5 settles the fourth review's 3 new blockers, marked **(R5)**.

**Structure and run (R4).** A *structure* is a source the reader classifies as one (`kind: "structure"`, `read/structure/head.ts`);
a *run* is a source it classifies as a trajectory, however many frames it has accepted, one included. "N = 1" below means
a structure; a run's provisional frame-1 view, and a run whose read ends after frame 1, follow the run rules. New behavior changes are numbered 17 to 23 in transition §8.

## 1. Decisions that change the end state

1. **Bond rules stay additive (lead).** End state §4.2 describes one winning bond rule with takeover. Today both the static
   compile and the bake draw every matching rule (`build/rules/bonds.ts`, `build/motion-compile/connectivity.ts`), no
   behavior change in transition §8 names first-match, and a first-match rule would make the N = 1 compile differ from every
   golden with two rules on one pair. The drawing machine keeps one state per (pair, rule), as built. End state §4.2 is
   corrected (done, 7fb3ada0).
2. **Refs stay what users type (lead, R2).** A ref (`5`, `5+1_0_0`) names an atom and a shift from its wrapped in-cell copy
   on frame 1 (CLAUDE.md, "Contracts"). Today that copy is found by applying frame 1's keep-centered translation, then
   snapping within `eps`, then wrapping by `-floor` (`build/compile/first-frame.ts`). The engine records that per-atom
   shift once, in the placement context, as `wrapShift = -floor(snap(f₁ + t₁))` per periodic axis (0 on open axes), and
   converts with
   `n = refShift + wrapShift` and `refShift = n - wrapShift`. This mapping is separate from the neighbor search's image
   flags. No existing ref resolves to a different image (fixture: an atom at `0.99996` with `eps = 1e-4`, whose ref `5`
   names `n = -1`). **(R3, R4)** `t₁` here is today's: computed from frame 1's **snapped** sites, and 0 for a structure
   (today only a trajectory source is centered, §3). The run's own `t(k)` (unsnapped, §3) is a separate value and never feeds `wrapShift`. Where
   changes 10 or 15 give frame 1 a different reference molecule, `t₁` follows the new reference, and a centered run's refs
   may name another image: named with those changes. A ref's shift on an open axis must be 0; a nonzero one is a config
   error from 4c on (change 19).
3. **Selection keys keep their frozen format; legacy links have their own decoder (lead, R2).** §6.3 below.
4. **The edge band has a length (lead, R2; R53).** End state §3.5 scales `cells.eps` by the hysteresis, which gives a band of
   about 5e-6 cells. The band per axis i is `b_i = max(eps, λ / ℓ_i)` with the length `λ = max(h · d, 0.5 A)` for
   h > 0 and `λ = 0` for h = 0 (R53): `h` the motion hysteresis, `d` the largest
   `max_distance` among visible geometry rules (0 when there is none), and `ℓ_i` the spacing of the
   lattice planes normal to axis i, so the length is measured normal to the face. **(R3)** With the cell vectors as the
   rows of `L` (the wire's and `core/geom/lattice.ts`'s convention), `ℓ_i = 1 / |column i of L⁻¹|`. At h = 0.05 and
   d = 2.4 A, h · d is 0.12 A, below thermal motion, so the 0.5 A floor rules and an image may sit 0.5 A outside a face;
   at d = 12 A it may sit 0.6 A outside. With h = 0, `b_i = eps` exactly. The inequalities are in §2.
5. **Scene coordinates are measured from the cell origin (lead, R2).** Today no stage adds the source origin; the card shows
   the drawn coordinates. Phase 4 keeps that: positions, outlines and the card are in the cell-origin frame. The source
   origin is carried as data: readers report it (§2, "Made-up box"), motion holds it per frame, and the document's
   `origin` is the sampled frame's.
6. **Snapping is a one-frame rule (lead, R2).** Today frame 1's positions within `eps` of a face are moved onto it, and a
   run keeps that snapped baseline in later frames (`motion.ts`). The engine snaps positions only in a structure. In a
   run, frame 1 included **(R4)**, positions are as read: an atom at `0.99996` that moves by `0.01` is drawn at `1.00996`, not `1.01` (change 17). Snapping
   still decides `wrapShift` (§1.2), so refs do not change. Fixture: a near-face first frame.

## 2. The window and images (E§3.5)

Today (`build/rules/lattice.ts`, `sites.ts`, `compile/molecules.ts`): an atom placed alone is wrapped by `-floor(f)` and
gets the shifts `ceil(lo - eps - f)` to `floor(hi + eps - f)` per periodic axis, inclusive, zero triple first, then
lexicographic; molecule centers use the same inclusive bounds. Coordinates below are fractions on axis i; `b_i` is §1.4's
band.

- **Atoms placed alone (inclusive).** Admitted at frame k when `lo - eps ≤ f ≤ hi + eps` on every periodic axis. At
  `f = 0` in [0, 2] an atom has the images 0, 1, 2; a corner of [0, 1]³ has 8. Empty and zero-width windows give what the
  bounds give.
- **Molecule and fragment centers (half-open, R2).** Admitted when `lo - eps ≤ c < hi - eps`: the whole interval moves
  down by `eps`, so a center within `eps` below a face counts as on it, and the copy kept is always the low-side one
  (`c = 0.99996` in [0, 1) keeps `-0.00004`; `c = 0.24996` in [-0.75, 0.25) keeps `-0.75004`). There is exactly one copy
  per period for a window of width 1, none for width 0, and the rule is defined for widths below `eps`. Admission does
  not move geometry: the center is not snapped (behavior change 9).
- **Open axes.** `n = 0`. A cut open axis admits with the atoms' inclusive test on the box fraction; an uncut open axis
  admits always.
- **Start and hold (R2; R7: each frame's band uses that frame's lattice).** An image starts only where the test above admits it. It holds while inside the widened test:
  atoms and cut open axes `lo - b_i ≤ f ≤ hi + b_i`; centers `lo - b_i ≤ c < hi - eps + (b_i - eps)`. With h = 0 the hold
  test equals the start test, so a molecule leaves at the high face on the frame its center reaches it.
- **Debounce of images (R2, R7, R53).** Per unit (an atom placed alone, a molecule, a fragment). An image's raw run is on
  where it starts, or was on the frame before and holds. **Gaps first (R53):** a gap between two raw runs of the same
  image that is shorter than m frames is filled, joining the two runs (release-1's `fillShortGaps`); a gap at either end
  of the file, or one holding a far frame (the unit has no position there, §3), is never filled. This replaces 4a.1's "an image is never filled across a gap", which made an atom
  vibrating on a face blink between its two images. Then the short runs are removed. The runs shorter than m that touch
  neither end of the run are removal candidates. They are taken one at a time, earlier start first, then shorter, then
  larger `n` (lexicographic; R50 replaced shortest first, then later start, which had no bounded lookahead). A candidate is removed only if, on every one of its frames, some other run of the unit that
  is still retained covers the frame. Removal updates the retained set before the next candidate. So wherever the
  undebounced test admits an image, at least one image survives (test: window [0, 1.2), anchors 2.6, 1.1, 2.6, m = 2).
  Runs are half-open `[start, end)`; a run with `start = 0` or `end = N` is never removed.
- **Cartesian limits (R2, R3).** Tested per frame on each placed image's Cartesian position from the cell origin,
  inclusive, no `eps`, no band, no debounce: an image is cut on exactly the frames it is outside a limit, and the image
  debounce never fills those frames (change 18). A whole molecule's members are cut one by one (as today). Images added
  later (bond pulls, shells, highlighted centers, displacement corners) are not tested (as today).
- **Folding (R2).** Every frame enumerates its own images from the placement groups. Today's scans start from frame 1:
  `outside-sites.ts` and `motion-wander.ts` let atoms cut on frame 1 by an open-axis window enter later, but an atom outside
  a narrow periodic window on frame 1 never enters, and an image placed on frame 1 is never cut by a limit later. The
  engine fixes both (change 18).
- **Changing cells and the effective sample (R2).** An image at frame k is drawn at `(p(k) + n + t(k)) · L_k`,
  a row vector of fractions times `L_k` whose rows are the cell vectors **(R4**, as `core/geom/lattice.ts`: with rows
  `(2,1,0)`, `(0,3,0)`, `(0,0,1)`, `(0.5,0,0)` is `(1,0.5,0)`**)**, with `t(k)` the keep-centered translation in
  fractions. The card recovers fractions with the inverse of the same lattice. Between frames k and k+1, `p`, `t` and `L` are interpolated linearly
  (E§5.3), unless the interval steps. Whether an interval steps is decided once per interval **(R3)**: `det L(α)` is a
  cubic in α; the interval steps when it has a root in [0, 1], or when the minimum of `|det L(α)|` over [0, 1] (taken at
  the endpoints and the derivative's roots) is below `1e-6 · min(|det L_k|, |det L_k+1|)`. From `I` to `diag(-2, -1, 1)`
  the determinant has roots at 1/3 and 1/2, so that interval steps. A stepping interval is drawn at frame k for every α < 1. The **effective sample**
  `(k, α_eff)` with `α_eff = 0` on a stepping interval is the one time and lattice used by points, outlines, the card,
  picking and exports.
- **Outlines (R2).** The unit cell from the origin; the window from `Σ lo_i a_i` with edges `(hi_i - lo_i) a_i`. On an uncut
  open axis the window's outline spans the extent, at the effective sample, of the atom images that have a visible sphere
  (pulled hidden ligands and hidden atoms do not count); with no such image it spans the box on that axis. So it moves
  with centering (behavior change 15). The document carries the effective sample's outlines.
- **Made-up box (R2).** Made by the reader: the atoms' span plus 2 A each side, frame 1's box for the run. Prerequisite
  (4-1): both readers report `origin` (the source origin, zero when the file has none) and `made_up_box` on `Structure`
  (Python's `Structure` gains both fields; today it drops them, so a cell-less XYZ and an explicit open cell cannot be told
  apart at the Python compile). A made-up box's axes are open; `cells.periodic` cannot make them periodic, and a config
  that does is an error naming the key (change 19). Its unit-cell outline starts hidden.

## 3. Placement groups and keep centered (E§3.4)

Today: membership walks visible bond rules on frame 1 breadth-first from the lowest atom, first route wins, revisits are
skipped (so winding goes unseen); residues are used only when no bonded group exists anywhere (TS) or never (Python).

- **Membership** on frame 1: the connected components of the visible bond rules (match, except, inclusive Float32 window)
  over frame 1's neighbor graph, every edge and shift counted, before any window, limit or selection. An atom no rule
  bonds takes its residue (if the file has residues) per atom, even in a structure that has bonded groups (behavior
  change 15). Python gets the same rule.
- **Offsets:** a breadth-first walk from the lowest atom, neighbors in (index, shift) order, `o_child = o_parent + S_AB`.
- **Winding:** after the walk, every qualifying edge (self-image and parallel edges included) is checked: `o_B - o_A ≠
  S_AB` on any edge marks the component infinite; its atoms are placed alone (behavior change 10). Fixed on frame 1.
- **Residue offsets (R2):** `-floor(f_member - f_first + 0.5)` per periodic axis. This is TS's `-Math.round` (a `+0.5`
  residue gets `-1`); Python's banker's `round` gives 0 there and is aligned in 4g (change 23).
- **Dissociation (run only, R2):** the fragment machine's input is, per frame, the intra-molecule bonds drawn by the drawing
  machine (after its debounce) whose shift fits the offsets, `S_AB = o_B - o_A`. Bonds that do not fit never join
  fragments, for splitting and rejoining alike. The fragments on a frame are the components over those edges (id:
  molecule, lowest atom of the part). **(R3, R4)** The partition is debounced as a run of equal partitions, scanned from
  frame 1 forward: a run shorter than m is replaced by the partition before it **as already debounced**, and the result
  is merged with its neighbors before the scan goes on (raw `A A B C A A` with m = 2 gives `A A A A A A`), and a confirmed change takes effect from the first frame of its run
  (retroactively, like image runs, which phase 4 can do since every frame is resident). A run with `start = 0` or `end = N`
  is never replaced. Fragments keep their members' offsets. A group made by residue alone (no bonds) never splits.
- **Whole molecules default (R2):** `cells.whole_molecules` if set, else on when the **file** has residues or no periodic
  axis (today's TS rule, `structureKindOf` on the file's periodicity, not the resolved one). Python reads the same
  classification once its readers report residues.
- **Keep centered (R2, R3, R4):** only a run is centered, as today (`first-frame.ts` gates on the source being a
  trajectory, so a run's frame-1 view is centered from the start); in a structure an explicit
  `motion.keep_centered = true` does nothing. In a run, `motion.keep_centered` if set, else on for a molecule
  and off for a crystal (`keepCenteredOf`, by the file's kind). Reference: the largest membership group (ties: lowest atom), whether or not whole molecules are placed, else
  every atom **(R7**, settled in 4a.2: only a finite group of two or more atoms counts; an infinite component and a
  lone atom's own group never do**)**; its center is the mean of `p + o`. Target per axis: the window's midpoint on cut axes, 0.5 of the box on
  uncut open axes (as today; end state §3.5's frame-1 center is corrected in this commit). `t(k)` = target minus the reference's center at k, in fractions, published per frame in
  motion, never written into frames. Admission tests `p + o + t` (§2); limits and drawing use `p + n + t`. On
  dissociation the reference follows the fragment holding the reference's lowest atom (it changes with the fragment
  partition, so it is debounced with it) and returns to the molecule when the molecule is one fragment again.

## 4. The one-frame stage order (E§3.7)

Pinned from today's `build/compile/pipeline.ts` (both twins agree on it; p4-facts-2 §1 to §11). The engine at N = 1 and
every frame-k step runs it in this order:

1. Labels and label elements; the neighbor graph on the positions as read (before snapping).
2. Snap (structures only) and wrap; the base images.
3. Placement: atoms alone, or groups by their centers (§2, §3).
4. Cartesian limits.
5. Selection: `select.labels` and `select.indices` keep their placed images; `select.shell_of` adds its center and the
   deduplicated union of the ligands of every base polyhedron rule that builds a hull at that center (before style
   filtering), even outside the window. Any active `select` makes the bond pass strict.
6. Highlights resolved; hulls discovered on the selected images, then for each highlighted center and rule without one (R12.4); the
   `image_centers` gate applies to copies only; hulls with no face dropped with a warning; hull styles applied; coverage
   (`hide_covered_bonds`) recorded.
7. Selected images registered.
8. Clusters and rings, in rule order, searched over all atoms; copies placed by their centroid with the inclusive window,
   no Cartesian limits; under an active selection every member image must be selected. A cluster equal to a hull's ligand
   set still draws its own solid. The centroid is a computed point keyed by its cluster's instance key.
9. Bonds: hosts are the selected images only; each visible rule that matches draws; `complete: ends` pulls the far end
   one hop, `polyhedra` too, `none` and every rule under strict need the far image present. Endpoints register before
   coverage and style are checked (a style-hidden bond may have pulled its end: kept as today).
10. Polyhedra: each surviving hull registers its center and ligands; for each ligand, each `complete: polyhedra` rule pulls
    its nearest partner (ties: first in graph order), one hop, no window, no strict.
11. Displacement arrows (§4.1).
12. Closing bonds: among all registered atom images, every matching rule, whatever its `complete`.
13. Visibility, ghosts and style: hidden atoms keep their images and lose their spheres; with a highlight, a hull is ghosted
    unless its exact center image is marked, a cluster unless one exact member image is.

**(R3)** Coverage (stage 6) comes from the surviving styled hulls and their hull style's `hide_covered_bonds` and
`visible`; atom-style `visible` is a separate test, read by stage 11 (arrow eligibility) and stage 13 (spheres). All of
them are assembly fields (§5.1).

Python's twin keeps its two named differences until 4g: it builds the graph after wrapping (same pairs, as the graph is
built from unwrapped positions), and it records a bond's dedup key after the style check; 4g aligns both to the TS order.

### 4.1 Primary images, explicit refs and arrows (R2)

- **Primary image (R3: per frame).** On frame k, an atom's primary image is the one in [0, 1) on every periodic axis at
  that frame (`n = -floor(f(k))`), and a group's primary copy is the one whose center is in [0, 1) at that frame (today's
  wrapped group center), whatever the window. `image_centers` marks every other admitted copy (a `.95/.05` molecule's
  primary copy is the one with center 0.0 after wrapping, as today). A folded image that is in [0, 1) is primary on that
  frame.
- **Explicit refs (R3).** `select.shell_of` registers its center and the ligands (§4 stage 5); a highlight ref names a
  center whose hull is discovered (stage 6); a displacement `shell_of` ref registers only the shell's ligand images, never
  its center (`pipeline.ts`, as today). None of them is subject to `image_centers`. A highlighted center without a
  surviving hull registers nothing by itself (as today).
- **Pull hosts.** The bond pass (stage 9) pulls from the selected images; the polyhedron pass (stage 10) from the ligands of
  surviving hulls. Strictness applies to stage 9 only; explicit shells and ligand completion ignore it.
- **Arrows (stage 11, R3).** `displacements` is one object, as today. The shell refs are its `shell_of` refs, else the
  highlight's refs; each registers its ligand images before eligibility is tested and makes one group, with its own
  `inward` anchor (the shell's center when `inward = "outside"`, none otherwise; an arrow pointing toward the center then
  has its head on the corner). When there are no shell refs at all, one group holds every registered site, with no
  anchor. With `include_hidden = false`, atom-style-hidden sites
  and hull-covered centers are not eligible. A site with no vector, or one with norm at most today's `ZERO_VECTOR_NORM`
  (1e-12, `compile/displacements.py` and its TS twin), gets no arrow. One arrow per (site image, group) **(R5)**: the group is
  its index in this order (shell refs in config order; 0 for the single no-ref group), stable across frames, so an arrow
  keeps its key when another group loses the same start image.

## 5. The run: the per-frame part and the machines (E§4.2)

- **Candidates (per frame, stateless, R2).** Today's pass 1 (`kindCutoffs`) takes bond and polyhedron-link rules only,
  computes `form · (growth · margin)` in that order, masks far atoms on folded positions with a fixed `1e6 A` bound, and
  can miss a distance the Float32 hold test accepts (form 1, h 0.2: `1.20000002`). The engine's policy instead: the
  candidates are the pairs of the kinds some visible geometry rule names (bond, polyhedron, cluster and ring rules), within
  `R = max_distance · (1 + h_reach) · (1 + 1e-6)` per rule, with `h_reach = max(h, 0.2)`. The `1e-6` covers Float32
  rounding of the hold bound (relative error below 6e-8), so every accepted distance is a candidate. Shifts are on the
  unwrapped basis: `S + floor_i - floor_j`.
- **Far atoms (R4: today's static rule, in both paths).** The mask is today's static one, `farAtomsFolded` and Python's
  `far_mask` at the cutoff `bondCutoff(config)` (the largest visible geometry-rule `max_distance` times today's margin;
  a zero cutoff masks nothing), on folded positions, per frame, as end state §3.8 says. It depends on the candidate-class
  fields only, never on the hysteresis or on `R`, so a candidate cache searched at a larger reach and a fresh search mask
  the same atoms. The bake's own fixed `FAR_ANGSTROM` rule is retired (change 3). A far atom has no image on that frame:
  it is not drawn, centered, windowed, labeled or displaced, and a ref naming it is an error, as in `rules/sites.ts` and
  `compile/selection.ts` today.
- **The drawing machine (kept, `motion-compile/connectivity.ts`, R2).** Per (pair, rule): start inside `[min, max]`, hold
  inside `[min/(1+h), max·(1+h)]`; distances stored as Float32 and compared to `fround` of each bound, widened bounds
  computed from the original bounds then rounded. A pair absent from a frame's candidates (beyond `R`, or masked) is far
  on that frame. Debounce fills gaps shorter than m, absent frames included, as today; then drops runs shorter than m,
  except runs with `start = 0` or `end = N` (half-open runs); m = 0 leaves runs as they are.
- **The link machine (R2).** Each (center image, ligand image, polyhedron rule) has its own machine of the same form on the
  rule's ligand distance. Directed and reciprocal rules are separate machines even on the same atom pair.
- **Which runs feed what (R3).** Every geometry rule has its own machine per (pair, rule) on its own distance window:
  bond rules' runs feed bonds, closing bonds and fragments (§3); polyhedron rules' link runs feed epochs; cluster and ring
  rules' runs feed clusters and rings. A config with a ring rule and no bond rule draws its rings from the ring rule's own
  runs, as today's `compile/clusters.ts` does on each rule's own window.
- **Pulls over the run:** a pull creates the image `(B, n + S_AB)` on the frames its host and bond exist and B is not
  far **(R4)**. A bond is drawn only on frames where both its images exist: debounce may bridge a far frame in the
  machine's run, but on that frame the bond and its pull are not drawn; placed and
  pulled requests for one image are one image; provenance (placed or pulled, and by what) is kept until hop limits and
  the shell and highlight exceptions are applied, then dropped.
- **Per-frame assembly (R2).** Clusters, rings, arrows and coverage are evaluated on every frame, like the rest of §4.
  Cluster and ring edges use their own rules' runs (smoothed, above), not raw distances. A ring that forms on frame 40, or an
  arrow whose ligand becomes eligible later, appears then; covered-bond suppression applies on every frame (today's
  whole-run path carries frame 1's clusters, rings and arrows and skips coverage: change 20).
- **Epochs and hulls (R2).** An epoch is a contiguous run of frames with one ligand set (from the link machine) at one
  center image and rule; it closes when the set changes. A ligand set that recurs after a gap is a new epoch (change 21).
  A hull is built from the ligand positions alone: their convex hull with faces oriented outward by the hull itself, never
  by the center. **(R3)** Line, plane or space is decided by today's test, unchanged (`core/geom/flatness.ts` `shapeOf`
  and its Python twin: distances from the diameter's line and plane against `FLAT_TOLERANCE` times the diameter;
  `rules/hull.ts` builds the faces), so N = 1 faces do not change. A plane is drawn double-sided as today; a line draws no
  hull. An epoch's first hull is built on its first frame whose shape is not a line; frames before that draw none. `topology_locked` (default) keeps that hull for the epoch.
  `topology_adaptive` rebuilds on every frame and starts a new hull occurrence when the face set of the frame's convex
  hull differs from the current one (change 21).
- **Order and flush (R2, R4).** One ordered graph, each stage reading only settled outputs of the stages before it:
  read → per-frame candidates and far masks → the rules' machines → frame-1 placement groups (§3; **R5**: after the machines, which they do not read, so an assembly
  edit re-runs from groups and keeps the machine runs) → fragments →
  centering (reference, target, `t(k)`) → image runs (window, band, debounce, then limits: R11.10) → epochs
  and hull occurrences → per-frame assembly (§4 stages 5 to 13) → publication. **(R3)** Epochs and hull occurrences are
  settled for the whole run before assembly reads them: stage 6 on frame k takes the hull occurrence that covers frame k
  (a locked hull is its epoch's first valid one, an adaptive one the frame's own), and coverage is computed from it. Phase 4 keeps every frame resident and the watermark is the
  accepted end, so each stage runs over the whole run once the read ends; frontiers come in phase 5 (5a). Before the end,
  the page shows frame 1 compiled by the run rules (centered, unsnapped) **(R4)**. A read failure ends the run at the last accepted frame: the stages
  run as if that frame were N, and the result is published with the read's error.

### 5.1 What re-runs (R2)

Each config field belongs to one class. The classes are in pipeline order; **(R3)** a change re-runs its class's stages
and every stage after them in §5's order (a tuning change re-runs the machines, then fragments, centering, image runs,
epochs and assembly).

| Class | Fields | Re-runs from |
|---|---|---|
| Normalize | rule order, rule names, rule kinds, labels | candidates |
| Candidates | geometry rules' `visible`, `min_distance`, `max_distance`, `a`, `b`, `center`, `ligands`, `match`, `except`; cluster and ring rules' `atoms`, `kind`, `max_distance` | pass 1 from kept frames |
| Tuning | hysteresis, debounce | the machines on kept candidates, if covered |
| Assembly | `complete`, `image_centers`, coordination bounds, ring `flat` and size bounds, topology mode, windows, limits, selection, highlights, displacements, whole molecules, keep centered; the style cascade's `visible` (atom, bond, hull and cluster styles) and hull styles' `hide_covered_bonds` | placement groups on kept machine runs **(R4**: windows set the centering target, whole molecules and keep centered set groups and `t(k)`, all ahead of image runs**)** |
| Paint | colors, radii, line styles, materials, opacity | a style revision only (change 6) |

The candidate cache records its input identity (the read generation and the candidate-class fields' hash), the reach it
was searched at (`h_reach`) and the frames it covers. A tuning change with `h ≤ h_reach` on covered frames reuses it (the
far rule does not depend on the reach, so the answer is the same as a fresh search); a larger `h`, or a frame the cache does not cover (none in phase 4; evictions
come in phase 5), re-runs pass 1 for those frames.

### 5.2 The run's output and the per-frame seam (lead, R10)

**The run scene.** The run compiles to one `RunScene` (`engine/run-types.ts`): the v6 records (§6.1) with frame runs
instead of one frame. Every point, atom, bond, cluster and arrow record carries `runs: Run[]` (half-open, sorted,
disjoint): the frames it is drawn on. A polyhedron record is one hull identity, so its key's `<ligands>|<faces>` part
names it and its `runs` are that occurrence's frames. Static per record: key, entity, rule, ligands and topology, the
material ids, and for an atom point its atom and `n`. Per frame, flat arrays over the run: the lattice `L_k`, the
origin, the translation `t(k)` (from the placement context) and the display box. A point's position at frame k is
`(p(k) + n + t(k)) · L_k` from the frames themselves; a computed point is the centroid of its members' positions. Materials
and `rules` are as in v6. **Sampling** is one pure function, `sampleRun(run, frames, sample) → SceneV6` (§6.4): the records
whose runs contain k, positions interpolated at `α_eff` (§2), the outlines and origin at the effective sample. At
N = 1 for a run, `sampleRun(run, frames, k = 0)` is the run's frame 1 (centered, unsnapped).

**The pair test (the seam).** The rule book decides whether a rule draws a pair in three places: bonds
(`rules/bonds.ts`: `findBonds`, `closingBonds`, `completeLigand`), polyhedron links (`rules/polyhedra.ts`) and cluster and
ring edges (`compile/clusters.ts`), each with `withinWindow(min, max, distance)`. They take a `PairTest` instead:
`(rule, a: Site, b: Site, neighbor) → boolean`. The static compile passes today's window test, so its output does not
change. The run passes the machine's answer for (the pair's atoms, its unwrapped-basis shift `S = n_b - n_a`, the rule) on
frame k. The frame-k neighbor graph is built from the frame's candidates (§5) on the unwrapped basis, so a neighbor's
shift is `S` and every pair a machine holds is in it (`R` covers the hold bound).

**Frame facts.** The one-frame driver (`engine/assemble-frame.ts`) is split into the facts of a frame and the stages
that read them. `FrameFacts` = the frame's sites (positions at `p(k) + n + t(k)`), its placed images (§2), its neighbor
graph, its `PairTest`, and the hull occurrence for each (center image, polyhedron rule). For a structure the facts come
from the geometry as in 4b (window test, hulls built on the frame). For a run they come from the settled stages: image
runs at k, the machines at k, the epochs' occurrence covering k (§5). The stages (§4 stages 5 to 13) are the same code for both.
**The run's assembly** is the stages on each frame's facts, then a merge by instance key: a record's runs are the frames
its key appears on. Static fields of one key agree on every frame by construction (they are functions of the key, the
rules and the paint), which a test checks.

**Without history (§7).** `compileFrame(k, context)` is the stages on facts built from frame k alone with h = 0, m = 0, a
hull per frame and no fragments; the run in `history: false` mode, sampled at k, equals it. The structure path at N = 1
is the same function with `kind = "structure"` (snapped).

**R11 (lead, after Codex's review of R10).** R10 stands with these decisions:
1. **Graph = candidates ∪ held pairs.** The frame-k graph holds the frame's candidates and every (pair, S, rule) some
   machine holds on k though it is beyond `R` (a gap debounce filled); such a pair's distance is computed from frame k's
   positions. Fragments, epochs, clusters and rings read the same machine runs, so every consumer sees one edge set.
2. **`PairTest` is eligibility only:** `(rule, a, b, S) → boolean` with `a` and `b` the actual images and `S` the edge's
   unwrapped shift. Distances stay in the graph at Float64 from positions, and the graph keeps today's order
   (index, then shift) and both directions (`-S` on reversal, self-image edges included), so `completeLigand`'s nearest
   partner and its ties are today's. Link machines are directed: (center atom, ligand atom, S, rule).
3. **One hull fact for every reader.** `FrameFacts.hullAt(center image, rule)` gives the settled, pre-style hull at any
   center image, inside placement or not; stage 6, `select.shell_of` and displacement shells all read it (none builds
   faces on its own). Epochs are built per center atom from the directed link runs, translation-invariant, and
   instantiated at a center image by its `n`. Explicit refs resolve through frame 1's `wrapShift` (`nFromRef`), never by
   wrapping the current site.
4. **Records carry segments.** A run record is its key and static fields plus `segments: {run, payload}[]`: frames with
   equal per-frame payload (topology faces, an arrow's anchor, and any other field the frame emits) form one segment;
   the merge compares the whole emitted record, so no list of "fields that may change" is needed. Sampling emits one
   v6 record per key from the segment covering k. Polyhedra keep the content suffix in the key (including adaptive occurrences).
5. **One material table per run**, shared by every frame's assembly, so a material id names one material for the whole
   run. Resolved highlight centers are deduplicated by image key (`[5, "5+0_0_0"]` is one center); the merge asserts
   instance keys are unique per frame.
6. **Without history.** `compileFrame(k)` builds its facts the run's way (unsnapped, candidates at the run reach, the
   run's far mask, current centering), with h = 0, m = 0, each frame's own hull and the key's `<epoch>|<hull>` = `0|0`.
   A copy is decided per frame by §4.1 (`n ≠ -floor(f(k))`), not by `wrapShift`. Only the structure path snaps.
7. **Pair windows outside the seam keep their roles:** frame-1 membership (§3, `bondsDrawing` in `groups.ts` and
   `compile/molecules.ts`) passes the raw window test; coordination and size bounds, ring flatness, hull shape and the
   arrow norm cutoff are not pair windows and do not change.
8. **Order.** Each collection of a sample is ordered by rule index, then instance key; this is the pickable order of
   §6.3. The run reads the normalized `Frame` (with its origin), not `TrajectoryFrame`.
9. **Outlines at a sample** are computed by the sampler from the sampled positions of the atoms with a sphere (§2),
   not interpolated from stored boxes.
10. **Limits after debounce.** The window's start and hold tests do not include the Cartesian limits; the image runs
    are debounced on the window alone, then each image is cut on exactly the frames it is outside a limit (§2). 4d.6
    separates the limits from `atomShiftTests`.

**R12 (lead, after Codex's review of R11).**
1. **The settled edge set.** On frame k a (pair, S, rule) is an edge when its machine's runs contain k and neither atom
   is far on k. Every consumer reads this one set: the frame graph (R11.1), fragments, epochs, clusters and rings. The
   machines' runs are not changed by the masks; debounce may bridge a masked frame, and on that frame the edge is absent
   for everyone.
2. **Material ids are a function of the definition** in the engine: the base material name and a hash of the exact
   definition (`<base>#<8 hex digits of FNV-1a over its JSON>`), so a run's table and `compileFrame`'s fresh table give
   one id for one material. This replaces R11.5's shared-table argument for identity (the shared table stays, as a
   cache).
3. **Copy, per frame (corrects R11.6).** An atom placed alone is a copy when `n ≠ -floor(f(k))`; a member of a group
   placed by its center takes its group copy's status: a copy when the center's shift is not `-floor(c(k))` (§4.1).
4. **The explicit-ref exception per (center, rule).** Stage 6 looks up `hullAt(center, rule)` for every highlighted
   center and every rule that has no hull there from the placed pass; a center found by one rule does not skip the
   others.
5. **The pair test carries the graph's distance:** `(rule, a, b, S, distance)`. The static compile tests the window on
   that distance (the graph searched on source positions), never one recomputed from snapped images. The frame graph
   has one neighbor entry per directed geometric edge however many rules hold it.
6. **Occurrence identity.** An adaptive hull starts a new occurrence when its emitted faces change, winding and
   double-sided faces included.
7. **Order of the other collections.** Points, atoms and arrows by instance key; topologies in their owners' order;
   bonds, polyhedra and clusters by rule index, then key (R11.8). `compileFrame` and `sampleRun` share one ordering
   function.
8. **Ownership.** `assemble-frame.ts` changes in sequence: 4d.4 updates its rule-book calls (window test passed through,
   no behavior change), 4d.6 its window calls, 4d.8 splits it. 4d.9 owns `context.ts` and `centering.ts` changes
   (groups computed outside the context; centering skips far atoms). The candidate interface lives in
   `engine/machines/distances.ts` and `engine/run-candidates.ts`, both in the engine, so 4c's deletion of
   `motion-compile` leaves it. 4c owns handing the normalized `Frame` (with origin) to the run in production.

**R13 (lead, after Codex's review of R12).**
1. **Material ids are the definition itself (replaces R12.2's hash, which collides):** `<base>|` followed by the
   definition's values in a fixed order (`type`, the four `base_color` components, `roughness`, `metallic`, `alpha`),
   each number in JavaScript's shortest round-trip form, joined by `,`. Two ids are equal exactly when the definitions
   are; no table state enters the id.
2. **A document lists only the materials its records use,** in the sample and in `compileFrame` alike; nothing is
   resolved ahead (the arrow material appears only with an arrow).
3. **A far reference.** When no member of the centering reference (its group, or with history its fragment) is drawable
   on frame k, `t(k) = t(k-1)`; on frame 1 it is 0. A drawable member is one not far on k.
4. Stage 6's summary (§4) reads with R12.4: the highlighted-center fallback is per (center, rule). Topologies are ordered
   polyhedron owners first, then cluster owners, each in its owners' order (R12.7). The 4d.6 row includes
   `web/test/engine/window.test.ts`; fragments (4d.5) and epochs (4d.7) read the settled edge set (R12.1), not raw
   machine runs.

**R14 (lead, building 4d.5).** An infinite group (§3, winding) never splits into fragments, like a residue-only group:
its atoms are placed alone, so a partition would change nothing drawn. Every group appears in the partition; one that
does not split maps to its lowest atom.

**R15 (lead, building 4d.7).** Settled from 4d.7's choices:
1. "Emitted faces change" (R12.6) compares the set of oriented faces (each face's winding kept, back faces included),
   not their list order: a hull library may list the same faces in another order when coordinates move by rounding.
2. An adaptive occurrence ends on a frame that draws no hull (a line, or coordination bounds failing); the next hull
   starts a new occurrence. A locked occurrence runs from its epoch's first non-line frame to the epoch's end.
3. A hull's ligands are ordered by (ligand atom, S), and its faces index that order; an epoch with fewer than three
   ligands draws no hull.

**R16 (lead, building 4d.9a).** Settled from 4d.9a's choices:
1. Occurrence numbers: an epoch is numbered by its order among the spans of its (center atom, rule), from 0; a hull by
   its order within the epoch. R55.2 supersedes occurrence numbering with the content suffix in §6.2.
2. Frame-1 membership (§3) reads frame 1's candidate graph through the raw window test (R11.7); the candidates reach
   every bond rule's window, so it sees the pairs a separate search would.
3. The run's warnings are returned in the run scene's header, deduplicated, in the order first raised.
4. `rules`, `made_up_box` and `source_comment` are frame 1's (a run's made-up box is frame 1's, §2).

## 6. Scene schema v6 (E§5)

One version, `SCENE_SCHEMA_VERSION = 6`, defined once in `src/gemmy/scene_version.json`: package data of the wheel, read
by `model/scene_file.py`, and imported by `web/src/core/model/scene-version.ts`, the one TS source the page and the
standalone TS tests use.

### 6.1 The wire schema (R2, frozen)

Top level, every field required, none nullable unless marked:

`schema_version`, `cell`, `origin` (the sampled frame's source origin), `display_box`, `made_up_box`,
`source_comment` (string, may be empty), `rules`, `materials`, `points`, `topologies`, `atoms`, `bonds`, `polyhedra`,
`clusters`, `arrows`.

- **`cell` and `display_box` (R3):** today's `CellBox`, `{origin: [x, y, z], vectors: [[...], [...], [...]]}` (vectors
  as rows); `cell.origin` is the zero vector (the cell-origin frame), `display_box` is the window at the effective sample.
- **`materials` (R3):** today's map from material id to `MaterialStyle` (`type`, `base_color`, `roughness`, `metallic`,
  `alpha`), unchanged.
- **`rules` (R3):** `{bonds: [...], polyhedra: [...], clusters: [...]}` in config order; an entry is the rule's name, or
  `null` for an unnamed polyhedron or cluster rule (both legal today); an unnamed bond rule is `"a-b"`. A primitive's
  `rule` is the index into its list.
- **`points`:** `{key, element, label?, position, fractional, ref}`. An atom image's key is `"<atom>@<n0>,<n1>,<n2>"`
  (unwrapped-basis `n`, member offset included); a computed point's is `"c:" + its cluster's key`. `position` is actual,
  in the cell-origin frame; `ref` is what the user types (§1.2), empty for a computed point.
- **`topologies`:** `{key, kind: "hull" | "ring", points: [point key...], faces: [[i, j, k]...]}`; face indices are into
  the record's own `points`. **(R3)** Its key is `"t:" + the instance key of the primitive that owns it`. **(R4)** A
  polyhedron's hull lists its `ligands` in their order; a cluster's hull (a molecule cluster, built over its members as
  `compile/clusters.ts` does today) lists its `members` in their stored order; a ring lists its `members` in their stored
  order (§6.2), then its centroid.
- **`atoms`:** `{key, point, radius, material}`, with `key` equal to its point key.
- **`bonds`:** `{key, entity, points: [a, b], rule, radius, line_style, material}` or the same with `materials: [m_a, m_b]`
  instead of `material`. `materials[0]` belongs to `points[0]`, the canonical first endpoint.
- **`polyhedra`:** `{key, entity, name, center, ligands, rule, topology, mode, material}`. **(R4)** `name` is the drawn
  name as today's primitive stores it (`FeO6` for an unnamed rule, from `rules/polyhedra.ts`), so a scene opened from
  JSON writes and matches the same address.
- **`clusters`:** `{key, entity, members, centroid, rule, topology, material}`.
- **`arrows`:** `{key, entity, point, vector, mode, anchor, radius, material}`.

**Settled while building 4-1a (lead, R6):** `cell` is never null (a file with no cell has the reader's made-up box,
§2); a computed point has `element` and `ref` empty and a `fractional` from its position; a molecule cluster's
`centroid` is a computed point in `points` though its hull topology does not list it; a topology key must name an
existing polyhedron or cluster that refers to it (the validator checks the owner, not only the format).

**Settled while building 4b.3 (lead, R8):** `made_up_box` is nullable: `null` when the file has a cell, else the
reader's made-up box (then equal to `cell`). Its presence is what marks the box as made up (§2: open axes, the unit-cell
outline starts hidden); 4-1's fixtures and 4b.3's driver had filled it with the cell for a file that has one, which
loses that mark.

A two-color bond and a ring:

```json
{"key": "3@0,0,0|7@1,0,0|0", "entity": "3|7|1,0,0|0", "points": ["3@0,0,0", "7@1,0,0"], "rule": 0,
 "radius": 0.12, "line_style": "solid", "materials": ["m4", "m9"]}
{"key": "0|1@0,0,0|2@0,0,0|5@0,1,0", "entity": "0|1@0,0,0|2@0,0,0|5@0,1,0", "members": ["1@0,0,0", "2@0,0,0", "5@0,1,0"],
 "centroid": "c:0|1@0,0,0|2@0,0,0|5@0,1,0", "rule": 0, "topology": "t:0|1@0,0,0|2@0,0,0|5@0,1,0", "material": "m6"}
```

**No style table in the file (lead, R2).** Each primitive carries its resolved `material`, radius and line style, as
today; the page's style table is an in-memory revision. End state §5.6 is corrected in this commit. A path tracer reads the
resolved materials.

### 6.2 Keys (R2)

- **Grammar.** Atom image `"<atom>@<n0>,<n1>,<n2>"`; images compare by atom, then `n` lexicographically.
- **Rule identity.** At runtime a primitive names its rule by session rule id, stable when an earlier rule is deleted.
  The file's `rule` and every `<rule>` inside a key are the rule's index in config order, mapped from the session id at
  serialization. Live selection never uses file indices.
- **Bond.** Instance key `"<pointA>|<pointB>|<rule>"` with the smaller image first (a self-image pair: the one whose
  `S` has a positive first nonzero component). Entity `"<A>|<B>|<S0>,<S1>,<S2>|<rule>"` with the same order.
- **Polyhedron (R55.2).** The instance key for a run with history is
  `"<center point>|<rule>|<ligands>|<faces>"`. Ligands are relative image keys `atom@S0,S1,S2` separated by `;`
  in ligand order. Faces are comma-separated ligand indices for each oriented triangle, with triangles separated by `;`.
  Each triangle starts at its lowest ligand index and keeps its winding. The face list has a canonical order. An epoch
  uses the center, rule and ligand set. A recurring hull uses the same instance key with another segment.
  A static scene or history-off compile uses `"<center point>|<rule>|0|0"`. Readers also accept the previous
  integer epoch and hull suffix of saved scenes. The entity key is `"<center atom>|<rule>"`.
- **Cluster and ring (R3).** One canonical order is applied to the instance's own member points and stored: a cluster's
  `members` sorted by image; a ring's `members` in cycle order, starting at its smallest image and going toward the
  smaller of that member's two neighbors. The instance key is `"<rule>|<members joined by |>"`; the topology's `points`
  follow `members`, then the centroid for a ring only **(R5**: a molecule cluster's hull has no centroid point, as
  today's `pipeline.ts`**)**, and its faces index that list. The entity is the same order on members shifted so
  the smallest atom has `n = 0`; when that atom occurs more than once, each of its occurrences is tried and the smallest
  resulting list is kept. The entity is `"<rule>|<that list>"`.
- **Atom.** Entity `"<atom>"`. **Arrow (R3, R4, R5).** Instance key `"<start point>|<group>"` (§4.1); entity
  `"<atom>|<group>"`, the group being the shell group's index in §4.1's order (0 when there is one group): end state's
  atom-and-request identity, with the group as the request.
- **Uniqueness (R4).** Instance keys are unique per collection. Entity keys are not: periodic copies, epochs and hull
  occurrences of one entity share it, which is what lets selection follow an object across folds.

### 6.3 Selection and legacy links (R2)

Live selection holds an entity key and resolves it against the shown document. The address keeps its frozen strings
(docs/ui.md, "Selection in the address"), today's `selection-rules.ts` format, both ways **(R3)**. The writer turns the
selected entity into a string as today: `atom <ref>`, `bond <ref> <ref>` with the bond's endpoints in its stored order
(§6.2), `polyhedron <center ref> <name>` with the record's stored `name`. A separate decoder, on load, turns a string into an entity key:

- `atom <ref>`: the atom image whose point carries that `ref` (R18.1: matched on stored refs, no `wrapShift`). If that exact image is not drawn,
  selection clears, as today (no fallback to another image).
- `bond <ref> <ref>` **(R3)**: the first bond in pickable order whose endpoints match the refs in that exact order, as
  today's `locate`; the stored order is canonical (§6.2), so a v5 link written in the other order no longer matches and
  selection clears (change 22). Two additive rules on one pair resolve to the first.
- `polyhedron <center ref> <name>`: the first polyhedron in pickable order at that center whose drawn name equals
  `<name>`, compared with each record's stored `name` **(R4)**.
- Ring links that name a v5 centroid id (`pN`: a point with no ref is named by its id today) no longer resolve, since v6
  has no positional point ids (change 22).

### 6.4 Validation and sampling (R2)

- **Validators** (Python and TS, same commit): unknown keys are errors; instance keys unique per collection; every point, material,
  topology and rule reference resolves; face indices are within their topology; a bond has exactly one of `material` and
  two-element `materials`; every key and entity parses by §6.2's grammar.
- **The committed sample.** Defined in 4-1, before any consumer: `{topology revision, style revision, k, α_eff}`, what the
  canvas shows now, never the requested play head time. Picking, the card and exports read it. Sampling it gives the
  primitives whose runs contain k, the hull occurrence at k, positions interpolated at `α_eff`, the outlines at the
  effective sample (§2) and frame k's origin; conversion to v6 is a pure function of the sample. Leased and bounded
  sampling come in phase 5. **(R3)** 4e owns publishing it: the stage's motion (`app/stage/trajectory-motion.ts`) publishes
  the sample it drew each frame, and a browser test checks that an export while playing matches the drawn frame. 4e also
  adds the export menu's "Scene (scene.json)" action (`app/shell/export.ts`), which writes v6 from the sample.
- **Export later, kept possible (owner, 2026-12-05; not built in phase 4):** an export panel or mode with its own tunable
  options (like the style panel), multi-frame and clip export, and path-traced export. A clip is a range of committed
  samples of one revision (long clips need phase 5's leases); a path tracer reads the same keyed document; export options
  are one settings object an export panel can edit, not arguments of menu items.

## 7. Tests

- **N = 1 parity (R2).** The engine at one frame equals today's static compile on every fixture, compared through a
  normalizer: it maps v5 positional ids to v6 keys, splits clusters out of the polyhedron array, orders each collection by
  key, puts bond endpoints and their material halves in canonical order, and compares hulls per (center, rule) (one
  occurrence at N = 1). Differences only where transition §8 names a change.
- **Frame k without history (R2).** Both sides run in one explicit mode, `history: false`: h = 0, m = 0, a hull built per
  frame (no epoch lock), no fragments, no reference switching. `compileFrame(k, context)` with the run's placement context
  (frame-1 membership, offsets and `wrapShift`, reference, target, rules, selection, highlights, displacements) equals the
  run's frame k in that mode. It replaces the bake/static differential (`build/motion-compile` differential tests).
- **Python and TS** compile the same v6 document for each fixture (4g).
- **History** (hysteresis, debounce, band, image debounce, epochs, fragments, rejoins) has its own machine tests; step 7's
  findings and the parked hidden-center case (`r2-hidden-center-wander`) become engine tests (4d).
- **Behavior fixtures (R3).** Each change in transition §8 that phase 4 lands gets its fixture in the step the table
  names: the engine's changes (8 to 11, 13 to 15, 17, 18, 20, 21) against the inactive engine in 4b and 4d, each in its own
  commit before the switch (change 15 in both: its one-frame parts, residues per atom and the open-axis outline, in 4b;
  its pulls over the run in 4d; change 3's retired bake rule in 4d); 6 and 19 in 4c, 12 and 22 in 4e, 23 in 4g, since those need the production paths.
- **Goldens** are keyed: `tests/fixtures/*/scene.golden.json` move to v6 in 4c's switch commit, which carries only the
  production golden updates, every diff explained by a change already pinned by a fixture.

## 8. Steps (R2)

Homes: the engine is a new area `web/src/build/engine/` (layer 4, beside `motion-compile`, which it replaces); the
one-frame entry stays `build/compile/` until 4c, then calls the engine. The Python twin stays `src/gemmy/compile/`.

| Step | What | Files (disjoint) | Done when |
|---|---|---|---|
| 4-0 | This contract; end state §4.2 (additive rules) and §5.6 (no style table) corrected | docs | re-reviewed by Codex |
| 4-1 | Shared interfaces and the inactive v6 path: v6 types, the version file, both validators, v6 test fixtures, the placement context type (centered coordinates, `wrapShift`, fragment anchors), the committed sample type; readers report `origin`, `made_up_box` and (Python) residues | `engine/types.ts`, `core/model/scene-v6.ts`, `core/model/scene-version.ts`, `src/gemmy/scene_version.json`, `pyproject.toml` (package data), `src/gemmy/model/scene_v6.py`, `src/gemmy/readers/record.py` and the readers, `read/structure/structure.ts`, `tests/fixtures-v6/` | validators pass on the v6 fixtures; nothing reads v6 yet |
| 4a.1 | Window and images: bounds, half-open centers, open axes, start and hold, image debounce, limits, outlines, changing cells and stepping intervals | `engine/window.ts`, `engine/transform.ts` | table tests of §2's cases |
| 4a.2 | Placement groups: membership with the per-atom residue fallback, offsets, winding, residue half-ties | `engine/groups.ts` | the winding, `.95/.05` and mixed-system fixtures |
| 4a.3 | Keep centered: reference, target, translation per frame, against 4-1's context type | `engine/centering.ts` | uncut-open-axis and tie fixtures |
| 4a.4 | Integration: the placement context built from 4a.1 to 4a.3 | `engine/context.ts` | `wrapShift` and near-face fixtures |
| 4b | The per-run part at N = 1 in the §4 order, keyed; behavior fixtures 9, 10 and 15's one-frame parts | `engine/assemble*.ts` | N = 1 parity on every fixture |
| 4d | The machines over N frames: candidates, drawing and link machines (a copy in `engine/machines/`; the live bake keeps its own until 4c), images, fragments, epochs and hulls, pulls; behavior fixtures 3 (the run's far rule), 8, 11, 13, 14, 15's pulls, 17, 18, 20, 21 (rows in §8.2) | `engine/run*.ts`, `engine/machines/`, `engine/sample.ts`, `engine/frame-facts.ts`, `engine/assemble*.ts`, `engine/window.ts`, `engine/context.ts`, `engine/centering.ts`, the rule book's pair test (4d.4) | frame-k-without-history, the history tests, the hidden-center case |
| 4g | Python twin of the one-frame compile, v6; change 23 | `src/gemmy/compile/` | Python and TS documents equal |
| 4e | The page reads keys: picking to instance keys, the address writer and decoder (§6.3), the card's "not drawn", rule reveal by id, the committed sample published, exports from it, the scene.json action; change 22's fixture | `app/stage/picking.ts`, `app/stage/selection-key.ts`, `app/stage/selection-rules.ts`, `app/stage/share.ts`, `app/stage/readout.ts`, `app/stage/trajectory-motion.ts`, `app/react/selection-card.tsx`, `app/tab/style-pick.ts`, `app/shell/export.ts` and the export modules | browser tests of selection across a fold, of an export while playing, and the three browser tests parked with the hidden-center fix |
| 4c | The switch: v6 written and read everywhere, the engine on, the production goldens, `motion-compile` and the static assembly deleted; changes 6 and 19 activated with their fixtures | all writers, readers, validators, `build/compile/` | the full check and browser suites green; changes 6, 8 to 15 and 17 to 23 each named |
| 4f | The presenter a pure sink: attach, swap and selection resolution move into session steps | `app/stage/presenter.ts`, `app/tab/` except `style-pick.ts` | presenter has no scene logic |

4-1 comes first. 4a.1, 4a.2 and 4a.3 then run in parallel against its types; 4a.4 needs all three. 4b needs 4a.4; 4d needs
4b; 4g needs 4b and 4d settled; 4e can start on 4-1's committed sample and 4b's keys; 4c needs all of them; 4f follows 4c.

Size: the page is held at 35,000 to 40,000 production lines (phase 3 §5); 4c deletes `motion-compile` (about 3,000 lines)
and the static assembly, and each step reports its line delta.

### 8.1 Step 4b, split (lead, 2026-12-05)

4b ports today's `build/compile/pipeline.ts` assembly to keyed v6 records at N = 1. The stage helpers it already calls
(`build/rules/`, `compile/selection.ts`, `compile/clusters.ts`, `compile/displacements.ts`, `compile/labels.ts`) are
called, not copied; what changes is where the images come from (the engine's window and placement context instead of
`windowOf`) and how primitives are named (§6.2 keys instead of positional ids).

| Sub-step | What | Files | Needs |
|---|---|---|---|
| 4b.1 | The §6.2 key and entity builders: image key and its order, bond (canonical end order, self-image rule), polyhedron, cluster and ring (canonical member order, entity on the shifted list), arrow, topology (`"t:"` + owner) | `engine/keys.ts` | 4-1 |
| 4b.2 | The parity normalizer (§7): a v5 `CompiledScene` and a v6 document to one comparable form, by refs; test support, not engine code | `web/test/support/scene-normalize.ts` | 4-1 |
| 4b.3 | The keyed assembler (points, atoms, bonds, solids, arrows, materials, topologies, with today's dedup and coverage rules) and the §4 stage driver at N = 1 | `engine/assemble.ts`, `engine/assemble-frame.ts` | 4b.1 |
| 4b.4 | N = 1 parity on every fixture under `tests/fixtures/` that compiles today; each difference named by transition §8 | `web/test/engine/parity.test.ts` | 4b.2, 4b.3 |
| 4b.5 | Behavior fixtures 9, 10 and 15's one-frame parts (residues per atom, the open-axis outline), each in its own commit | `web/test/engine/behavior-*.test.ts`, fixtures | 4b.4 |

The normalizer compares by refs, which both versions carry, so it needs no `wrapShift`: atoms by ref; bonds by their two
refs sorted and the rule; polyhedra by (center ref, rule) with ligand refs as a set and faces as sets of ref triples;
clusters by their sorted member refs (a v5 cluster is a polyhedron with no rule index); arrows by start ref, as a sorted
list; materials by their definition; positions within 1e-9.

**Settled while building 4b.5 (lead, R9):**
- The outline rule of §2 ("Outlines (R2)") is carried by the document's `display_box`: on an uncut open axis it is the
  extent of the images with a visible sphere, so the outline drawn from it is that extent.
- A member of a group placed by its center takes the group's image; it has no window test of its own, so a member may
  sit outside the window (the center decides, §3). The Cartesian limits still cut each image (§2).
- Change 10's fixture uses `complete = "none"`, so that it pins placement (stage 3) and not the pull of stage 9.
- A residue member's far image (an unbonded member whose group has a bonded atom elsewhere) is not yet pinned; 4d's
  pull fixtures take it up.

### 8.2 Step 4d, split (lead, 2026-12-05; R11)

| Sub-step | What | Files | Needs |
|---|---|---|---|
| 4d.1 | Per-frame candidates and far masks (§5); the neighbor search injected | `engine/run-candidates.ts` | 4b |
| 4d.2 | The machines (§5, R11.2: links directed), on the candidate interface (pair key and Float32 per frame) | `engine/machines/` | 4b |
| 4d.3 | The run scene types with segments, and `sampleRun` (§5.2, R11.4, 8, 9) | `engine/run-types.ts`, `engine/sample.ts` | R11 |
| 4d.4 | The pair test seam (R11.2, 7) in the rule book and every caller outside the engine; the engine's call sites pass the window test unchanged; static output unchanged | `rules/bonds.ts`, `rules/polyhedra.ts`, `compile/clusters.ts`, `compile/selection.ts`, `compile/pipeline.ts`, `compile/molecules.ts`, `build/detect/` callers, the engine's call sites only | R11 |
| 4d.5 | Fragments from the settled bond edges (R12.1) on frame-1 groups and offsets, the partition debounce (§3) | `engine/run-fragments.ts` | 4d.2 |
| 4d.6 | Image runs over N: window, band, debounce, then limits (R11.10), per unit, given the context with `t(k)` and the far masks | `engine/run-images.ts`, `engine/window.ts`, `web/test/engine/window.test.ts` | 4d.1, 4d.5 |
| 4d.7 | Epochs and hull occurrences per center atom, translation-invariant (R11.3), from the settled directed link edges (R12.1) and frame positions | `engine/run-epochs.ts` | 4d.2 |
| 4d.8 | Frame facts (R11.1 to 3, 6): the split of `assemble-frame.ts`, the run's facts at k, `compileFrame`, the shared material table and highlight dedup in `assemble.ts`, the merge into segments | `engine/assemble-frame.ts`, `engine/assemble.ts`, `engine/frame-facts.ts`, `engine/run-assemble.ts` | 4d.1 to 4d.7 |
| 4d.9 | The run graph in §5's order (groups, fragments, `placementContext` with the partition, image runs, epochs, assembly); frame k without history; the history tests; behavior fixtures 3, 8, 11, 13, 14, 15's pulls, 17, 18, 20, 21; the hidden-center case | `engine/run.ts`, `web/test/engine/run-*.test.ts`, fixtures | 4d.8 |

### 8.3 Step 4g, split (lead, 2026-12-05)

4g ports the engine's one-frame path to `src/gemmy/compile/` as a v6 path beside today's v5 pipeline, which stays the
writer until 4c switches it. As in 4b, the stage helpers Python already has (`bonds.py`, `polyhedra.py`, `clusters.py`,
`selection.py`, `displacements.py`, `labels.py`, `materials.py`, `rule_styles.py`) are called, not copied. Python
compiles a structure (frame 1 of a file), so there is no centering and `t = 0`.

| Sub-step | What | Files | Needs |
|---|---|---|---|
| 4g.1 | The §6.2 key and entity builders, twin of `engine/keys.ts`; the keyed assembler, twin of `engine/assemble.ts`: material ids as definition text (R13.1), only used materials (R13.2), highlight dedup, record order (R12.7) | `compile/keys.py`, `compile/assemble.py`, `tests/py-compile/test_keys.py`, `tests/py-compile/test_assemble.py` | 4b |
| 4g.2 | One-frame placement, twin of the one-frame parts of `engine/window.ts`, `engine/groups.ts` and `engine/context.ts`: atoms inclusive, centers half-open, open axes, limits, `display_box` (R9's open-axis outline), membership with the per-atom residue fallback, offsets, winding, residue offsets by `floor(x + 0.5)` (change 23), `wrapShift`, the whole-molecules default by the file's kind | `compile/window.py`, `compile/groups.py`, `tests/py-compile/test_window.py`, `tests/py-compile/test_groups.py` | 4b |
| 4g.3 | The §4 stage driver on 4g.1 and 4g.2, twin of `engine/assemble-frame.ts` with `structureFacts`: `compile_structure_v6`; the two named differences (§4) aligned to the TS order in this path only | `compile/assemble_frame.py` | 4g.1, 4g.2 |
| 4g.4 | Python and TS write equal v6 documents for every fixture `tests/ts_compile_parity.py` covers, through a TS entry that runs `compileStructureV6`; change 23's fixture | `tests/py-compile/test_v6_parity.py`, `web/test/entries/engine.ts`, `tests/fixtures/behavior-residue-half-tie/` | 4g.3 |

Equal means equal after JSON round trip: keys, entities, references, rule indices, faces and material ids exactly;
positions, fractions, radii and vectors within 1e-9. A material id writes its numbers as JS `String(n)` does (R13.1), so
Python formats them with one helper that matches it (`1` not `1.0`, `1e-7` not `1e-07`, shortest round trip). Python
readers that give no residues today report them where the TS readers do (§3); where ASE has none, the parity case
names the reader difference and is skipped with that reason, not hidden.

### 8.4 Step 4e, re-cut (lead, R17, 2026-12-05)

R2 let 4e start before 4c. It cannot wire the page: until the switch the page draws v5 primitives, which have no
keys, so picking cannot return an instance key, the card cannot test "not drawn" against a v6 sample, and an export
from the committed sample has no v6 document to read. The page's change from v5 to v6 is one change (every consumer of
the drawn scene at once), so the wiring belongs to the switch. 4e is cut in two:

| Sub-step | What | Files | Needs |
|---|---|---|---|
| 4e.1 | Pure, over a `SceneV6` and the placement context: the address writer (entity to `atom` / `bond` / `polyhedron` string, §6.3), the decoder (string to entity key, on stored refs, R18.1, first in pickable order), `locate` by entity in pickable order, the "not drawn" test (an entity with no record in the sample), rule reveal by rule index to session id (no serializer, R18.3); change 22's cases as unit tests | `build/selection/` (new, layer 5: `address.ts`, `locate.ts`), `web/test/selection/` | 4b, 4d |
| 4e.2 | The wiring, inside 4c's switch: picking to instance keys, `selection-key.ts` and `selection-rules.ts` replaced by 4e.1, the card's "not drawn", the stage publishing the committed sample it drew, exports reading it, the "Scene (scene.json)" action; the browser tests of selection across a fold, of an export while playing, and the three parked with the hidden-center fix | the 4e row's files | 4e.1, 4c's engine-on commit |

4c's row then reads: needs 4g and 4e.1, and lands 4e.2 with its page switch. 4c gets its own split before it starts.

**R18 (lead, from Codex's review of R17).**

1. **The address works on stored refs, per instance.** 4e.1's decoder matches a link's refs against the document's
   point `ref` fields, so it needs no `wrapShift` and works on a standalone `scene.json`. It returns the matched
   instance key with its entity, and the writer writes the selected instance's own refs, so a link to a later copy
   reopens on that copy. A test links to a copy that is not first in pickable order.
2. **Rule identity at the boundary.** Entity and instance keys in a document carry config indices (§6.2). Live
   selection holds the same keys with each rule index replaced by the session rule id. 4e.1 converts both ways with
   the session ids, in config order, of the revision that drew the sample. Deleting an earlier rule then cannot rebind
   a selection to another rule.
3. **No serializer in 4e.1.** The scene.json action writes the sampled `SceneV6` as it is; 4e.2 owns it. 4e.1 imports
   only `core/model/scene-v6.ts`; `build/selection/` goes into the layer, band and public-module tables of
   `docs/architecture.md` and `tests/always/test_ts_boundaries.py` in 4e.1's first commit.
4. **4e.2 is part of 4c's engine-on commit**, not a step after it. Its files add `app/stage/stage.ts` (address
   restore), `app/stage/presenter.ts` (selection re-resolution) and `app/react/export-menu.tsx` (the action). The
   engine is layer 4 and already imports `build/compile/`, so 4c calls it from a higher-layer entry; 4c's split names it.
5. **`made_up_box` (corrects R8).** For a file with no cell it is the reader's made-up box: `origin` is the made-up
   corner and `vectors` equal `cell.vectors` (TS `assemble-frame.ts`, as built). `cell.origin` stays zero.
6. **4g's reader handoff is its own row, 4g.0** (below). The stages of 4g.3 also own the header and file inputs:
   the label and vector loaders, the graph on source positions, the far masks, file indices, the membership cutoff
   (separate from the drawing cutoff, `engine/groups.ts`), and the residue-aware Auto scheme
   (`color_schemes.resolve_scheme`, as `build/schemes/structure-kind.ts`).
7. **Equality (replaces §8.3's paragraph).** Hull faces compare as the current parity suite compares them: facets as
   sets of point keys, winding checked by orientation (SciPy and TS quickhull may pick different diagonals on one
   facet); ring fans compare exactly. Every geometric number (positions, fractions, cell and box vectors and origins,
   the source origin, radii, vectors) compares with an absolute tolerance of 1e-9 per component; every other field
   compares exactly. Material ids: built as `assemble.ts`'s `DefinedMaterials` builds them (the base's type, roughness
   and metallic, the color as resolved, its alpha), with no 4-decimal variants and no alpha tolerance (those belong to
   the v5 `MaterialTable`; corrected while building 4g.1), numbers as JS `String(n)` over binary64: `-0` → `0`, fixed from 1e-6 to below 1e21, exponent form
   outside (`1e-7`, `1e+21`).
8. **The join.** 4g.2 owns `display_box`; 4g.3 calls it with the fractions of the visible spheres. Highlight dedup sits
   where TS has it (`assemble.ts` or `assemble-frame.ts`); the twin mirrors that file. 4g.4's cases are
   `tests/ts_compile_parity.py`'s case list (fixtures, examples, LAMMPS inputs and scheme variants) plus the residue
   half-tie case registered directly in the test (the harness's discovery only finds `POSCAR*`).

| Sub-step | What | Files | Needs |
|---|---|---|---|
| 4g.0 | Python readers give TS's frame-1 inputs: frame 1 on ASE's generic path (not `index=-1`), residue identity by membership as chemfiles gives it (not the bare sequence number, which repeats across chains), source atom labels for PDB and GRO, the made-up corner kept | `src/gemmy/readers/`, `tests/readers/` | R18 |

4g.3 then needs 4g.0, 4g.1 and 4g.2.

**R19 (lead, from Codex's re-review of R18).** R18.7's correction (23f5667a) closes the material blocker.

1. **The rule-id handoff is 4e.2's.** 4e.1's converter takes the per-kind session id lists as plain input. 4e.2 (in
   4c's engine-on commit) produces them for the revision that drew the committed sample: the config history keeps, per
   revision, the session ids of each rule list in config order; the panel reveal maps the selected id to the current
   row by id, not by index. Its browser test deletes an earlier rule while a sample of the older revision is on
   screen, and the selection stays on its rule.
2. **PDB and GRO go through ASE in Python** (fastatoms rejects them); 4g.0 routes them there in the normal entry
   whatever backend the process chose, and makes both the labels and the elements equal TS's chemfiles path
   (`read/binary/chemfiles.ts`, its element fallback included). The residue half-tie parity case reads through the
   chemfiles-capable TS path, not the fastatoms reader the parity harness uses today.
3. **Winding on both sides.** 4g.4 checks the winding of every hull on both documents before it compares facets.

**R20 (lead, building 4e.1).**

1. **Entity lookup takes the collection.** Entity keys of different collections can share a shape (an arrow's
   `"<atom>|<group>"` and a polyhedron's `"<center>|<rule>"`), so every lookup names its collection; a key alone is
   never resolved by guessing its kind.
2. **Session rule ids contain no `|`** (the key separator), so a live key converts back without ambiguity. No session
   rule id exists in the page yet (rules are found by index today, `app/tab/style-pick.ts`); 4e.2 introduces them, kept
   in the config history beside each revision's config.
3. **4e.2's id lists** are, per kind, the session ids as plain strings in the config order of the revision that drew
   the sample, the order the document's `rules` lists use.
4. **docs/ui.md "Selection in the address"** still describes v5 (a point's id when it has no ref). 4e.2 rewrites it with
   the switch: in v6 every addressed point has a ref; only a computed centroid has none, and no address names it.

**R21 (lead, building 4g.0).** Python's PDB and GRO reads now equal the page's chemfiles reads (frame 1, residues by
membership, labels as the atom name, elements by the element column, else TS's `guessElement`). Residue ids differ
(TS: the lowest atom; Python: first-seen ordinals); only the partition and its order are compared. A PDB site's label
is now its atom name in the v5 Python path too; no golden covers a PDB compile. Parked, not phase 4: TS's
`guessElement` reads `FE` in a residue such as `HEM` with a blank element column as fluorine (its first letter);
Python matches it until the guess is fixed in both.

**R22 (lead, building 4g.3).** §4's two named Python differences were already gone in the helpers the v6 path calls:
the graph is built on the atoms as read, and the keyed assembler records a bond's dedup key before the style check.
The v6 path has three rules of its own where the v5 helpers differ, kept in `compile/assemble_frame.py`: the Auto
scheme by the file's kind (`structure-kind.ts`: residues or no periodic axis is a molecule), a selection with only
`shell_of` starting from nothing, and hull styles that keep their rule index. The far-atom note is the caller's (TS
`app/tab/structure-load.ts`), not the compile's; 4c's Python writer adds it the same way.

### 8.5 Step 4c, split (lead, R23, 2026-12-05)

The page reads the `scene.json` Python writes (`gemmy view`, `serve`, `?scene=`), so the two writers and every reader
of the wire switch in one commit. No v6-to-v5 converter is built (owner: no compatibility code). As for the engine and
the Python v6 path, every v6 consumer is first built **inactive, in new files beside the v5 ones**, with direct tests on
v6 inputs; then one switch commit points the entries at them, and a deletion commit removes the v5 path. The map of
every consumer (Codex, 2026-12-05) is the source of the file lists below.

**Decisions (lead).**

1. **The run compiles in the motion worker** (the existing outer worker, `build/motion/entry.ts`); the parse pool
   still decodes. The worker builds `PairSearch` from fastatoms once it is ready and keeps the run's caches. The main
   thread keeps playback, buffer updates, and publishing the committed sample it drew. The first switch searches the
   settled frames in the worker when the read is in; candidates during ingestion come later, only if profiling asks.
2. **Frames stay native.** The run and the sampler read the origin-bearing `Frame` (R11.8); both parse paths keep it.
   The worker settles the accepted prefix on end of file and on a later read error, carrying the error beside the run.
   A trajectory with one accepted frame still takes the run's rules.
3. **Edits reuse what they can (change 6).** `compileRun` today makes a fresh cache per call (`engine/run.ts` through
   `run-machines.ts`), so every edit searches again. The engine gets one cache object per run, held by the worker:
   a candidate edit searches the resident frames, a tuning edit reuses covered candidates (`canReuse`), an assembly
   edit reuses the settled machine runs, and a paint edit makes a new style revision only, resolving styles for every
   record's payloads over the run with no search, machine or topology work. A test pins each of the four.
4. **Drawing a run.** Slots are built once per run layout, keyed by collection and instance key, one per drawable
   payload variant (radius, line style, material, arrow anchor, face layout). At frame k each record's active segment
   is the one whose half-open interval holds k; positions are the interpolated unwrapped fractions at `alphaEff` plus
   the image's `n`, through `t(k)` and the lattice; a computed point is the centroid of its members' drawn positions.
   That math is one set of functions exported from `engine/sample.ts`, used by `sampleRun` and by the buffer updater,
   so a drawn frame and its export agree. The hot path writes keyed buffers and never builds a document; the document
   is built only on demand (picking, the card, exports) from the committed sample.
5. **A structure is a run of one frame for the page.** The static page draws a `SceneV6` through the same layout with
   one segment per record, so there is one drawing path. `build/compiler/entry.ts` (layer 5) stays the browser
   structure entry and calls the engine (R18.4).
6. **The switch is one commit** made on its own branch and merged as one squashed commit, since the intermediate states
   cannot be green. Deletion follows in its own commit, so the switch diff stays reviewable.

| Sub-step | What | Files | Needs |
|---|---|---|---|
| 4c.0 | Shared helpers out of the v5 modules, v5 still live: Python's common model types (vectors, `MaterialStyle`, `CellBox`, the strict base) into a neutral module both `scene_file.py` and `scene_v6.py` import; `bondCutoff` and `baseSitesOf` (TS) and the cutoff and constants (Python) out of the two `pipeline` files into the modules that own them, so the engines do not import the assembly that 4c.D deletes | `src/gemmy/model/` (new common module, `scene_file.py`, `scene_v6.py`), `compile/pipeline.py`, `compile/frame_facts.py`, `compile/assemble.py`, `build/compile/pipeline.ts`, `build/engine/frame-facts.ts`, `run-facts.ts`, `run-candidates.ts`, the rule-book home chosen | 4g |
| 4c.1 | Python's v6 file boundary and Blender's v6 traversal, inactive: load and save a validated `SceneV6` (dataclasses decoded with `from_dict`, as Blender needs); a render input that walks v6 records (atoms, bonds with two materials, polyhedra, clusters, arrows, the made-up box) to the backend Protocols | new modules in `src/gemmy/model/` and `src/gemmy/render/`, their tests | 4c.0 |
| 4c.2 | The engine's caches and the style revision (decision 3): one cache per run, reuse by edit class, paint as a style revision; the sampler's per-frame math exported (decision 4) | `build/engine/run.ts`, `run-machines.ts`, `run-candidates.ts`, `sample.ts`, `run-types.ts`, `web/test/engine/` | 4c.0 |
| 4c.3 | The run in the worker, inactive: a driver and its messages beside the bake's (open, frames, settle, edit, result, error), `PairSearch` from fastatoms, native `Frame` through normalize, the accepted-prefix flush | new files in `build/motion/`, `read/structure/normalize/normalize.ts` (keep `Frame`), `read/structure/neighbors.ts` (the search the worker injects), `web/test/motion/` | 4c.2 |
| 4c.4 | Drawing from keyed records, inactive (decisions 4, 5): the slot layout from a `RunScene` or a `SceneV6`, the per-frame update of matrices, solid vertices, edges and active ranges, the outlines at the effective sample | new files in `view/draw-data/` and `view/scene/`, `web/test/draw-data/` | 4c.2 (the exported math) |
| 4c.5 | Session rule ids (R19.1, R20.2, 3): each rule gets a session id with no `|`; the config history keeps each revision's per-kind id lists; the panel reveal finds a row by id | `build/session/config-history.ts`, `core/model/session.ts`, `build/config/` where rules are created, `app/tab/style-pick.ts`, `app/react/style-panel/style-target.ts`, their tests | 4g |
| 4c.S | The switch (one squashed commit): Python's writer, `view`, `serve`, `site` and Blender read and write v6; the page's embedded, fetched, dropped and compiled scenes are `SceneV6`; the trajectory runs through 4c.3's worker and 4c.4's drawing; the derived nodes, presenter, shown run and motion read the run; 4e.2's wiring (picking, address, card, readout, exports, the scene.json action, `docs/ui.md`); changes 6 and 19 with their fixtures; the 12 production goldens regenerated, every diff named by a pinned change; the three parked browser tests | every file of the map's areas A to E not owned above, the tests that read v5 converted | 4c.1 to 4c.5 |
| 4c.D | Deletion: `build/motion-compile/`, the bake (`bake.ts`, `bake-sink.ts`, `bake-worker.ts`, the bake messages), the v5 models (`scene-file.ts`, `scene_file.py`'s v5 records), the positional assembly in both `pipeline` files, `first-frame.ts` and the v5-only tests and support; the boundary manifests; line counts reported | as listed | 4c.S |

4c.1, 4c.2 and 4c.5 run in parallel after 4c.0; 4c.3 and 4c.4 in parallel after 4c.2. The switch is one agent with
the whole picture (Sonnet, for its size); every other row is Haiku. Estimated hand-written lines (Codex): about 2,100
to 3,600 production lines added before deletions; the page is expected to stay above 40,000 after 4c.D (§8 "Size").

4c.D measured (release-2 at 35320c37 against the 4c.D branch, `.ts`, `.tsx` and `.py` by `git ls-files`, fixtures left out of the test count):
production (`web/src` and `src/gemmy`) 65,536 to 59,083 lines (-6,453); `web/src` alone 51,574 to 46,358 (-5,216), above the 40,000
expected; tests (`web/test`, `web/e2e`, `tests`) 73,060 to 64,992 (-8,068).

**R24 (lead, from Codex's review of R23).** The six decisions stand; the rows change as follows.

1. **Boundaries move with the code.** Each row updates `docs/architecture.md` in the commit that adds its first
   cross-area import (the engine's public list gains `run`, `sample` and `run-types` as 4c.2 to 4c.4 need them) and
   drops an exception in the commit that removes its edge. 4c.4's layout type and buffer math live in `view/draw-data/`
   (layer 5) and take a caller-supplied target; installing them into three.js meshes is a new file in `view/scene/`
   (layer 6); neither edits `view/state.ts` or `view/scene/load.ts` before the switch. The worker builds `PairSearch` in
   `build/motion/` (layer 4) from `read/structure/neighbors.ts`, which imports no engine type.
2. **4c.3 owns the native frame seams**, added beside today's shapes and unused by the live entry until the switch:
   `core/model/frames.ts`, the parse pool and its transfer (`parse-batch.ts`, `parse-worker.ts`, `pool-protocol.ts`,
   `transfer.ts`), `build/trajectory/read-job.ts`, and settling the accepted prefix on end of file, on a later read error,
   and when the read fails before its first batch with a normalized head. It also owns the **provisional view while
   reading**: the run with history off over the accepted prefix, recompiled when a batch settles, drawn through 4c.4's
   layout, so streaming playback keeps a draw path; the full run replaces it when the read is in.
3. **4c.5 stages rule identity; the switch makes it live.** 4c.5: id allocation, the edit carrying the identity of the
   rule it adds, removes or moves (`config-edit-draft.ts` today reparses whole lists, so deleting one of two equal rows
   needs it), history snapshots of the per-kind id lists, and the pure lookup. 4c.S: the picker, the inspector and the
   runtime handoff, binding the lists to the drawn revision and resolving against the current panel, with R19.1's test.
4. **The paint contract.** 4c.2 owns edit routing: `build/session/edit-class.ts` splits today's one `topology` class into
   candidate, tuning and assembly, beside paint, and assembly gets a style-resolution seam (`engine/assemble.ts`) so a
   paint edit re-resolves payload styles on the settled records. A paint edit never mutates slots in place: 4c.4's
   layout is a pure function of (run topology, style revision), so a new radius, line style or material gives a new
   layout over the same topology, and the old one stays drawn until the new one is installed.
5. **The switch's explicit list adds** `compile/pipeline.py` (the writer flip and R22's far note, after 4c.0's
   extraction), `app/shell/test-hooks.ts`, `web/bench/motion-bench.ts` (rewritten to time `compileRun` and a paint edit
   against today's numbers), and every surviving browser suite named in the map's area F. The inactive browser JSON
   reader (`SceneV6` from embedded, fetched or dropped text, validated at load) is a new file in `view/scene/` owned by 4c.4.
6. **Handoffs and needs.** `run-candidates.ts` passes from 4c.0 to 4c.2 in sequence. Python's `from_dict` moves in 4c.0
   with every caller updated; full validation stays in the outer process, Blender checks the version and decodes. 4c.5
   needs only 4g. 4c.S needs 4c.1 to 4c.5 and 4e.1. A static record is a one-frame run with segment `[0, 1)`; a
   one-frame trajectory still takes the run's rules.

**R25 (lead, from Codex's re-review of R24).**

1. **The provisional view while reading (replaces §5's "frame 1 until the end of the file" and R24.2's
   per-batch recompile).** With history off every frame compiles on its own (`compileFrame(k)` equals the run's frame k,
   §7), so the worker compiles each newly accepted frame once, with its own search, and the provisional run is the merge
   (`mergeFrames`) of the frames so far: linear in the frames, never a cumulative recompile. A batch is published with
   its native frames and the provisional run together, and the page installs the matching layout before it advances
   the drawable limit, so playback before the end of the file never shows a frame it has no layout for, does not wrap
   or overrun, and a paused head and its readout stay put as batches arrive. When the read is in, the worker runs the
   full `compileRun` with history and the page swaps to it like a topology revision. Decision 1's "search after the
   read" applies to that full run.
2. **A read error after accepted frames.** The accepted prefix stays loaded and playable, as a truncated tail does
   today, and the error shows as the read's failure notice beside it; an error before any accepted frame fails the
   read as today. 4c.S changes `motion-client.ts` and `trajectory-session.ts` to match, rewrites the `docs/ui.md`
   passage, and adds a browser test in which the worker reports an error after a batch.
3. **Edit routing is staged beside the live one.** 4c.2 adds the run's edit classes (candidate, tuning, assembly,
   paint) as a separate classifier in `build/session/edit-class.ts`; the live `classOf`, `EditClass` and the slicer stay
   as they are until 4c.S points the run at the new one and deletes the old.
4. **Smaller.** The benchmark in 4c.S times the provisional path (per-frame compiles and merges over a read) as well as
   the final `compileRun` and a paint edit. TS `CellBox` and `Material` move out of `core/model/scene-file.ts` in 4c.0
   into a neutral `core/model/` module that `scene-v6.ts` and the run types import.

**R26 (lead, from Codex's re-review of R25).** R25.1's mechanism is replaced; its playback rules stand.

1. **A streaming compile in the engine.** `compileFrame` reaches its §7 parity only because it runs the stages over the
   whole source; called per frame on a growing or singleton source it repeats searches or re-derives membership and
   centering from the wrong frame. 4c.2 adds a stream (a new file, `engine/run-stream.ts`): opened on frame 1, it fixes
   the history-off placement context there (membership, offsets, `wrapShift`, reference, target), and `push(frames)`
   searches each new frame once, carries `t(k−1)` for a frame whose reference is all far (R13.3), assembles each new
   frame with that context, and extends the run by appending to open segments, so the work per push is in the new
   frames only, merging included. It keeps the run inputs `mergeFrames` takes (translation, window, warnings).
2. **Its test.** For any split of a fixture's frames into pushes, the stream's run equals `compileRun` with history off
   on the same prefix, record for record. The run's own history path is unchanged.
3. **The switch's browser tests follow the handoffs:** a streaming test checks that the frame drawn at the head is the
   frame the layout installed (not only the head against the loaded count); the read-error test goes through the
   worker client with an error after a batch, and checks that the prefix stays seekable and the notice shows.

**R27 (lead, from Codex's review of R26).** R26's stream equals the history-off run on every prefix (Codex: nothing
in it depends on a later frame). The handoffs around it:

1. **The batch contract.** The worker owns the native frames for the whole read (it needs them for the final run and
   for edits); the page gets its own copy of each batch's frames. Each batch message carries the new frames and a
   **run delta**: records new in this batch (appended, in first-appearance order), the segments it opens or extends
   (record, start, end, payload), and the header's per-frame additions (lattice, origin, translation) and new warnings.
   The page applies the delta to its copy of the run and grows the layout by appending slots for new records and new
   payload variants (slots never move), and only then advances the drawable limit. Work per batch is in the new frames
   only, on both sides. 4c.2 defines the delta type beside `RunScene`; 4c.3 sends it; 4c.4's layout appends.
2. **The revision that owns the provisional run.** The stream compiles under the config revision it opened with. An
   edit during the read that is not paint restarts the stream from frame 1 on the frames the worker already holds (no
   re-read), and the page swaps to it as a topology revision; a paint edit restyles. The installed layout, the
   committed sample and the session rule ids are bound to the revision that compiled what is drawn. An edit that
   changes the read itself (`readKey`) restarts the read, as today.
3. **Paint keeps its inputs.** A run's topology stores, per record segment, the style facts the resolver needs before
   resolution (the rule, each endpoint's element and label, the highlight and ghost state, the coverage), and segments
   split where those facts change. Styling is a separate pass over those facts that yields the resolved payloads
   (materials, radius, line style) and may split or join segments by resolved payload. A paint edit reruns that pass
   only. 4c.2 owns the seam (`engine/assemble.ts`, `assemble-frame.ts`, `run-assemble.ts`, `run-types.ts`).
4. **Smaller.** R26's parity test compares the whole result (header arrays, material union, warning order, record
   order) and includes a push boundary that falls on a frame whose reference is all far, followed by a new or returning
   key. `run-stream` joins the engine's public list when the worker imports it. The worker is layer 4, below
   `build/session`, so the page classifies an edit and passes its class in the message. The consumer map is
   `docs/plans/phase-4-4c-map.md`. The 40,000-line hold is not a gate for 4c; whether it stays the target after phase 4
   is the owner's call, with 4c.D's measured count.

**R28 (lead, from Codex's review of R27).**

1. **The run's messages.** The worker opens a read's run with a **header** message (the frame-1 parts: `rules`,
   `made_up_box`, `source_comment`, the window, and the color context of point 3). Every later message is tagged with
   `{read, configRevision, styleRevision, frames}` (`frames` = the accepted count it brings the run to). A **delta**
   (R27.1) also carries the material definitions first used in it. A non-paint edit during the read makes the worker
   compile the replacement over the frames it holds and send one **replace** message (the whole run at the current
   count, under the new config revision); a paint edit sends one **restyle** (the resolved payloads of every record
   under the new style revision). Deltas after either carry the new revision; the page drops any message whose revision
   is older than the one it installed. End of file and a read error settle under the revision active then.
2. **Paint reruns the whole cascade on settled topology.** The style facts of a segment hold the base rule's identity
   (its config index before the cascade), and the element and label of every participant: a bond's two ends, a hull's
   center and ligands, a cluster's members, an arrow's site; plus the highlight, ghost and coverage state. The run
   header holds the run-wide color context: the label-to-element map and the structure kind Auto reads. A paint pass
   runs `rules/rule-styles.ts` and `rules/style-resolve.ts` over those facts under the new config.
3. **Smaller.** R25.4's benchmark times the R26 stream with R27 delta application (not per-frame compiles and
   merges), the final `compileRun` and a paint edit. 4c.1 and 4c.2 start once 4c.0 is merged; 4c.5 can start now.

**R29 (lead, from Codex's review of R28).**

1. **A restyle carries its materials:** the restyled payloads of every record and the material definitions of the new
   style revision, installed together.
2. **The worker is the one sequencer; the published prefix is the boundary.** The worker handles reads, edits, end of
   file and errors in the order they reach it. A batch is compiled and published under the revision active when the
   worker publishes it, and its frames travel only in that batch's message, so the page never holds frames without
   their run. A **replace** or **restyle** is at the published count N: it covers frames 1 to N, which the page already
   holds, and the next delta continues from N under the new revisions. Batches normalized but not yet published when
   an edit arrives are published after the replace, under the new revision. End of file and a read error first
   publish the queued batches, then settle at the published count. **Order is application order:** every applied edit
   (undo and redo included) gets the next number of a per-tab counter, and the tags carry that number, not the history
   cursor's index; "older" means a smaller number.
3. **The label-to-element lookup stays frame-local** (no behavior change): the style facts record, for each
   participant, the element the fallback color reads on that frame (`compileFacts`' lookup over that frame's present
   atoms), so a repaint resolves the same fallback. The structure kind for Auto is run-wide, from frame 1, in the header.
4. **The header** (R28.1) is tagged with the read and the config and style revisions it was compiled under, at count
   1; the color context in it is point 3 of this revision (the structure kind) and the per-participant elements live
   in the facts. Cascade visibility stays in assembly (§5.1), since a styled hull's visibility decides coverage before
   atoms and bonds are emitted.

**R30 (lead, from Codex's review of R29).**

1. **A cluster's fallback is a fact too.** A cluster or ring rule's fallback color reads the element of the rule's
   first atom name (`rule.atoms[0]`) on that frame, which need not be a member. The cluster's style facts store that
   lookup's result, and its facts segment splits when it changes; a hull's center lookup is already covered by R29.3.
2. **The first publication and the error cutoff.** The header and the first delta (frame 1) are one publication;
   edits applied before it set the revisions it is compiled under. On a read error the worker publishes the contiguous
   accepted prefix (a normalized head included) up to the first frame that failed, drops any later pool replies, and
   settles there. R29.2's queued batches follow a **restyle** as they follow a replace. The application point of an
   edit is the tab's `apply()`, where pending changes are coalesced; that is where the counter advances.

**R31 (lead, building 4c.1).** For 4c.S, from Blender's v6 walk (`render/walk_v6.py`, `model/scene_v6_file.py`):

1. **Blender object names are not keys.** Blender truncates names past 63 bytes, and cluster and bond keys can be
   longer, so two objects could get one name. Objects are named by a short, unique per-collection form (the collection
   and the record's position), and the full key is stored as a custom property on the object.
2. **The v6 entry.** 4c.S adds the v6 `render_plan` path (load with `load_scene_v6`, configure, render) and `_run-plan`
   uses it; the runner helpers the walk imports by underscore names become public in the same commit, and the walk's
   duplicated v5 forms go with 4c.D.
3. **`compile_structure_v6` returns the dict it validates;** the writer decodes it to `SceneV6` with `from_dict` once
   before `save_scene_v6`, explicitly.
4. **A made-up box's outline** stays hidden by default; an explicit `cell_box.show = true` should still show it, which
   the resolved plan cannot tell from the default today. 4c.S keeps explicit versus default in the plan for this field.
5. Labels, `source_comment` and `origin` are not drawn by Blender (no text Protocol), as in v5.

**R32 (lead, building 4c.5).** Session rule ids are `bond-<n>`, `polyhedron-<n>`, `cluster-<n>` from one per-tab
counter that never reuses a number; they live only in the config history (`revisions: {config, ids}[]`), never in a
written config. For 4c.S:

1. **The change carrier becomes explicit.** 4c.5 carries an edit's `RuleChange` on the returned config object through a
   WeakMap, so the panel and runtime signatures stay as they are; that works only while each commit is one edit from
   the shown revision. 4c.S makes the rule edits return `{config, changes}` and the panel and runtime pass the pair, and
   deletes the WeakMap.
2. **One `RuleIds` type:** `build/selection/locate.ts` imports `core/model/session.ts`'s, and drops its own.
3. **Which list a rule index names (corrected on reading the code).** `SceneConfig.bonds` and `.polyhedra` hold the
   geometry rules only (window-less rules are in `bond_styles` and `polyhedron_styles`); the v5 pick index and the v6
   document's `rules` lists (`engine/assemble.ts` `rulesOf`) both index those geometry lists, so `style-target.ts` is
   right today. 4c.5's id lists follow file order (geometry and style rules together), which does not match the
   document's lists. They are corrected to the document's order: per kind, the geometry rules' ids in `config.bonds` /
   `config.polyhedra` / `config.clusters` order, with style rules' ids in their own lists; a `RuleChange` maps its file
   index to the list it belongs to.

**R33 (lead, from 4c.2, merged at adbe1d01).** What 4c.2 built and the calls it made, for 4c.3, 4c.4 and 4c.S:

1. **The stream's interface.** `openRunStream(source, firstFrame)` returns `{stream, header, delta}`: the header and
   frame 1's delta together, as R30.2's one publication. `stream.push(frames)` returns a `RunDelta`. The types are in
   `engine/run-types.ts`: `RunStreamHeader`, `RunDelta`, `RecordDelta`, `SegmentWrite`, `runOf(header)` and a pure
   `applyDelta(run, delta)`. A segment write whose start equals the record's last segment's start replaces that
   segment (an extension); otherwise it is appended. The header carries `rules`, `made_up_box`, `source_comment`, the
   window and the structure kind. Materials and warnings travel only in deltas.
2. **The cache and the paint.** `compileRun(source, options, cache, edit)` uses one `RunCache` per run (in
   `engine/run-cache.ts`), and the worker holds it. `paintRun` (in `engine/style-run.ts`) restyles `cache.unstyled`
   with no search. The run's edit classes are `runClassOf` and `runEditClassOf` in `build/session/edit-class.ts`, kept
   beside the live `classOf`. `detection` is class none, and a field the table doesn't list counts as a candidate
   edit, which recomputes more than it needs but is never wrong.
3. **Growing the per-frame arrays is the page's job.** `applyDelta` copies the lattice, origin and translation arrays
   on every push, so each push costs time in proportion to the whole run so far. It stays that way as the reference
   for tests. 4c.4's page-side delta application keeps those arrays in growable buffers (amortized append), and a
   test checks it against `applyDelta`.
4. **The sampler's math** is exported from `engine/sample.ts` (`sampledCell`, `atomPointPosition`, `centroid`,
   `rowsOf`, `sampledBox`), and `sampleRun` uses it. `run-stream` and `run-types` join the engine's public list in
   `docs/architecture.md` in the 4c.3 commit that first imports them; `run-cache`, `style-run` and `sample` join in
   the first commit of 4c.3 or 4c.4 that imports each one.
5. **New code follows step 4h now** (§8.6). An exported function takes no more than three positional parameters, and
   a stage helper takes the context it works in, its subject and its rules. The context object answers queries, so
   its storage stays private. New code must not add cases for 4h to fix later.

**R34 (lead, from 4c.3, merged at 9306a0af).** The worker's run is in `build/motion/run-driver.ts` and
`run-protocol.ts`, with `pair-search.ts` (`fastatoms` search) and the native read seam (`read-job.ts` `NativeSink`). For 4c.S:

1. **The driver is a synchronous state machine.** `receive(request)` queues, and `publishNext()` publishes one batch.
   The worker glue in 4c.S calls `publishNext()` once per macrotask, so an edit can land between batches. Settle and
   error drain the queue themselves.
2. **A paint edit while reading must not search (decision 3).** As merged, the driver handles a paint edit by
   restarting the stream over the published frames, which runs a new search. It then sends the restyle from that
   restarted run. A follow-up fixes this: the stream keeps the frames' style facts (an unstyled run, as `RunCache.unstyled` is
   after a full compile), and a mid-read paint uses `paintRun` on it. A test counts zero searches. Tuning and
   assembly edits while reading restart the stream, which is correct, because the history-off run ignores h and m.
   *Done at d9f2f588:* `RunStream.restyle(config)` repaints the kept unstyled run with `paintRun`, with zero
   searches, and later pushes style under the new config. Open point: the stream's `source.config` stays as the
   config it opened with, while the stream styles from `prepared.config`. 4c.S gives the stream one owner for its
   current config.
3. **Settle's edit class.** The stream does not fill the run cache, so settling compiles the full run from an empty
   cache. The class `RunSettle` carries is used only for edits after settle. A `run-error` settle counts as a
   candidate edit.
4. **Frame 1** arrives once through `NativeSink.opened`. A batch that also holds frame 1 drops its copy. The native
   read emits no far-atom notes, because the run's warnings cover them.
5. **The guard caught 4c.3 (2026-12-05).** `PairSearch`'s `pairs` and `far` took 4 positional parameters, and so did
   `normalizeDecodedNative`. They were allowlisted in the guard's merge so it would stay green, and they come off the list in a follow-up:
   `PairSearch` takes `(cell, cutoff)`, and `normalizeDecodedNative` takes a named object.
6. **Not yet covered by a test:** the parse worker's native transfer, beyond `frameViews`. 4c.S's browser tests
   cover it end to end.

**R35 (lead, from 4c.4, merged at 25f9cae2).** The layout is `view/draw-data/slot-layout.ts` (`layoutOfRun`,
`createSlotLayout`, `growLayout`), `slot-update.ts` (`drawFrame`), `slot-from-scene.ts` (`oneFrameRunOf`) and
`growable.ts`. The mesh install is `view/scene/slot-meshes.ts`, and the reader is `view/scene/scene-json.ts`
(`readSceneV6`). Decisions:

1. **The layout owns its buffers,** and `installSlots` aliases them. No caller-supplied target is needed.
2. **Dashed and dotted bonds:** the number of dashes depends on the bond's length on each frame. A slot reserves the
   largest count the bond can have while drawn, from its rule's hold cutoff, which is fixed for the layout. Each frame
   places as many dashes as its length needs and zeroes the rest. So the layout stays a pure function of topology and
   style revision. Today they draw as solid cylinders; a 4c.4 follow-up fixes it.
   *Where the reach comes from (lead, on 4c.4's question):* the run owns it, not the caller's config. The run header
   (`RunHeader`, and `RunStreamHeader` with it) gains `bondReach: number[]`, one entry per geometry bond rule in
   `rules.bonds` order. Each entry is the hold distance, `max_distance · (1 + h)`, because a held bond can be drawn
   past `max_distance`. Under the stream's history-off run h = 0. It is an internal engine type, not the wire,
   so no schema change. An interpolated bond is never longer than the longer of its two frames' lengths, because the
   endpoint difference interpolates linearly. So the reach bounds every drawn sample.
   *Corrected (lead):* recounting per frame makes dashes pop in and out as a bond stretches, which shows under smooth
   playback. v5 fixes the count from the rest length and stretches the pieces (`view/draw-data/placements.ts`). So
   the count is fixed per record segment, from the bond's length on the segment's first frame, and the pieces
   stretch with the bond inside the segment. The reach still sets the reserve, because no segment's count can
   exceed it. A static scene (one frame) is unchanged.
3. **Polyhedron and cluster edges:** the slot holds every unique triangle edge. Each frame draws only the hard edges
   (`hardEdgeIndices` from that frame's angles) and zeroes the others. Same reserve-and-mask rule as point 2; a 4c.4
   follow-up.
4. **The reader names the key.** Errors from the validator keep its path (`scene.<path>: <message>`), as R2 requires
   for unknown keys. Today they are reported as `scene: <message>`; a 4c.4 follow-up.
5. **For 4c.S:**
   - Inactive slots are zeroed; there are no active-range buffers.
   - Choosing the active segment costs slots × segments per record today. 4c.S gives each record a cursor that moves
     forward during playback and binary-searches on a seek, and the benchmark times it.
   - The page's toon materials (`view/render/draw.ts`) move to a module that creates no renderer at load, so
     `slot-meshes.ts` can use them.
   - Warnings stay with the page.
   - `growLayout` assumes a push writes an owner's segments together with its topology's segments, which the stream
     does.
   - `transform` joins the engine's public list (for the display box's visible fractions).
6. **The guard caught 4c.4:** five write helpers in `slot-layout.ts` and `slot-update.ts` take 4 or more positional
   parameters. They are allowlisted in the merge and come off the list in the same follow-up.

**R36 (owner, 2026-12-05): smoothing and snapping are separate.** `docs/ui.md` "Frames, not in-betweens" is rewritten.
The current frame (readout, stepping, card, picking, exports, when topology changes) is always a file frame. A paused
head shows it exactly (α = 0). A moving head (playing or dragging) is drawn at the effective sample, interpolated
between k and k+1, with **Smooth playback** on by default, per browser. It replaces "Smooth motion", which was off
by default. A pause of a playing head settles forward on the next frame (owner); a release on the slider settles on the
nearest frame. Both ease over 120 ms (at once under
reduced motion). It is its own change before 4c.S, in `view/playback/model.ts` (the draw time is interpolated only while
the head moves), `app/react/player-bar.tsx`, `app/react/style-panel/motion-nodes.ts`, and the browser tests that
assume snapping (`trajectory.spec.ts`, `player.spec.ts`, `moving-quality.spec.ts`). The stored preference gets a new
key, so the new default applies. There is no migration (no compatibility code). 4c.S keeps the same rule: the
committed sample is (k, 0) when paused, and `drawFrame` takes the head's α while it moves.

**Slider update (owner, 2026-12-07).** R61.13 updates R36's drawing rule. A pointer press or drag puts the
head on the nearest whole frame allowed by the streaming limit. The stage already draws the frame a release
lands on, so release leaves the atoms in place. Only playing with Smooth on interpolates positions. Pausing
from playback draws the next permitted frame while the thumb settles forward.

**R37 (lead, from Codex's 4c.S readiness review at 638345c7: HOLD).** 4c.S gets three green prep rows before the flip.
Each one stays inactive and is tested directly. Codex estimates the flip at 180 to 220 changed files.

| Row | What | Needs |
|---|---|---|
| 4c.6 | The page's run publication, the worker's terminal and edit protocol, rule identity bound to it (points 1, 2 below; R32.1 and R32.2) | 4c.3, 4c.5 |
| 4c.7 | Drawing a run that can be picked and exported: mesh groups, ownership, bounds, draw matching sample, static adapter (points 3, 4) | 4c.4 |
| 4c.8 | Python and Blender boundaries and the shared checks: change 19, Blender keys, the `wrap` golden rule, far warnings, the dash reach (points 5 to 8) | 4c.1, 4c.2 |
| 4c.S | The flip: entries, wiring, converted integration tests, the 12 goldens, 4e.2 | 4c.6 to 4c.8 |

4c.6, 4c.7 and 4c.8 touch different files and run in parallel. 4c.D follows the flip. Where the map
(`phase-4-4c-map.md` §3.4, which puts deletion in the switch) disagrees, this contract wins.

1. **The page's run store and its publication (4c.6).**
   - A new `engine/run-store.ts` holds the page's copy of a run. It applies a delta **in place**, with records and
     segments appended to growable buffers and amortized cost, so the work is in the new batch only. It gives a
     `RunScene` view that `sampleRun` reads without copying. `applyDelta` stays as the pure reference, and a test
     checks that the store equals it after every push.
   - The slot layout keeps no copy of the records. It reads the store, so `layout.run`'s empty arrays go away.
   - The **publication** is the one installed unit: `{read, configRevision, styleRevision, frames, store, layout,
     ruleIds}`. The page installs it atomically. The drawn sample, picking, the card and the exports read only the
     installed publication.
2. **The worker's protocol around the run (4c.6).**
   - **Progress:** native batches carry the byte progress and consumed offsets that live batches carry, and they pass
     through the same two hold points (`read-job.ts`).
   - **Edits before the open** fold into the open's setup, as R30.2 says.
   - **A rejected edit:** the driver compiles before it adopts the new revisions. If the compile throws, it replies
     `run-edit-rejected {revision, error}`, keeps the previous revisions, and drops nothing. The page keeps the
     installed publication and shows the error as the config error notice does today. A failed edit never relabels the
     drawn run.
   - **End of a read:** `run-settled` (or `run-failed`) is the read's last run message. The job's `done` is posted
     after it. A read error leaves the settled prefix installed and seekable.
3. **Mesh groups, ownership and bounds (4c.7).**
   - A group is keyed by (collection, shape, material), so dots never share the atom mesh and arrow lines never share
     the bond mesh.
   - The installer answers `ownerOf(mesh, instance)`: the record key and piece of a hit, or nothing for an inactive
     piece. The picker uses only that.
   - Each drawn frame updates the raycast bounds of the groups it changed.
   - The toon materials move to a module that creates no renderer at load (R35.5), and the installer uses them.
   - The committed sample carries each dashed or dotted bond's segment count beside the wire document (a page-side
     type, not the wire), computed by the same function the layout uses, so SVG draws the pieces the screen shows.
4. **Draw agrees with sample (4c.7).** `engine/sample.ts` is the reference.
   - The unit-cell outline is drawn where the wire puts it: `cell.origin` is zero, and the source origin is data, not
     an offset.
   - The display outline spans the atom images that have a **visible sphere**, not every point present.
   - The static adapter (`slot-from-scene.ts`) keeps saved coordinates in Float64, keyed by point id with no dense
     array by atom id.
   - A test draws and samples the same (k, α_eff) on a run with a source origin and hidden spheres, and compares the
     outlines and positions.
5. **One ref check for change 19 (4c.8).**
   - `check_refs` in `compile/selection.py` and `checkRefs` in `build/compile/selection.ts` reject a nonzero shift on
     an open axis and an explicit `cell_box` override that a made-up box cannot honor.
   - Each runs against the source facts before a read or a revision is installed, and errors carry the field path
     (`selection.labels[2]: …`).
   - The static resolver, the run's resolver (`run-facts.ts`) and the Python writer all call it, and nothing resolves an
     unchecked ref.
6. **Blender keys (4c.8, completing R31.1).** The backend Protocols take each object's key as a named input. A single
   object stores it as the `gemmy_key` custom property. A batched object (instanced atoms, merged bonds) stores
   `gemmy_keys`, its records' keys in instance order. Names are short per-collection forms, and no key is ever used as
   a name.
7. **The `wrap` golden (4c.8).** Keys follow stored refs (§6.2), so the same structure written with a different
   wrapping gives the same geometry under different image keys (`0@0,0,0` becomes `0@-1,0,0`). The key rule stands.
   The alternate-POSCAR check compares the two documents after rekeying each record through its stored ref to the
   in-cell atom and image, and requires equal geometry and materials. The regenerated golden keeps the canonical
   file's keys.
8. **Smaller items (4c.8 unless named).**
   - **Far warnings:** the run raises the far-atom notes as run warnings, deduplicated as the others, replacing the
     native read's notes (R34.4).
   - **Dash reach:** a debounce-filled gap can draw a bond beyond its hold distance. So `bondReach` is the larger of
     the hold distance and the longest drawn length the fills give that rule, computed in `compileRun`. A regression
     test covers a dashed bond whose first visible segment sits in such a gap (R35.2).
   - **What k and α are for (4c.6, R36):** topology, the frame number, picking ownership and the card use `k`.
     Geometry (positions, outlines) uses the committed `α_eff`, during an ease too, and `α_eff = 0` on a stepping
     interval.

**R38 (lead, from Codex's review of R37: HOLD on all four rows).** R37 closes the `wrap` golden, read progress and
the hold points, the dash reach, and the k and α rule. These points complete it, and where they differ from R37 they
replace it.

1. **Order and ownership of the rows.** 4c.6 and 4c.7 both need `view/draw-data/slot-layout.ts`, so **4c.7 follows
   4c.6**. 4c.8 runs beside both. 4c.6 owns the engine and worker files:
   - `run.ts`, `run-stream.ts`, the new `run-store.ts`;
   - `build/motion/run-driver.ts`, `run-protocol.ts`;
   - `build/trajectory/read-job.ts`;
   - the store interface of `slot-layout.ts`;
   - the far warnings and the dash reach, moved here from 4c.8 because they live in `run.ts` and `run-stream.ts`.

   4c.7 owns the rest of `view/draw-data/slot-*.ts`, `view/scene/slot-meshes.ts`, the new committed-sample module and
   the materials move. 4c.8 owns Python, Blender and the two `selection` modules with `run-facts.ts`'s ref resolution.
   4c.6 is a Sonnet row: it is the sequencing protocol. 4c.7 and 4c.8 are Haiku rows.
2. **The store interface (4c.6).**
   - `RunStore` has `apply(delta)`, `replace(run)`, `restyle(restyled)`, `view(): RunScene` and `frames`.
   - The layout takes a store and reads its records. `growLayout(layout, delta)` becomes `layout.grow(store, delta)`,
     with no record buffers of its own.
3. **Edits are transactions, and the page knows the accepted config (4c.6).**
   - A `RunEdit` carries the whole config, its revisions and its class. The page computes the class against the **last
     accepted** config, the one the installed publication was compiled from, which it tracks from the replies. The
     worker is below `build/session` (R27.4), so it cannot compute the class itself.
   - Undo and redo are edits like any other, each with the next application number (R29.2). Coalescing happens in
     `apply()` before anything is sent.
   - The driver compiles the edit into temporaries. Only on success does it adopt the config, the revisions, the setup
     and the stream. `RunStream.restyle` paints first and sets its config only after (it also fixes R34.2's two config
     fields: the stream holds one `config`).
   - On failure the reply is `run-edit-rejected {revision, error}`. The page keeps the installed publication and the
     last accepted config, keeps the panel's config showing the error, as a config error does today, and the next edit
     is classified against the last accepted config.
4. **The end of a read, and acknowledgment (4c.6).**
   - Every read ends with exactly one of `run-settled` (EOF, or an error after accepted frames, carrying the error) or
     `run-failed` (an error before any frame). The job's `done` is always posted after it, in both cases.
   - The run outlives its read. Edits after settle publish `replaced` or `restyled`, tagged as before.
   - The page acknowledges each installed publication with `run-installed {read, frames}`. Read-job's later hold point
     waits for that acknowledgment, not for the post, a head-only read included, so the reader never runs ahead of
     what the page has installed.
5. **Far warnings keep today's rule (4c.6).** An atom gets one note, on the first frame it is far. An atom far on
   frame 1 is excluded for good and gets no note (`read-job.ts` `noteFarAtoms`). The run raises them as warnings in
   frame order, in the stream and in `compileRun` alike. A test checks that the streamed warnings equal the settled
   ones. The native read's notes go away.
6. **Picking ownership (4c.7).**
   - `ownerOf(hit)` takes the three.js intersection. For an instanced group it maps `instanceId`. For a merged solid
     group it maps `faceIndex` through the group's face-range table. It returns `{collection, key, piece}`, or nothing
     for an inactive piece.
   - `piecesOf(key)` returns every (mesh, instance or face range) that draws a record, so a split bond spanning two
     meshes highlights whole.
   - These are inactive APIs with direct tests. The live picker switches in 4c.S.
7. **One committed sample (4c.7).** A new `view/draw-data/committed-sample.ts` has
   `commitSample(publication, sample) -> {document: SceneV6, pieces: Map<string, number>}`. `pieces` gives each
   dashed or dotted bond key its segment's count, taken from the layout's own count function. SVG, scene JSON, the card
   and picking read only this. The static adapter's coordinates are Float64, keyed by point id (R37.4).
8. **Change 19, as the contract states it (4c.8).**
   - A made-up box's axes are open, so a config whose `cells.periodic` makes one of them periodic is an error naming
     that key. R37.5's mention of `cell_box` is withdrawn: it is a render setting, and R31.4 keeps `show: true` legal.
   - A ref with a nonzero shift on an open axis is an error naming its field, for example `highlight.shell_of[1]` or
     `selection.shell_of`. `select.labels` names atoms, not refs, so it is never checked.
   - `checkRefs` and `check_refs` return a checked-ref type, and the static and run resolvers take only that type, so
     the compiler rejects an unchecked ref.
9. **Blender keys, completing R37.6 (4c.8).**
   - Instanced atoms store `gemmy_keys` in instance order.
   - A two-material bond's halves are two objects, each storing the bond's key as `gemmy_key`.
   - A merged solid stores `gemmy_keys` and `gemmy_key_faces`, the first polygon index of each key.
   - During prep the keyed backend methods are new methods beside the v5 ones, and the v5 runner does not call them.
     4c.D deletes the v5 methods.
10. **The flip owns the live wiring.** 4c.S switches the live picker (`app/stage/picking.ts`), the card, the shown
    frame (`app/stage/trajectory-motion.ts`) and the SVG and scene exports (`app/shell/export.ts`) to the
    publication, `ownerOf`, `piecesOf` and `commitSample`. Prep rows deliver those APIs inactive and directly tested,
    and touch no live consumer.

11. **(From Codex's review of R38.) Two edits in flight (4c.6).** Each `RunEdit` also carries `base`, the config
    revision its class was computed against, which is the page's last accepted revision when it sent the edit. If
    `base` is not the driver's current accepted revision, because another edit was adopted in between, the driver
    compiles the edit as a **candidate** edit. That recomputes everything, so it is never wrong, whatever the two edits
    changed. Otherwise it uses the edit's class. A test sends a geometry edit and then a paint-plus-revert edit on the
    same base, and checks that the result equals a fresh `compileRun` of the final config.
12. **R32.1's explicit carrier.** The rule edits' `{config, changes}` return, and the panel and runtime passing it, are
    live consumers, so they go in the flip (4c.S). 4c.6 only binds the rule-id lists to the publication.
13. **The checked-ref type reaches the engine (4c.8).** 4c.8 also owns `FrameFacts.resolveRef`
    (`engine/frame-facts.ts`) and its callers in `engine/assemble-frame.ts`, which take the checked type. 4c.6 does not
    touch those two files.
14. **The segment cursor moves to 4c.7.** The per-record cursor of R35.5 (it moves forward during playback and
    binary-searches on a seek) is built in `slot-update.ts`, together with the rest of 4c.7, not in the flip.

**R39 (lead, from 4c.6, merged at bc4e68a7).**

1. **Far warnings report what the run excludes.** They come from the run's own far masks, with today's wording. A
   config with no bond rules has far cutoff 0 and excludes nothing, so it raises no far warning, where the live read
   notes atoms anyway. This is intended. The live read's `noteFarAtoms` goes with 4c.D.
2. **A settle compile that throws.** The worker replies `run-settled {error}` and keeps the streamed run, with no
   `replaced`, so the read stays playable at the history-off run with the error shown, as for a read error. The job's
   `done` still comes after it. A 4c.6 follow-up adds this and its test.
3. **Hold points wait only when asked.** The install wait applies only when a test or the page requests a hold.
   Production reads never wait for the page. The `run-installed` acknowledgment still carries the page's installed
   count for the flip's progress display.
4. `Growable` moved to `core/lib/growable.ts`, `RunStore` is in `engine/run-store.ts`, and `RunPublication` and
   `publicationOf` are in `view/draw-data/run-publication.ts`. The layout reads the store, and `layout.grow(store,
   delta)` replaces `growLayout`.

**R40 (lead, from 4c.8, merged at c0dbf54c).**

1. **Refs are checked once, before compiling.** As merged, `runFacts` calls `checkRefs` once per frame, so an error
   surfaces only when frame 1's facts are built. A follow-up moves the check into the run's preparation (`run.ts`,
   once per run, before any search), and the facts take the checked refs from there. The stream's opening and a
   revision's compile use the same path.
2. **Error class.** The ref check raises `SelectionError` in both languages, with the field path in the message. 4c.S
   shows it the way a config error is shown. No new error class.
3. **Blender:** `gemmy_keys` is stored as the JSON text of the list, because Blender custom properties do not reliably
   hold lists of strings. Batched cylinders, dots and arrows store `gemmy_keys` and `gemmy_key_faces` as merged
   solids do. An arrow's shaft and head both carry its key. Not yet checked in real Blender: the flip's tiny render
   through `memguard.sh` checks one file's properties.
4. **The guard counts parameters.** `applySelection` and `displacement_arrows` gained a parameter while on the
   allowlist, which the guard could not see. The allowlist records each entry's positional count, and the test fails
   when a listed function's count grows. A follow-up makes that change.

**R41 (lead, from 4c.7, merged at ebcdc264).**

1. **A static scene's committed sample is its saved document.** 4c.7 kept saved coordinates exact by putting Float64
   positions into each point's image `n`, which is a whole-cell integer shift. That misuses the field, and it is
   withdrawn. A one-frame publication from a loaded `SceneV6` records that it is static, and
   `commitSample` returns the loaded document unchanged, with the dash counts as before. The drawing uses the
   Float32 frame fractions, off by about a micro-ångström. `n` stays integer. A test checks that exporting a loaded
   scene gives back the exact text it was loaded from. A 4c.7 follow-up makes the change.
   *Done at 1d599411* (`publicationOfScene(doc)`, `loaded`). A loaded scene has empty rule-id lists: it has no session
   or config behind its rules, so picking it shows the card but finds no panel row.
2. **"Visible sphere"** means an atom slot that is drawn on frame k.
3. **Bounds are gemmy's own.** three.js gives NaN bounding spheres for zeroed instance matrices, which would hide a
   group from picking. Each drawn instance contributes a sphere at its translation, and a group with nothing drawn
   has an empty sphere. Solids use the geometry's bounds.
4. **Where things live:**
   - `SegmentCursor` is in `view/draw-data/segment-cursor.ts`, with one cursor per record kept on the layout.
   - `ownerOf` and `piecesOf` are in `view/scene/slot-pick.ts`, because they need the installed meshes.
     `piecesOf` takes `{collection, key}`, because keys are unique only within a collection.
   - The toon materials are in `view/render/toon-materials.ts`.
   - `drawFrame` returns the groups it changed.
   - Measured on 2,000 records × 2,000 segments × 2,000 frames: forward play takes 10 ms with the cursor, against
     3,778 ms for the linear scan.

**R42 (lead, 4c.S split after its first agent).** The first 4c.S agent finished only the Python half
(8e7f7d65 on `worktree-agent-a6e51fb7008a7a88f`, merged with release-2 at 4b2dc5a8). It changed the writer, view,
serve and site, moved the Blender `render_plan` into `walk_v6`, and regenerated the 12 goldens; their counts match
v5, but no golden is explained yet. The rest is split by the 4c map's areas (`phase-4-4c-map.md`). Each slice
starts from 4b2dc5a8 on its own branch and owns exactly its map rows.

1. **S.py** finishes areas A and B: the red Python tests, the `walk_v6` made-up-box expectation, the py-config
   tests, and a tiny guarded Blender render that checks `gemmy_key`/`gemmy_keys` (R40.3). It explains each golden
   by geometry, references, topology and materials (map §4) in `docs/plans/4c-switch-message.md`.
2. **S.C, S.D, S.E** are map areas C, D and E. They run in parallel. They meet at the R38/R41 interfaces
   (`RunStore`, the publication, `commitSample`, `ownerOf`/`piecesOf`, `SegmentCursor`, `drawFrame`) and at the
   token of map §2: `trajectory-motion` publishes `{topologyRevision, styleRevision, k, alphaEff}` bound to its
   run, frames and rule-id snapshot. A slice that needs a change in a file another area owns does not edit it. It
   writes the change to `4c-S-<area>-needs.md` in the shared notes folder, and S.F applies it. A slice's own direct
   tests are green; `tsc` may stay red only where another slice's change is missing.
3. **S.F** comes after the four merge into the flip branch. It does map area F and the integration: `tsc` green, the
   three parked browser tests, R25.2 and R26.3, `motion-bench.ts`, `docs/architecture.md`, `docs/ui.md`, and the
   full desktop check with `--browser`.
4. The flip still lands on release-2 as one squashed commit.
5. **Accepted from the first agent:**
   - The v5 library functions stay until 4c.D.
   - The in-memory entry `compile_scene_v6` is renamed in 4c.D.
   - The made-up box's explicit-versus-default flag lives on the plan's `CellBoxStyle.explicit`.

**R43 (lead, the slices' silent choices, for S.F).** S.C ended at cf6b7460, S.E at c8f5671d and S.D at ee1cfeac.
S.F merges them in that order, then S.py, and applies the three needs files. The rulings:

1. **A loaded scene has empty rule ids,** as R41.1 says. S.E gave it identity ids (the index as text); that is
   reversed. Picking a loaded scene shows the card and finds no panel row.
2. **SVG dashes:** the SVG layout reserves dash pieces from the committed sample's own dash counts (`commitSample`'s
   `pieces`), not from the document's longest bond. The SVG and the canvas then draw the same dashes on every
   frame (S.E needs entry 12).
3. **`topologyRevision` is not the config revision.** A paint edit bumps only `styleRevision`. Candidate, tuning
   and assembly edits bump `topologyRevision`, and so does a publication that grows by a delta. The card and the
   selection rebind on `topologyRevision` and only redraw on `styleRevision`.
4. **Framing:** a new read (a new read key or a new structure) frames the camera from the new bounds. An edit or a
   growing publication keeps the camera.
5. **`Shown.selection` is `LiveSelection | null`** (S.E's type), not `object`.
6. **Accepted:**
   - `shown-run.ts` is deleted, because `LoadedScene.publication` replaces it.
   - A cluster is selectable, with a card and a reveal row, but it has no address.
   - An absent selection keeps its last address.
   - `commitSample` runs lazily and is cached per published frame.
   - The scene export is `JSON.stringify(doc, null, 2)`.
   - A grown publication redraws at the head.
   - S.C's `compileStructure({structure, source, config, files, warnings})` and its `LoadedScene` shape.
7. **Check before merge:** S.C stopped producing the frame-1 centering, molecule and outside-atom data on the page.
   S.F shows where v6 covers each one: the center from `sceneBounds`, molecules from the run's unwrapped frames,
   and far notes from the run's far masks (R39). Each one needs a test or an existing browser spec that passes.

**R44 (lead, after 4c.S merged at 6abac31f): the v6 run compile is too slow, and that blocks v0.2.0.**
S.F measured it with `web/bench/motion-bench.ts`:
- 198 atoms: about 13 ms a frame.
- 4,998 atoms: 404 ms a frame provisional, 475 ms settled.
- A 400-atom streaming random walk with the default bond rules stalled on its second batch for over a minute.
- A 53k-atom structure did not finish within 120 s.

Two timing tests were sized down to fit, which hides the regression: the streaming file went from 1200 frames ×
400 atoms to 400 × 100, and `LARGE_CELLS` went from 22 to 16.

1. **4c.P1, profile (read-only, desktop):**
   - Measure the v5 bake at 1e6c6f70 on the same files, as the baseline.
   - Profile the v6 run compile per stage: search, machines, assembly, publication and transfer.
   - Name the cause with numbers. Candidates: the whole run recompiled per batch, the stage cache not reused (map
     §1), and quadratic assembly.
   - Runs in parallel with 4c.D; the baseline comes from 1e6c6f70, so the deletion does not affect it.
2. **4c.P2, fix:** comes after 4c.D merges. Acceptance:
   - The two timing tests are back at their old sizes.
   - Streaming and large-structure times are within the v5 baseline, or the owner accepts the measured gap.
3. Until 4c.P2 lands, the size-down is recorded here as known and temporary. It is not a quarantine.

**R45 (lead, a 4c.D finding).** The page read drops the last complete frame before a failing frame when the two are in
the same batch. v5's live read did the same. R25.2 keeps the accepted prefix playable, so that frame belongs to the
prefix. The fix comes with 4c.P2, which works in the same read path. A test reads a file whose frame k+1 is
truncated inside one batch, and frames 1 to k must be playable.

**R46 (lead, from 4c.P1; report `4c-P1-profile.md` in the session notes).** Measured end to end in headless Chromium
on the desktop, v5 at 1e6c6f70 against v6 at 35320c37. The v6 settle is 13 to 27 times slower on the regular files and
89 times slower on a 400-atom walk. A 400 × 1200 walk crashes the page at about 4 GB of memory.

The causes, in order of cost:
1. Every frame runs the whole static compile (`draftFacts`), which is 67 to 75 percent of the time, though only
   0.1 to 0.3 percent of records change per frame.
2. The stream does not fill `RunCache` (R34.3), so the settle searches and drafts every frame again.
3. The settle holds every frame's document at once, 7 to 10 MB a frame.
4. `structuredClone` in `defaultElementStyle()` and a new `Coloring` per frame cost 20 to 24 percent.
5. A full pair search runs per frame instead of v5's skin list.

Transfer is not a cause (3 percent). The page install becomes the limit once the worker is fixed.

4c.P2 has four parts:
- **P2a, constants and memory** (outputs identical): no clone, one memoized `Coloring` per run, each draft fed to
  `RunBuilder.addFrame` as it is made, and a trimmed merge. Acceptance: the 400 × 1200 walk settles without a
  crash, and the goldens and Vitest are unchanged.
- **P2b, the search:** the skin-list neighbor search moves into `run-candidates.ts`, ported from v5 at 1e6c6f70, and
  the machines use typed arrays. It runs in parallel with P2a on disjoint files.
- **P2c, incremental assembly:** each stage reports what changed at frame k, only dirty records and their one-bond
  neighbors are recompiled, and the stream fills `RunCache.candidates` so the settle does not search again. The full
  per-frame compile stays as the reference, and a differential test checks every prefix. P2c needs its design
  written here and a Codex review before code; it starts after P2a and P2b merge.
- **P2d, the page install:** a profiling pass, after P2c.

The owner has ruled that no gap is acceptable ("of course not", 2026-12-05). Every R44 file, the dense 400-atom gas
included, must settle no slower than v5 did at 1e6c6f70, with the two timing tests back at their old sizes. If P2a to
P2c leave a gap, the next step is to close it, not to ask again.

**R47 (owner, 2026-12-05): the compile is a data stream of differences, with keyframes.** The owner: "you only compute
the difference ... you do not compile per frame". It is data, not a script ("it's data stream ... you just write to
the page"), like a PDF content stream. The run was always meant to be construction and destruction of records, created at a segment
start and deleted at its end. Moving atoms are offsets the page pushes, and a polyhedron is not rebuilt while its
ligands stay the same. v6 broke this by compiling every frame in full and then diffing (R46.1).

Like video, the compile keeps keyframes: a full checkpoint of its state every so often, so a seek or an edit restarts
from the nearest keyframe. Every other frame is a difference. The read keeps each frame's byte offset, so frames can
be re-read without rescanning the file and need not all stay in memory.

4c.P2c restores this. Per-frame work is event detection only, and every downstream record changes only when an event
names it. The rule heads `phase-4-p2c-design.md`. P2a, which tuned the per-frame compile, is dropped. P2b's skin-list
search is the event detector, and it resumes inside P2c.

On the page, frame 1 uses the normalized head. Later drawing frames quantize fractions to 16 bits using one range
per axis and frame. The details card and exports sample the displayed coordinates, so their distances carry this
quantization error. The engine still compiles from the reader's normalized fractions.

**R48 (owner, 2026-12-05): go with the clean design; aim faster than v5.** "Go with clean design, above 50% slow down
is considered broken, we should aim faster than v5 and more efficient."
- The engine is the interval design in `phase-4-engine-review.md`: interval assembly, frames as byte offsets with image
  events and a frame window, 16-bit drawing frames, and the lessons from video. The P2c revisions are superseded.
- **The target is faster than v5 and lighter in memory** on every R44 file, measured against 1e6c6f70 on the desktop:
  first frame, frames read, settled, and peak memory.
- **More than 1.5× v5 on any of those is broken.** A broken step does not merge. Between 1× and 1.5× is not done
  either: R46's no-gap rule still holds for release.
- Each step's agent measures its own stage against the profile's per-stage numbers. Step 6 measures the whole path.

**R49 (owner, 2026-12-05): the GPU places what moves, in step 5.** "If your design is clean it shouldn't be too hard."
Today the page computes, on the CPU, a 16-float matrix per instance and every solid vertex on every frame
(`view/draw-data/slot-update.ts`), and uploads them all. Step 5 moves that work to the vertex shader.

1. **Per frame, the CPU uploads positions only.** Each frame becomes one Float32 RGB texture of unwrapped Cartesian
   positions per atom. It is computed from the stored frame: 16-bit fractions plus the image events, times the lattice.
   That costs three multiply-adds per atom. Frames k and k+1 are both bound, and α is a uniform. R36's interpolation
   happens in the shader, and a paused head binds k only.
2. **Instances hold references, not matrices.** They are written once when a slot is installed, never per frame:
   - an atom image: (atom index, image shift);
   - a bond piece: its two ends as (atom, shift), plus its piece fraction for dashes;
   - a polyhedron or cluster solid vertex: (atom, shift), or a centroid of member references;
   - an arrow: its anchor atom and its vector.

   The shader reads the positions texture and builds each transform: a sphere at its point, a cylinder between two
   points, a solid's vertex.
3. **Lighting and the look stay as they are.** The toon material and the outline shell are three.js materials with the
   instancing code injected through `onBeforeCompile`, not new shading.
4. **The CPU still computes positions where it must:** picking, bounds, the card and exports use `sample.ts` on the
   committed sample, on demand. R41.3's bounds come from the positions texture's frame.
5. **The draw is checked as well as the data.** The browser specs and the SVG goldens must pass unchanged. A
   screenshot comparison of three fixtures (a static scene, a trajectory paused, and a trajectory mid-interpolation)
   must match the CPU path within one pixel.
6. **Speed:** the page's per-frame CPU work at 53k atoms is measured against v5 and against today, and must be
   faster than v5 (R48).

**R50 (lead, 2026-12-05, from step 4's measurement; item 1 the owner's): the stream is the settled run, a few frames behind.** Step 4's interval producer
equals the oracle, but it runs at 82.5 ms per frame at 4,998 atoms against v5's 4.32 ms, about 19×. R48's goal is
faster than v5; over 1.5× is only the line where a step counts as broken, never a target. Two causes come from the contract, not the code, and both are lead rulings, never the owner's: R24 and R25 (lead, from Codex reviews) and §7 item 6 make the history-off run compile each frame
alone: h = 0 and each frame's own hull. With h = 0 the edge band is `eps`, so jitter flips about 6% of images every
frame, and every frame runs quickhull on every polyhedron (22 ms per frame of the 82.5). That is a per-frame compile
written into the contract, which R47 rules out.

1. **The stream is the settled run, a bounded lookahead behind the read** (the owner: "if the later frame already arrived, why
   can't you do debounce?"). Hysteresis is causal: the band (§2.4) and the machines' h need only the frames before k.
   Debounce is the lookahead, and every stage's lookahead must be bounded, as an encoder's. Codex's review of this
   ruling found a fixed k + m wrong in two ways, settled here:
   - **Each stage has its own readiness, and they add along the chain.** A machine's frame is final after at most
     2m − 2 more frames for m ≥ 2 (Codex: on for m − 1 frames, off for m − 1, and a restart then saves it); for m ≤ 1
     at once. The machine bank publishes confirmed prefixes of open runs and gaps that have expired, without waiting
     for another run to close (today's `bank.ts` only reports a run when it closes, and `finish()` the rest). Image
     debounce needs at most m − 1 more frames of image input, and partitions m − 1 more frames of settled bonds. Partitions, centering, images, epochs, completion and clusters read settled machines, and
     each adds its own debounce. Each stage publishes the frame it is final through; frame k is final when every stage
     is final through k. The drawable limit is the least of them. With m = 3 that is about fifteen frames, which
     loading outruns (below).
   - **Image debounce is made bounded.** §2's order (shortest first, then later start) can chain: Codex's example, one
     atom crossing a periodic window every two frames, decides frame 5 differently for a file of 9 frames and of 10.
     The order becomes **earlier start first**, then shorter, then larger `n`. A candidate is removed only if the
     retained runs cover every frame of it, as before, so at least one image still survives wherever the test admits
     one. A candidate's fate then depends only on runs that overlap it and on candidates that start before it, all of
     which are final within 2m frames of its end. This changes §2's rule for every run, settled or streamed: one rule.
   - At end of file, or when the read stops at an error, every unresolved frame is decided with the file's end as its
     bound: open runs close at N, each debounce keeps its end exemption, the final changes are published with their
     materials and warnings, the layout installs before the limit moves to N, and one `run-settled` precedes `done`,
     carrying the read error if any (Codex, item 2 of its review).
   - A run-wide quantity that grows with later frames (the bond reach behind dash capacity) is a capacity change the
     page applies when it grows, not a reason to hold frames back. An open record's end is unknown until it ends, so
     prefix parity compares records clipped to the final prefix, and the rendered sample, which needs k + 1 for
     interpolation.
   The stream's run on every final prefix equals `compileRun` at the tab's h and m over the whole read, restricted to
   that prefix; R26 and R27's prefix tests keep their form against this oracle. An uninterrupted read needs no
   second pass: the settle remains only for edits that change h, m or the rules.
   **Loading outruns playback** (the owner: "once start loading, it should be way faster than play speed unless you
   are doing a crazily large frame"). The read and the stream together must produce final frames well above the
   playback rate, so the lookahead is never seen. Only a frame too large to compile in a playback interval may
   make playback wait at the drawable limit, as a video buffers. The benchmark reports final frames per second
   beside the playback rate for every R44 file.
2. **Hulls follow the tab's topology mode in the stream too.** `topology_locked` (the default) builds an epoch's hull
   once, on its first frame that is not a line, and keeps it for the epoch, as the settle does. `topology_adaptive`
   still checks the frame's hull per frame. The key keeps `<epoch>|<hull>`, the settle's key.
3. **History off stays a setting for the user:** h = 0 and m = 0 from the panel give today's history-off output. It is
   no longer what the stream draws by default.
4. **The per-frame compile (`compileFrame`) stays the test oracle** for a single frame.
5. **The bar is end to end.** v5's bake builds no records; its page does. So the comparison is v5's settled time
   (read, bake, install, first draw) against ours on every R44 file, plus first-draw latency and peak memory. Both
   must beat v5 (R48: the goal is faster; 1.5× marks broken, not done). The per-stage table stays as the diagnosis.
6. **Per-record cost is an implementation target, not a contract change.** At about 13 µs per record change, step 4
   pays for objects, string keys and garbage. The producer moves to numeric record ids and typed-array stores. That
   alone is not enough (Codex: without the hulls, 60.5 ms per frame remains). Each persistent stage emits its final
   transitions directly; nothing rebuilds a per-frame inventory to diff it (step 4's `StreamDiff`), and a push sends
   only what started or ended, never the open records again (step 4's `SegmentStore.drain`). Unchanged spans advance
   with the watermark, and geometry-dependent choices are watched locally.
7. **A per-frame budget, measured stage by stage.** Per frame, only these run: the skin-list check (a search only when
   an atom has moved half the skin), the machine steps for listed pairs, the image tests for atoms near a face, and the
   watches. The watches are the choices that can change inside unchanged runs: the order of two eligible completion
   partners, ring flatness, an adaptive hull's faces, an arrow's anchor sign and centering against a cut. A watch
   recomputes only the records it names. Everything else runs on an event. The benchmark reports each of these, the
   transitions emitted and the page install, at 4,998 atoms and on every R44 file, and their sum must beat v5's whole
   time per frame (R48).

**R51 (lead, 2026-12-05, from step 4b's measurement): open segments in the delta; 4b's gate.** Step 4b meets R50 on
correctness and beats v5 end to end on stish198x500 (about 0.28 s against 0.48 s) and stish4998x40 (about 1.15 s
against 1.53 s, first frame 600 ms against about 1.0 s). It is broken on walk400x300: 445 ms plus 21.2 ms per frame,
about 6.8 s against v5's 2.65 s (2.6×), and its peak memory is 1.6 to 3× v5's on every file. It does not merge.

1. **A delta names open segments.** A segment in a delta has `end: null` while it is open: it extends to the run's
   frame count, whatever later pushes make it. A later delta that closes it carries its end. `applyDelta` and
   `RunStore` keep open segments open and read their end as the current frame count, so a push sends only the records
   that started or ended (R50 item 6). A segment that closed exactly at the old frame count has that number, never
   `null`, so the two cannot be confused. The production stream (`openRunStream`) emits the same form. This is its own
   commit, before the code that uses it.
2. **Records are numbered.** The interval kinds key records by integer ids and keep them in typed arrays; a string key
   is built only when a record is written to the wire. Step 4b's profile on the walk is flat across string keys
   (`"atom:n,n,n"`, `pairKey`, `Contributions`), `sameValue` and garbage.
3. **Memory is measured by stage** (heap snapshots at frame 1, mid-run and the end) and must come under v5 on every
   R44 file. What the data needs is small: the walk's frames are 400 atoms × 300 frames × 24 bytes, about 3 MB, and
   its records a few MB more. So a run's own memory beyond the process baseline is budgeted at the frames (24 bytes
   per atom per frame, 6 once 16-bit) plus about 100 bytes per record segment plus the search's working set, and the
   bench reports each against that budget. Step 4b's 1.14 GB on the walk is some hundred times the data: anything
   retained per frame (documents, maps, closures, copies of frames) is a bug, not a cost.

**R52 (owner, 2026-12-05): the pipeline makes performance work easier, not harder.** "Your revamped pipeline should
make performance work easier not harder." Step 4b's hot path carries costs the design put there: ranks that copy the
per-frame assembler's material registration order, deep payload compares, string keys, and stages each shaped their
own way, so a profile is flat and no stage can be sized alone. The rules:

1. **Order is free; the tests sort** (the owner: "test first sort it, so random order become ok"). Where output order
   is not meaningful (materials, records, warnings), a producer emits in whatever order is cheapest, and no producer
   sorts or ranks to imitate another. Every comparison (the oracle, the parity tests, the golden test) sorts both sides
   by a stable id first (materials by id, records by key, warnings by kind and subject), as the oracle's one-frame check
   already does (`web/test/support/run-oracle.ts`, `sameFrameAlone`). A file written for people or for diffs
   (`scene.json`, the golden files) is sorted once when written, so it stays stable; nothing sorts on the hot path.
2. **One stage shape.** Every stage holds its state in typed arrays indexed by integer id, takes a queue of dirty ids,
   and emits start and end transitions. Nothing else runs per frame. The shape comes with counters: time, ids
   touched, transitions emitted and bytes held, per stage, always on in the bench. A profile then names a stage.
3. **Identity is an integer until the wire** (the owner asked long before this whether strings should be hashed; this
   is the answer). A key is never built as a string to be looked up: it is packed arithmetically into one number, an
   atom image as the atom index with its small shift components in a few bits each, a pair as its two image numbers,
   A numeric map is still a hash map, so it is not the hot path either (the owner: "your answer is somewhat like
   hashmap is fast"). The hot path does no lookup at all: an event already carries dense ids from where it starts (the
   machine bank's machine id, the atom index, the image unit's id), and every stage indexes typed arrays by them; a
   machine id maps to its record ids through an array filled when the machine is created. The packed number is looked
   up once, when a pair, image or record first appears, to give it its dense id. A string key is built only when a
   record is sent to the page.
4. **Each stage owns its memory** and reports it against R51.3's budget. Codex's memory review (session note
   `memory-codex.md`) owes step 4b two things now: keep only the latest fold state and compact numeric segment facts, and
   make the bench stream file-backed batches and report post-GC heap, external and array buffers and wasm capacity at
   frame 1, mid-run, the end and teardown, in fresh processes. Step 6 owes the rest: no full frame residency in the
   worker, no end-of-file drafts, 16-bit windowed page frames, and retiring the provisional run. Nothing outside a stage holds its data, and
   nothing holds a frame after the stage that needs it is final.

**R53 (owner, 2026-12-05): an atom on a face does not blink.** On the scratch build the owner saw boundary atoms
flicker "much more than release-1" ("i mean boundary handling"), and approved this fix ("go"). Release-1
(`main:web/src/compile/motion-wander.ts`) never cut a frame-1 atom and gave each entering image `debounceRuns`: short
gaps filled, then short runs dropped. §2's window rule cut every image at a band of h · d (0.12 A at the defaults),
below thermal motion, and never filled a gap; an atom on a face then alternated between its images at 0 and 1, each
run too short to keep and neither covering the other. Two changes, one rule for settled and streamed runs:

1. **Short gaps are filled** (§2, "Debounce of images"): per image, a gap shorter than m between two of its raw runs is
   filled before short runs are removed. Cartesian limits still cut afterwards and are never filled (change 18 stands).
   An atom that leaves for good is still cut, so it does not drift outside the box as in release-1.
2. **The band has a floor of 0.5 A** (§1.4): `λ = max(h · d, 0.5 A)` for h > 0, so vibration alone does not end a run;
   h = 0 still means no band (`eps`).

Readiness (R50): a gap is decided when the image restarts or m − 1 frames pass, so the image stage needs at most
m − 1 more frames of input for gaps, plus R50's m − 1 for run removal: 2m − 2 in all, still bounded. Owners:
`engine/window.ts` (`edgeBand`, `imageRuns`; the oracle), the history-off stream that uses them, and the interval
stream's image units (`stream-image-units.ts`, `stream-image-runs.ts`). A gap holding a far frame is not filled: the
unit has no position there to place it at. Fixture: one atom at fraction ±0.05 (0.2 A), alternating every frame from
+0.05, h = 0.05, m = 3, d = 2.4 A in a 3.9 A cell, 10 frames: shift 0 is one run [0, 10) and shift +1 one run [1, 10)
(1.05 is beyond its start test on frame 0). The old 0.12 A band alternated both. Behavior tests that probe "beyond the
band" use excursions beyond the 0.5 A floor.

**R54 (owner, 2026-12-06): the run's state at frame k depends only on a window of frames before it.** On the real
8,192-atom, 4,001-frame dump a geometry edit reaches frame 40 in about 0.25 s but frame 3,986 in 3.4 s, because the
machines' state carries history from frame 1: a pair inside the hold band keeps the state it entered with, and a
locked hull keeps its epoch's first faces. Keyframes do not help, since an edit invalidates every saved state; and the
worker keeps every frame's exact positions (375 MiB) so that the replay from frame 1 does not re-read the file. The
owner asked for "a more elegant solution" that does not depend on the whole run, and chose ("i would go on both"):

1. **Windowed hysteresis.** A machine's frame is *decided* when the distance is inside the start window `[min, max]`
   (on) or outside the hold window `[min/(1+h), max·(1+h)]`, or the pair is absent (off); otherwise it is in the band.
   The state on frame k is the decision of the last decided frame in `[k − W + 1, k]`; if every frame there is in the
   band, the state is off. So a hold lasts at most W frames past the last decided frame, then ends once; it never
   blinks, since only a decided frame can turn it back on. This equals today's machine except for pairs that stay in
   the band longer than W frames. Debounce (§5) is applied after, as today; it is already local (m − 1 frames each
   way). Both the drawing machine and the link machine follow this rule.
2. **Voted lock** (`topology_locked`, the default). Within an epoch (one ligand set at one center image and rule, from
   the windowed link machine), the hull drawn on frame k has the face set that occurs most often among the epoch's
   frames in `[k − W + 1, k]` whose shape is not a line; a tie goes to the face set of the latest of the tied frames.
   With no such frame the epoch draws no hull on k, as today before its first valid frame. A change of the winning face
   set starts a new hull occurrence. `topology_adaptive` is unchanged (it is per frame already).
3. **What this buys.** Any frame of the run is exact from the W frames before it (plus the debounce reach), read by
   their byte offsets: an edit draws the shown frame first wherever it is, a seek needs no replay, the read's lanes can
   compute chunks independently with a W-frame lead-in, and the worker no longer needs to keep every frame. R47's
   keyframes are no longer needed for the machines.
4. **W.** One setting for the run, `motion.window` in frames, with its default chosen by measurement on the real file
   (counts only): how many (pair, rule) machines and epochs differ from today's full-history output at W = 16, 32, 64
   and 128. W = 0 is not allowed; history off (h = 0, m = 0) stays as today.
5. **Every other stage must be bounded too, or this buys nothing.** To audit and bound with the same care, each with
   its own rule written here before it changes: the fragment partition debounce (§3, scanned from frame 1 forward),
   image runs (R50 bounded the image debounce; check the band and the window), epoch and hull-occurrence keys
   (numbered from the run's start: record identity must not need the run's start either), centering's `t(k)`, and
   completion. The oracle (`compileRun`) implements the same rules, and the oracle tests change only where these rules
   change the output, each change named.

**R55 (lead, 2026-12-06, under the owner's delegation: "use ur judgement"): R54 made whole.** Round 7 (codex-6
f377d07d) built R54.1 and R54.2. Windowed hysteresis changed no machine-frame at W = 16 to 128 on the 8,192 × 4,001
synthetic. The vote of R54.2 failed: near-coplanar ligands (a square pyramid's base) triangulate differently almost
every frame, so the vote ties and falls to the latest frame, and the synthetic drew 824,237 hull occurrences instead
of 2,048, changing drawn hulls on 4,000 of 4,001 frames. Codex's audit and a Sonnet review
(session notes `r54-review.md`) found the remaining history. Decided:

1. **Locked hulls are block-anchored and canonical (replaces R54.2's vote).** Each (center atom, rule) has W-frame
   blocks aligned at the phase `hash(center atom, rule) mod W`, so hulls do not all change on one frame. On frame k
   the hull is built at the anchor: the epoch's first non-line frame within k's block (or the epoch's first non-line
   frame, if the epoch started in the block). Before the anchor in a block, the previous block's anchor holds when the
   epoch spans it; else no hull, as today. A hull changes at most once per block and at each epoch start.
   **Canonical faces** everywhere (static compile, Python and TypeScript, and the run): adjacent hull triangles whose
   normals differ by less than the outline's hard-edge angle (`HARD_EDGE_ANGLE_DEG`, 1 degree) are merged into one
   planar polygon, which is triangulated as a fan from its lowest ligand atom index. The outline never draws those
   diagonals, so merging changes no outline; golden files change only where a face was near-planar, each named.
   `topology_adaptive` stays per frame, with canonical faces.
2. **Record identity is content, not history.** A hull record's key is its center image, rule, ligand set and
   canonical face set; an epoch's, its center image, rule and ligand set. A set that recurs after a gap is the same
   record with another segment (change 21's drawing is unchanged; only its numbering goes). No key needs the run's
   start.
3. **The read's index is input, like frame 1.** Frame byte offsets and the absolute image flags (sparse events, and
   checkpoints) are built once by the ordered read per normalization choice; wrapped input's unwrap chain is folded into
   them there. Positions and `atom@n` image keys on any frame come from that index, so no engine stage carries unwrap
   history. A normalization edit re-reads, as today.
4. **The other stages, bounded** (Codex's rows with the review's corrections): the fragment partition uses the machines'
   rule (decided when a raw partition run reaches m or touches a file boundary; the last decision within W holds; with
   none, the raw partition); centering takes the latest computable `t` within W, else R7's no-reference rule (not
   zero); image start and hold share the machines' windowed step; image debounce fills and drops per (unit, shift),
   then a unit with any filled coverage keeps its latest-start image; a dashed or dotted bond's piece count is taken
   from its length on its first frame within the current block (so it changes at most once per block); visibility edits
   on a rule with completion replay geometry from the lead-in (routing only); warnings merge by earliest frame.
5. **Done means proven.** The independent reference machines (`web/test/support/reference-machines.ts`) implement the
   windowed rule on their own; the stream and the oracle are compared with W shorter than the epochs; and a test
   restarts at random shown frames from the lead-in and requires the suffix to equal the full run, keys included. The
   edit restart then starts at the shown frame minus the composed lead-in.
6. **W = 64** (lead, from the real-file counts, 2026-12-06). Against today's full-history machines on the 8,192 ×
   4,001 dump with its detected config, counts only: at W = 16, 6,216 machines differ on 91,846 machine-frames and
   9,602 pairs sit in the band longer than W; at W = 32, 838 machines on 6,038 machine-frames; at W = 64, 2 machines
   on 32 machine-frames (one rule), 2 pairs longer than W, and epochs 10,024 against 10,020 (2 removed, 6 added); at
   W = 128, none. W = 64 is kept over 128 because the edit restart and a seek replay the lead-in (W plus the debounce
   reach) before the shown frame, and 128 doubles it for two pairs out of about 10,000 epochs. The same counter on the
   synthetic: no machine differs at any W.

**R56 (owner, 2026-12-06): an eye is a draw flag; the compile never reads it.** The owner: "whether has it toggled or not
compiler should run it, browser then controls just the visibility", and, on the shape below, "that's the right shape".
Today a bond, polyhedron or cluster rule's `visible` is a compile input (`edit-class.ts` `geometryVisibility`,
`rule-visibility.ts`), so a rule hidden since load has no records and some toggles replay.

1. **The compile runs every rule as visible.** Records, machines, placement, coverage, molecules, centering and the
   search reach are the same whatever the eyes say. A rule hidden since load is compiled like any other.
2. **Records carry why they exist.** An image atom carries the rules that brought it in (a polyhedron's corners, a
   completing bond's partner, a selection shell); coverage already rides on the hull records (R55 round 6). The page
   hides a record whose own rule is hidden, an image atom whose every bringing rule is hidden, and coverage only from
   visible hulls. Every eye (bond, polyhedron and cluster rules, their styles, `hide_covered_bonds`, element and element
   style eyes) draws on the next frame in both directions and sends the worker nothing.
3. **What an eye no longer does** (lead, under the owner's delegation): hiding a bond rule no longer changes molecules,
   `keep_centered`'s target or the search reach, since those move atoms rather than show or hide them. Hiding an element
   hides its atoms and their bonds but places and completes as if shown.
4. **Scope: the run.** The static compile (one frame, Python and TypeScript, scene.json) keeps leaving hidden rules out;
   its recompile is one frame and needs no mask. Only item 3's rule (eyes do not move atoms) applies there too, so a
   one-frame scene and the run agree on positions.
5. Measured cost to report: records and memory added by rules hidden at load (none on the default config).

**R57 (owner, 2026-12-06): bring back the measured search path.** The owner: "the worker pool and batching are all
tuned for performance, they are there for a reason, there probably are records for measurement". The records
(`docs/archive/motion-log.md`, `docs/plans/data-model-audit.md`): batched `readAll` in a pool of up to 6 workers read
the 1.1 GB dump in 3.3 s (12.2 s with one worker, 41.7 s per frame); one `neighborListBatch` call per 64-frame batch with
a cutoff per named kind pair and the skin inside the call cut pass 1 on the 234 MB run from 28.0 s to 3.9 s (7.2×); and
the bake in its own worker took frame delivery from about 30 to 200 frames a second. Phase 4's decision 1 (§ "Decisions
(lead)") moved the search into the one motion worker, "candidates during ingestion … only if profiling asks", and the port
(R47/R48, `engine/skin-candidates.ts`) re-measures the skin list per frame in TypeScript with one cutoff for every pair.
Rounds 4 to 8 read the same dump in about 40 s. Decided:

1. **Candidates are searched in the parse pool,** per batch, by fastatoms' `neighborListBatch` with a cutoff per kind pair
   a rule names (its reach plus the hysteresis band) and the skin inside the call, as release-1 (1e6c6f70,
   `motion-compile/candidates.ts`) did. The stream consumes each batch's candidate pairs in frame order; its result is
   unchanged (the oracle and stream tests stay as they are).
2. **The compile runs in parallel by batch** (owner, 2026-12-06: "i never said i wanted a single worker"; phase 4's
   decision 1, one motion worker, was the lead's and is withdrawn). R54/R55 make a batch exact from its composed lead-in,
   so the pool's workers compile batches (search, machines, hulls, records) each from its lead-in, and the coordinator
   joins them in frame order. Records that span batches join by their content keys (R55.2).
2a. **Frames reach the page when they are decoded,** as in release-1, not when the exact compile reaches them; the page
   draws the exact records where they are in and nothing provisional elsewhere is swapped (the memory fix's "no swap at
   the end of a read" still holds).
2b. **No main-thread freeze:** a replacement run is installed on the page in slices, each under one animation frame's
   budget; the page's longest frame gap during an edit stays below 100 ms (release-1: 114 to 280 ms).
3. **No speed regression against release-1** on the read (time to frame 1, to every frame, to the exact run) and on
   edits, measured on the desktop on the real dump and on the bench files, release-1 and the new build alternating.
3a. **The targets beat release-1** (owner, 2026-12-06: "key frame, window etc is meant to be even faster, and you can
   use as many worker you want if designed right"). With N workers (cores − 1, not capped at 6 when the batches are
   independent) and c the exact compile's cost per frame on one worker, measured on the real dump: the read ends at
   decode speed (release-1 5.9 s is the ceiling); the exact run is in by about the read's end plus 4,001·c/N; an edit
   draws the shown frame exactly from its lead-in alone (W + reach frames, about 64·c, well under release-1's 0.3 s first
   change) and the whole replacement takes about 4,001·c/N (release-1: 11 s); no frame gap over 100 ms. Each number is
   measured, and a miss is named with its stage.
4. Every hot path that release-1 tuned (the pool size and batch bytes, the 64-frame batches, the bake in its own worker)
   is kept unless a measurement on the real dump shows the replacement is at least as fast; the measurement goes here.

**R58 (lead, 2026-12-06, under the owner's delegation; the owner: "start building in parallel"): the interfaces between
the two build streams of R56/R57.** Stream A (worker side: pool, batches, compile) and stream B (page side: frames,
install, masks) work on disjoint files against these shapes, written here first.

1. **Decoded frames, apart from the compile.** A new reply `run-frames-decoded { tags, from, to, frames: DrawingPacket }`
   carries frames `[from, to)` as soon as the pool decodes them, in any batch order. The page keeps them as it keeps
   frames today (its window and budget rules unchanged).
2. **Exact ranges, in any order.** A new reply `run-range { tags, from, to, delta: RunDelta }` carries every record whose
   segments meet `[from, to)`, with the segments clipped to it, keyed by content keys (R55.2). Ranges arrive in any order
   and never overlap within one revision; the page joins a record's clipped segments across touching ranges into one.
   `tags.configRevision` names the revision; an edit's ranges replace the old revision's range by range (the shown
   frame's range first), so there is no whole-run `run-replaced` and no prefix and forward messages for an edit.
   `run-delta`, `run-replaced`, `run-edit-prefix` and `run-edit-forward` go once both sides are on `run-range`.
3. **What the page draws.** Frame k uses the newest exact revision installed for k, with the fallback described in
   R61.13. R61.12 and R61.14 govern provisional edit frames. A revision's range is installed in
   slices of at most about 4 ms per animation frame (R57.2b).
4. **Why a record is there (R56.2).** A site record carries `bringers`: the polyhedron rules that brought it in as a
   corner, the bond rules that completed to it, and whether a selection shell named it; a site that is shown on its own
   (placed, in the display box) carries none and is always drawn. Bond, hull and cluster records carry their `rule` as
   today. The compile emits every rule's records whatever `visible` says.
5. **Mask rules on the page (R56.2):** a bond, hull or cluster record is drawn while its rule and style are visible; a
   site with bringers is drawn while one of its bringers is visible (a shell bringer counts as visible); coverage counts
   visible hulls only (round 6); element and element-style eyes hide that element's sites and the bonds that end on them.
   No eye sends the worker an edit. A bond is drawn only while both its end sites are drawn, so a site hidden because
   every bringer is hidden hides its bonds too (lead, from the round 9 review).
6. **Paint stays a restyle** (lead, from the round 9 review: round 9 sent a color change to a whole-run recompile,
   about 45 s): a paint edit restyles the held ranges in place, as `run-restyled` did, and recompiles nothing.
7. **The page and the worker share one definition** of the window, the bond reach and the periodic kinds; a range
   reply carries any of them that an edit can change, so the page never derives them from the opening header.

**R59 (owner, 2026-12-06: "loc targets is 40k"): the page goes back to 40,000 production lines.** Measured with a
line count of `web/src` `.ts`/`.tsx` without vendor: 4c.D left 46,358; round 8 is 58,295 and stream A's work in progress
59,381. By area against release-1 (1e6c6f70): `build/engine` 5,411 → 12,831, `build/motion` 1,702 → 2,588,
`view/render` +537, `build/trajectory` +418, `app/tab` +362, `view/draw-data` +309. Two engines run in production: the
whole-run `compileRun` family (`run-*.ts`, 3,095 lines, used by `run-driver`, `bounded-replay`, `compile-pool`) and the
interval stream (`interval-*`, `stream-*`, 4,726). 35 exports are used nowhere and 63 only by tests or benches;
`run-stream.ts` (364) and `intervals.ts` (90) are imported by tests only. Decided (lead, under the owner's delegation):

1. **One engine** after round 9's merge: the batch compile from its lead-in is production's only compile; `compileRun`
   becomes test support, the oracle the tests compare with; the edit caches (`PairTrace`, `EditPositions`, about
   675 MB on the real dump) and the replies R58 retires go with the paths that need them.
2. **Dead and test-only code goes:** an export no production module uses is deleted with its tests, or moved to test
   support when it is a test's reference.
3. **Per-area budgets** from a read-only audit of every area (duplication, code kept for a retired path, hand-rolled
   code a library already gives), summing to at most 40,000, each cut behavior-preserving with tests green.
4. **A ratchet:** a test in `tests/always/` fails when the count passes a ceiling that only goes down, set at each
   merge to the merged count, until it reaches 40,000. **Code lines only** (owner, 2026-12-07: "count only code
   lines, not comments or blank lines"): the count and the 40,000 target leave out blank lines and comment-only lines,
   after a readability review of the R61 merge found 841 more comment lines deleted than added to fit the ceiling.
   Comments are free; code still ratchets down. The ceiling is reset to the merged code count when this rule lands.
5. **This release's target waits for the window design** (owner, 2026-12-06: "let's see how it goes after the new
   design"): whether v0.2.0 ships near 48,000 with 40,000 later, or cuts scope to reach 40,000, is decided on the line
   count after R61 lands; the ratchet runs either way. **Decided** (owner, 2026-12-07: "for 0.2.0 we can release it
   with a relaxed LOC requirement"): v0.2.0 ships at the ratcheted code count (44,812 code lines when the code-line
   rule landed, against release-1's 39,347); 40,000 code lines is the v0.3.0 target, starting from a read-only
   per-area audit (item 3), `build/engine` first.

**R60 (owner, 2026-12-06: "the key frame and window is meant to work with workers fragmented even easier"): fragments,
lead-ins and keyframes sized for the pool.** Round 9A (codex-6 e4239500) compiled 64-frame batches, each after a
composed lead-in of about 197 frames, so a late batch processed over 250 frames to publish 64 and the pool did about 4×
a single stream's work; decode shared the lanes; each edit range rebuilt the frame-1 context. Decided (lead, under the
owner's delegation):

1. **Fragments are long against the lead-in.** A fragment is a contiguous frame range with one lead-in; within it the
   lane streams with its state carried. The read splits the run into fragments of at least 8 lead-ins (about 1,600
   frames at today's lead-in, or the run over the lanes when that is shorter), so the lead-in costs at most about an
   eighth; the coordinator hands the next fragment to a free lane.
2. **The lead-in is W plus the debounce reach, not 3W.** The block anchor of R55.1 no longer looks back to the
   previous block: the epoch's frames in a block before its anchor (line-shaped frames) draw the hull of the block's
   own anchor, a lookahead of at most W frames inside the block, so nothing blinks and nothing reaches past the block's
   start. Every other term (image reach, dash block) fits inside W + m. The
   lead-in-sufficiency test stays (one frame short must fail).
3. **No keyframe snapshots** (owner, 2026-12-06: "ok then use window only"). A fragment is a closed group, as in a
   video codec: it starts with one full neighbor search (release-1's Verlet idea: the list is rebuilt, not stored) and
   a pre-roll of W plus the debounce reach whose output is dropped, then carries its state frame to frame. A start
   pays one search and one pre-roll per fragment, never per window. A seek after the read compiles nothing: the page
   draws frame k from the held ranges; only an edit or a fragment start pays the pre-roll.
4. **Decode never waits for a compile:** parse lanes are separate from compile lanes, or have strict priority.
5. **The frame-1 context** is built once per config revision and shared by every fragment.
6. **A lane reads its own fragment.** The coordinator sends a lane only the fragment's range, its byte offsets from the
   read index (R55.3) and the config revision; the lane slices the file (a `Blob`, which workers share without a
   copy), decodes, compiles and transfers its result. Round 9A's coordinator instead gathered each batch's lead-in and
   frames (about 260 frames of Float64 positions, about 51 MB on the 8,192-atom dump) and posted them by structured
   clone, about 3 GB copied on one thread per full run, and folded every range into a whole-run store of its own.
   The coordinator holds no frames and no whole-run store; the page joins ranges (R58.2). A wave never waits for its
   slowest member: a free lane takes the next fragment.

**R61 (owner, 2026-12-06: "tell me more clearly the design of window"): the window design in one place.** R54–R60 in
order of use; where they differ, this text wins.

1. **Input.** The file and its read index (each frame's byte offsets and absolute image flags, unwrap folded in),
   built once by the ordered scan. Every frame's positions come from its own bytes and flags alone.
2. **The window rule.** Every stage's state on frame k is a function of frames `[k − P, k]` only, where the pre-roll
   `P = W + m` (W = 64, m the debounce reach): hysteresis keeps the last decision within W; a locked hull holds the
   block anchor's faces, looking ahead at most W inside its block; fragments, images, centering and dash counts follow
   R55.4. So any frame can be a starting point at a fixed cost of P frames; nothing is stored to make it one.
2a. **The pre-roll is `P = 2(W − 1) + m`, not `W + m`** (lead, under the owner's delegation, from round 10's
   restart test, round-9 852c5330, `web/test/engine/run-restart.test.ts`): a frame W − 1 into its block draws the
   block's anchor, and the anchor's faces read a hysteresis decision another W − 1 frames back, so a restart needs
   both reaches; at W = 7, m = 0 a 12-frame restart matches the full run and 11 or 7 frames do not. At W = 64 that is
   126 + m frames; fragments stay at least 8 pre-rolls long, so the pre-roll costs at most about an eighth.
2b. **P is the longest dependency chain, derived, not a constant** (lead, under the owner's delegation; supersedes
   R61.2a's single formula). Round 11 (round-9 60f6b396, `web/test/engine/run-restart-reach.test.ts`) showed holds
   compose: with Keep centered on, a dash anchor's first drawn length reads an image start, which reads a held
   centering translation, each up to W − 1 frames older; at W = 64, m = 3 two files equal over the last 129 frames
   still draw different dash lengths. Every stage already bounds its own hold by W; what was missing is the sum along
   the chain. So each stage declares its own reach and the stages it reads (one table, `restart-reach.ts`), P for a
   config is the longest path through that table (only stages the config turns on count: no centering, no dashes, no
   hulls, shorter P), and the restart test checks, for each chain, that P frames equal the full run and P − 1 do not.
   Expected P at W = 64: about 2W without centering, up to about 4–5W with Keep centered, dashes and hulls. This is
   affordable because the pre-roll is cheap (R61.3b, R61.3c): it skips decode and assembly and its search fans out,
   so its serial part is about 1 ms per frame. Shortening a stage's hold to cut P is a later, measured choice, not this
   round's.
3. **The unit of work: a fragment `[a, b)`,** a closed group. Its lane reads frames `[a − P, b + L)` from the file (L the lookahead: m for debounce, up to W for a hull anchor inside its block),
   runs one full neighbor search at `a − P` and skin updates after it, carries every stage's state frame to frame,
   drops the output before `a`, and returns the records that meet `[a, b)`, clipped to it, keyed by content (R55.2).
3b. **The pre-roll is cheap** (owner, 2026-12-06: "if we decode 300 frame for 64 frames w? is that too costly"; lead,
   under the owner's delegation). A cold 64-frame block reads about 2(W − 1) + m + W ≈ 260–300 frames. Round 10
   (852c5330, `compile-range.ts`) runs the whole interval stream, record assembly included (22 of 26.5 ms per frame),
   over the pre-roll and then drops it, so its edited shown frame took 2.86 s. The pre-roll runs only the stages that
   carry history (search, machines, epochs, image runs, centering), never record assembly; its decode and neighbor
   search are per frame and fan out over the parse lanes, and only the cheap machine pass is serial. Budget for a cold
   block: about 0.3 s with 11 lanes. For a read, fragments stay long against P (R60.1), so the pre-roll is a small
   share.
3c. **An edit's pre-roll reuses the page's decoded frames** (owner, 2026-12-06: "can it reuse previously decoded";
   lead, under the owner's delegation). Decoded frames do not depend on the config, and the page already holds them
   for drawing (R61.5). For an edit or a seek-driven compile, the coordinator asks the page for the fragment's frames
   `[a − P, b + L)` and posts them to the lane (a copy: about 30 MB for 300 frames of 8,192 atoms, a few ms, against
   about 6 ms per frame to decode); the lane decodes from the file only the frames the page no longer holds. No
   `SharedArrayBuffer` (GitHub Pages cannot send its headers), and no lane keeps whole-run frames (R61.7). The read
   itself still decodes in the lanes, since the page has nothing yet. Candidate pairs are not reused: the search is
   cheap per frame and an edit may change its cutoff.
3d. **Each frame is decoded and searched once per revision** (lead, under the owner's delegation, 2026-12-06;
   replaces R60.6's "a lane reads its own fragment"). R60.6 had each compile lane decode its own fragment to spare
   the coordinator a 3 GB clone, but the read already decodes every frame for the page, and R61.3b's fan-out searched
   each fragment's pre-roll again: round 13 spent about 95 lane-seconds on 4,001 frames (about three decodes and
   two searches per frame) and settled 17 s after the last decode. The parse lanes decode and search each batch once
   (release-1's pass 1) and send the searched rows straight to the compile lane whose body holds them and to the one
   whose pre-roll or lookahead needs them (at most two), over ports, never through the coordinator. Compile lanes
   never decode or search; they run history and assembly as rows arrive, so the last fragment ends about one batch
   after the last decode.
3a. **One compile function** (owner: "a full run is just window run with a bigger window"). A whole run is the
   fragment `[0, N)` with nothing before it; a one-lane read is that one fragment; there is no second engine.
   `window = Infinity` is the same function under the old full-history rule (the counter's baseline), not a separate
   code path. The tests' independent references (reference machines, `compileRun` as test support) stay separate code
   on purpose, so the proof does not check the code against itself.
4. **The read.** The scan feeds parse lanes (never waiting on compiles); decoded frames go to the page at once. The run
   is cut into fragments of `max(8P, frames / lanes)`; a free lane takes the next fragment, the one under the play head
   first. The page joins a record's clipped segments across touching fragments.
4a. **Decode follows the fragments, not the file order** (lead, under the owner's delegation, 2026-12-06; replaces
   R60.1's "at least 8 pre-rolls"). With decode in file order the last fragment's rows arrive only at the end of the
   read, so its whole serial compile is tail: round 14 (codex-13 248ac078) sized bodies at `max(8P, N / lanes)`,
   ran 3 fragments on 11 lanes and settled 17.5 s after the last decode. The read index allows any frame to be
   decoded at any time, so: one fragment per compile lane (`N / lanes`, from the size estimate while scanning); the
   parse lanes feed every fragment at once, taking the next batch for the fragment with the fewest buffered rows (the
   play head's fragment first), each fragment's pre-roll first; so all fragments advance together and finish about
   when the read does. The page's exact blocks grow one per lane (`docs/ui.md`, Exact blocks). The pre-roll's extra
   history (`lanes × P` rows) is the price, about 1 ms per row; it is reported, not minimized by longer fragments.
5. **The page.** It holds the run's records with their frame ranges, and the drawing frames: all of them when their
   16-bit form fits the 256 MB budget, else a window around the play head plus every 16th frame. Exact records, spans
   and paint inputs live in typed columns owned by each installed block (R61.11). R61.13 governs drawing before exact
   coverage or when coordinates are missing. Eyes are masks (R56).
6. **Edits follow stage inputs.** Paint restyles the held records in place. Changes to read inputs start a new read.
   Other geometry changes recompile fragments, starting at the shown frame and then working outward, each with its own
   pre-roll. A replacement block takes over its frames as it arrives. The old block's storage can be released once no
   frame uses it. When the play head moves, the fragment under it goes next. The shown frame can display a provisional
   edit preview before its replacement arrives (R61.12 and R61.14).
7. **Memory.** The worker holds no whole-run frames, state or store; the page holds records and its frame budget.
7a. **A memory budget, edits included** (owner, 2026-12-06, after a polyhedron cutoff raise ran out of memory on
   the served round 15 build: "10G definitly don't work"). Round 14 peaked at 8.9 GB in the renderer on the real
   8,192 × 4,001 dump with no edit; release-1 at 4.6–4.9 GB in the renderer and 5.6–5.9 GB for the whole browser.
   The renderer stays at or under 4.8 GB and the whole browser (renderer plus every worker) at or under 5.9 GB at
   every moment, during the read, the settle and any edit (a cutoff raise searches wider while old and new exact blocks
   coexist), with 2.5 GB the target. Worker startup is limited by both cores and bytes (release-1 used at most 6 parse
   workers). The read adjusts its lanes against measured throughput within the byte budget. Every queue between parse
   lanes, compile lanes and the page is bounded in bytes. Checked on the desktop (28 cores) with the real dump:
   read, settle, a cutoff raise and a narrowing.
9. **The player bar shows exact blocks** (owner, 2026-12-06: "yes write in"; `docs/ui.md`, Player bar, "Exact
   blocks"): every exact range is shaded on the bar. The fragment just past the head, or under a seek into a gap,
   is compiled next. The page's playback takes exact coverage as a sorted list of disjoint `[from, to)` ranges and
   asks for a fragment by frame. R61.13 supersedes the original exact-only shading and playback limit.
9a. **A seek reorders work and never multiplies it** (owner, 2026-12-06, on the served round 15 build: a seek
   starts a worker there, "but it become issue if i click several times at different places, then it cannot keep
   up"; lead, under the owner's delegation, on the rule). Round 15's `fillGap` (`run-batches.ts`) splits a new
   fragment at every seek, each with its own pre-roll, and nothing cancels a stale one. Instead: (a) a seek first
   raises the feed priority of the fragment that holds the frame (its rows are decoded and searched first), at no
   extra pre-roll; (b) only when that fragment's watermark is far behind the frame may one seek fragment start at
   the frame, and at most one exists at a time: a newer seek cancels it unless its output still covers the head;
   (c) so any number of seeks costs at most one pre-roll beyond the plan. Test: ten seeks in quick succession, and the
   whole run still settles within its no-seek time plus one pre-roll.
10. **Delivery is paced** (owner, 2026-12-06: "i think we need it partially to avoid everything arriving at once";
   lead, under the owner's delegation, on the how). With 11 lanes the fragments can finish together and land on the
   page at once: a memory spike and a long install. So: (a) a lane publishes its fragment in pieces of about W
   frames as it compiles, not one lump at its end (this is also what makes each exact block grow, `docs/ui.md`,
   Exact blocks); (b) the coordinator grants a piece only while the page's received-but-not-installed queue is under
   a budget (pieces and bytes, set from measurement), granting the piece under or just past the play head first;
   (c) a lane whose piece waits keeps compiling, but holds at most one fragment's unpublished output, then waits;
   (d) the read's hold point (R38.4) stays. Measured on the real file: no main-thread gap over 100 ms (R57.2b) and
   no renderer memory spike at the end of the read or of an edit's wave.
11. **Release-1's pipeline is not a fallback** (owner, 2026-12-06: "no, you cannot go back to release-1 pipeline,
   the issue with that is it has correctess issue"). Two diagnoses after round 15 (Sonnet; Codex, commit by commit
   from round 5) were asked whether to keep the window design or reset; the reset is off the table, because
   release-1's per-pair machines and event-built hulls are not exact per frame. The fixes stay inside this design:
   the cost of a fragment is its pre-roll plus its body, so the lane count and body length are chosen so pre-roll is
   a small share of the work (Sonnet measured 27 lanes on 1,000 frames stepping about 3× the frames they publish:
   12 cores slower than 4, at twice the memory), and the page's exact store holds compact typed records, not one
   object per key per geometry revision.

<a name="r6112-provisional-edit-frames"></a>

12. **An edit may show a provisional frame first** (owner, 2026-12-06: "it is ok to show intermediate result if you
   really can't get faster"; lead, under the owner's delegation). After rounds 17–21 the real dump meets release-1 on
   read end, settle, edit done and memory, but an edit's first exact change stays at 0.9 s against release-1's 0.3 s,
   most of it the edited rule's own history (a cutoff edit invalidates its hysteresis, so snapshots cannot skip it).
   To meet the 0.3 s target for first visible change, a non-paint edit can compile the shown frame immediately with no
   pre-roll and draw it while the exact fragment compiles. Compatible held state is reused when available (R61.14).
   The exact revision replaces the preview when it arrives. The provisional frame is never stored as exact, never
   counts as an exact block on the player bar (R61.9), and is dropped when the play head leaves it. The first picture
   after an edit may differ, for under a second, where history would have held a decision. The run remains exact.

<a name="r6113-play-and-seek-before-exact-compilation"></a>

13. **Play and seek before the frames are exact** (owner, 2026-12-07, on an M1 Pro trace: about 14 s of spinner from
   Apply to play; "release-1 let me play immediately", "and its seek can keep up"; lead, under the owner's delegation,
   on the how). R61.9 let the head play only within exact blocks; on a 10-core laptop exact blocks arrive many seconds
   after the frames are read, so play waits and a seek into a part not yet compiled holds the old picture. Instead:
   the head plays, steps and seeks over read frames within the streaming limit. In ordinary playback, a frame inside
   an exact block draws that block's records. A frame outside borrows the preceding exact block's records, or frame
   1's if there is no preceding block, and uses its own positions. Corners and bond ends follow atom references.
   Keep centered uses the borrowed record frame's translation. A seek or scrub first draws the requested positions
   with the layout already on stage. The destination's exact layout takes over when ready. When the coordinate window
   has evicted the target, the nearest retained positions draw until the target is decoded. A pointer press or drag
   seeks a whole frame within the streaming limit and draws the frame a release lands on. Playback with Smooth on
   still interpolates positions. There is no compile per frame. The player bar shows read frames in the buffered color
   and exact blocks in a stronger shade (`docs/ui.md`, Player bar). Compile order still follows the head (R61.9a).
   Frames not yet read still hold the head at the read's end (R38.4).

<a name="r6114-provisional-frames-keep-compatible-held-decisions"></a>

14. **The provisional frame keeps the history the edit did not touch** (lead, under the owner's delegation,
   2026-12-07). On the real dump R61.12's fresh compile drew about 730 fewer atoms and 200 fewer polyhedra than the
   exact frame; with hysteresis and debounce at zero the two were equal, so the whole gap was history held by rules the
   edit left alone, and the user saw a tenth of the atoms vanish for half a second. So: a one-rule edit invalidates only
   the stages whose projected inputs read that rule (the stage digests). Increasing the shared search reach alone
   leaves compatible image placement and untouched rule holds usable. The provisional frame takes every compatible
   stage's state at the shown frame from block-owned checkpoints: a checkpoint holds only held-decision state
   (hysteresis, debounce and hold sets, placement state), never drawn records, at each exact block's anchor, with the
   per-frame state deltas inside the block, so any frame's state is read without a pre-roll. They count against R61.7a
   and may be evicted. When the checkpoint is absent, the provisional compile starts fresh at the shown frame.
   Exact compilation always uses its ordinary pre-roll. With the checkpoint available, the provisional frame can
   differ from exact only where the edited rule's held decisions changed. Proof: the checkpoint state at a frame
   equals a full compile's state there.

8. **Proof.** A restart at any frame from its pre-roll equals the full run (records, segments, keys); one frame less
   of pre-roll must fail the sufficiency test.

**R62 (owner and lead, 2026-12-07): the release gate's decisions.** The Codex audits of the release candidate found
13 bugs, then 6 more in their fixes; these decisions came with them.

1. **Gzip is seekable through gemmy's own zran reader** (owner, 2026-12-05: "yes build in gemmy"; restated
   2026-12-07). A gzipped text trajectory is indexed while it is read: restart points at least 4 MiB of plain text
   apart, each with its 32 KiB window. A seek or an edit re-inflates from the nearest restart point, so the worker never
   keeps every frame. The read's memory is bounded by the restart windows, the normalization checkpoints and one
   drawing window; replay streams compressed input through fixed-size buffers under one shared byte and concurrency
   budget, and a cancelled replay stops. A replayed frame equals the live read's frame bit for bit: replay repeats the
   live read's batch boundaries and carry, so every atom keeps the image the live read gave it. The reader is
   production code; it is not moved to test support to meet a line budget (an earlier commit did, which made gzip
   trajectories keep every frame).
2. **The slider lands on frames** (owner: "if you just release mouse and it jump it make people not trusting you").
   A press, a drag and the slider keys put the play head on the nearest whole frame within what is loaded, and a drag
   draws that frame, so letting go moves nothing. Only playback with Smooth on draws between frames.
3. **A frame still decoding is marked, not replaced** (lead, after explaining it to the owner). When a seek lands on a
   frame whose coordinates are not loaded yet, the stage draws the nearest loaded frame; the frame number stays on the
   play head and shows as pending, and the details card shows waiting, until the frame itself is drawn. The number
   never shows the fallback frame.
4. **R59's ceiling rises for correctness.** The audit fixes raised the code count above 44,812 (the gzip reader alone
   adds about 270 lines). The ceiling is reset to the merged code count at the release merge, as item 4 of R59 says;
   it ratchets down from there toward the v0.3.0 target.
5. **Where the audits stop** (owner, 2026-12-07: "you need to stay on top the audit and choose where to draw the line";
   the lead's line). The fourth Codex audit is the last full re-audit; its blocking findings are fixed and checked by a
   review of their own diff, then the release merges. A finding **blocks** when a user can reach it inside the
   supported envelope (up to 100,000 atoms, plain or gzipped text, any frame count, frames of ordinary size): a wrong
   picture (positions, images, bonds, polyhedra, a preview that disagrees with the exact frame), a crash, a blank or
   stuck state, a leak that outlives its tab, a lost edit, or any slowdown against v0.1.0 on the desktop acceptance runs.
   A finding that needs inputs beyond the envelope or adversarial ones (every atom changing image on every frame at
   200,000 atoms, one frame of 100 MB), memory accounting that is inexact only there, low-severity cleanup and
   readability do not block: they go to the changelog's Known limits and to the v0.3.0 plan. A blocking finding whose
   fix is a redesign also waits for v0.3.0, and its case is named in Known limits.

### 8.6 Step 4h: packaging re-audit and fix (owner, 2026-12-05)

The owner, reading `completeLigand(ligand, byIndex, graph, secondaryRules, cell, windowTest)` and
`polyhedronShell(ref, byIndex, file, graph, config.polyhedra, cell, periodic)`: a call must be readable without its
signature. The fix is **held until after 4c.D** (one caller shape left), then:

1. **Re-audit** (Codex and Sonnet, read-only, TS and Python): long positional lists, argument groups passed together
   that are one concept (a frame's sites, graph, cell, window and pair test), bare boolean or flag arguments, option
   bags with one user. Measured at f010ad35: TS 116 of 2,748 named functions take 5 or more positional parameters (19
   take 7 or more); Python 73 of 785 (22 take 7 or more); the neighborhood group is passed at 19 TS and 17 Python call
   sites.
2. **Fix:** a stage helper takes the frame it works in, the subject of the call and the rules it applies
   (`completeLigand(frame, ligand, rules)`), with any other option in a named object; the Python twins change in the
   same commit so the Python and TS v6 parity stays a real check. Other findings are fixed by area, each with outputs
   unchanged.
3. **Guard:** a test fails on an exported function with more than three positional parameters; the cases left at the
   start sit on an allowlist that may only shrink (as the boundary exceptions do). The guard is
   `tests/always/test_positional_params.py`: the TypeScript side runs `web/test/support/positional-params.mjs` under node,
   the Python side is an `ast` walk, and the allowlists are `tests/always/positional_params_ts.txt` and `_py.txt`.

**Ownership, not only packaging (owner, 2026-12-05).** The long lists are often a sign that a concept has no owner at
the layer that uses it. The frame's neighborhood is the example: the engine already bundles it as `FrameFacts`
(`engine/frame-facts.ts`), but that type lives above `rules/` and `compile/`, where `completeLigand` and
`polyhedronShell` live. So `engine/assemble-frame.ts` takes its own bundle apart (`facts.byIndex, facts.graph, …,
facts.cell, facts.test`) to make the call, and v5's `pipeline.ts` passes loose locals. The re-audit therefore asks of
each clump: which module owns this concept, and is that owner at or below every layer that reads it? The fix moves the
type to its owner first. Here, one frame-neighborhood type (sites by index, the file's atoms, the neighbor graph, the
cell, the periodic flags, the pair test) is defined once in `build/rules/`, `FrameFacts` holds one rather than
copying its fields, and the helpers take it. Only after that are signatures shortened. Findings name the owner they
propose, with the layer that type goes in, and Python follows the same ownership (`compile/frame_facts.py` and the
helpers in `compile/bonds.py` and `compile/selection.py`).

**Query interface (owner, 2026-12-05).** The helpers also take the raw storage because each one runs the same lookup
itself: neighbor entry, then site by index, then image by shift and cell. `image(siteAt(byIndex, nb.index), …, cell)`
appears 6 times and `graph.get(` 8 times, across `rules/bonds.ts`, `compile/clusters.ts` and `engine/run-facts.ts`. The
owner of the neighborhood should answer the questions its callers ask: the partners of a site as imaged sites with
their distance and shift, the site a ref names, and whether a pair is in the window. Callers then never see `byIndex`,
`graph` or `cell`, and `completeLigand` reduces to a loop over `frame.partnersOf(ligand)` with its rules. The audit lists
each repeated lookup sequence, and the type gets one query per question. Storage stays private to the owner, and the
signatures get shorter as a result.

**`xxxOf` with more than one argument (owner, 2026-12-05).** `xxxOf(value)` with one argument reads as a property of
that value. It is the right form for plain data, because worker messages are structured-cloned and configs come out of
zod as plain objects. `xxxOf(a, b, c, …)` claims one owner and then takes several parts. That points to an owner that
does not exist yet. Measured at 247231fc: 122 exported `*Of` functions in `web/src`, of which 66 take two or more
parameters. The worst are `candidatesOf` with 6 and `shapeColorOf`, `moleculesOf`, `baseSitesOf` and `headerOf` with 5.
The audit lists every multi-argument `*Of` with its missing owner, and every name exported from more than one module
(`runOf` in `read/structure/decode/fill.ts` and in `engine/run-types.ts`). The fix makes the owner a value or a context
with a query.

**Plain data, good interface (owner, 2026-12-05).** Worker messages and zod configs are plain data. That is no reason
for a loose interface. Each owned type gets one module of its queries, named for the type and imported as a namespace
(`import * as Frame from …`, then `Frame.partnersOf(frame, ligand)`), with the owner first and then the question. Where
a query needs an index (sites by index, the neighbor graph), the receiving side wraps the plain value once
(`FrameView.of(data)`) and asks the view. Only plain data crosses a worker boundary. The audit names its findings with
the standard terms: data clump (fix: introduce a parameter object), reach-through (Law of Demeter), and missing expert
(Information Expert: the owner answers).

**Collection queries.** `web/tsconfig.json`'s `lib` was raised on 2026-12-05 (owner OK), so any step can use it now:
ES2023, `esnext.iterator`, `esnext.collection` and `esnext.object`. TypeScript 5.6 has no `es2024` lib. This gives
iterator helpers, `Map.groupBy` and `Object.groupBy`, which every browser gemmy targets supports. The floor is in
`web/README.md`. The owner's queries return lazy
iterators that callers chain on, and hand-rolled find, filter and min loops over them become chains. The owner approved an external library where the built-ins are
inconvenient. 4h adds **remeda**: it has no dependencies and is typed, and esbuild ships only the functions imported.
Its `firstBy` replaces the 5 hand-written best-so-far loops. `times` replaces the 35 `Array.from({ length })` ranges
where it reads better. `sumBy`, `uniqueBy`, `zip` and `sortBy` replace hand-written equivalents the audit finds. The
dependency is installed in the main checkout once no agent is building, because linked worktrees share its
`node_modules`. Python's compile side uses `itertools` and `min(key=…)` (add `more-itertools` only if needed). The
render side stays stdlib-only, because Blender runs it.

**The re-audit (2026-12-05, Codex and Sonnet, read-only, at 0c63017f).** Reports: the session notes
`4h-audit-codex.md` and `4h-audit-sonnet.md`. Both agree. The guard counts 206 TS and 113 Python functions with four or
more positional parameters (68 and 49 with five or more), and 62 exported multi-argument `*Of` in TS. Exported names
defined twice: `pairKey` (3 modules), `runOf` (3), `boxOf`, `withinLimits`, `decodeAddress`, `wordAt`,
`pairDistances`, `openServed`. `findClusters` takes a `shown` it never reads, in both languages.

The owners, each with its TS and Python twin in one commit:

| Owner | Holds | Answers | Engine overlap |
|---|---|---|---|
| `FrameNeighborhood` (`rules/frame-neighborhood.ts`, `compile/frame_neighborhood.py`) | base sites by index, far mask, graph, cell, periodic axes, pair admission | `partnersOf`, `siteAt`, `imageAt`, `resolveRef`, `admits` | yes |
| `DisplayPlacement` | cell, box, periodic, eps, limits | snap, image count, shifts, Cartesian inclusion | yes |
| `Coloring` (exists) | config, scheme table, label to element | `resolve`, `shapeColor`, `exceptNames` | yes |
| config query modules (`SceneConfig`, `CellConfig`, `SelectConfig`, `DisplacementConfig`, `DetectionConfig`), `RuleAddress`, `DistanceWindow` | the plain zod values | rule lists, axis ranges, row lookup and movement | after the cutover |
| `ScanStep`, `ScanChunk`, `push`/`finish` | a scanner step's window, end and log | line access, finality, frame completion | no |
| `DecodeBatch`, `DecodedFrameView` | a batch's bytes, setup, origin and header | cell, columns, fractions | no |
| `SceneIndex`, `SlotLayout` queries, `DrawnSample` | the scene document, the layout | entries, addresses, refs, pick owner | page side |
| `KeySpec` (`model/scene`) | required and optional keys | `checkKeys`, `checkEach` | no |
| `PageSpec` (Python `view.py`, `site.py`, `serve.py`) | a page's title, tabs, assets | `render_page` | no |

**Order.** Wave 1, now, on disjoint files away from `build/engine/`, `build/rules/`, `build/motion/`, `build/trajectory/`,
`build/derived/` and `view/draw-data/` (step 4b owns those until it merges): the scanner with its Python twin; config
edits (`RuleAddress`, `DistanceWindow`, named rule drafts); the page, camera, trace and style-panel renames with the
Python page twins; `KeySpec` and the Blender `add_cylinder`. Then decode and normalize, after the scanner. Wave 2, in
order, after step 4b merges: `FrameNeighborhood` with the helper signatures (`completeLigand(frame, ligand, rules)`)
and the Python twins in one commit, then `DisplayPlacement`, `Coloring`, the config query modules, and the draw-data
and worker renames. Remeda is added in its own commit before the collection changes, which land with their areas; the
trace's `bestCurve` keeps its last equal-score winner. Every step keeps outputs unchanged (golden files, the parity
tests) and shrinks the allowlists; a guard against exported names defined twice is added.

### 8.7 The release after phase 4 is v0.2.0 (owner, 2026-12-05)

The owner: ship a release after phase 4 (after 4c.S, 4c.D, 4h, 4f and the phase-4 audit), before phase 5. Name it with a
proper version, because "release 2" says nothing.

- **SemVer, below 1.0:** `0.MINOR.PATCH`. A minor bump may break the config, the scene file or the CLI; a patch never
  does. 1.0 is decided once the config format and scene schema are stable, after phase 5 at the earliest.
- **Retroactive v0.1.0:** the first release, main at `f80c6112` (2026-12-01), is tagged `v0.1.0`. This release is
  **v0.2.0**: scene schema 6 and the new data model break saved v5 scenes.
- **One version source:** `pyproject.toml`'s `version`. The wheel, a new `gemmy --version`, the viewer build (shown in
  the page's help/about text) and the hosted site read it. `web/package.json` stays unversioned. The scene schema version
  (`scene_version.json`) is a separate counter and is unchanged.
- **`CHANGELOG.md`**, one section per version. Each section says what changed for users, then what breaks and how to
  migrate. v0.2.0's section is written from §1's behavior changes, so nothing is left out. v0.1.0 gets a short section.
- **Release prep (step 4r, after the phase-4 audit, Haiku):** bump to 0.2.0, add `--version` and the page's version
  line, write the changelog, run a full check. Then merge to main and sync per the push rules. The tags `v0.1.0` and
  `v0.2.0` are pushed with that release, only on the owner's go.
- **Patch releases after v0.2.0 (owner):** once a version is out, fixes ship as their own patch release (0.2.1, …) and
  do not wait for a phase. They qualify only if they break no config, scene file or CLI (fixes, speed, UI polish within
  `docs/ui.md`, docs); a break waits for the next minor. The gate is the full desktop check plus a Codex audit of the
  diff since the last tag. A minor release keeps the full audit of the merged state. Each patch release bumps the
  version, adds a CHANGELOG entry and a tag, and ships only on the owner's go.
- **Names from here on:** plans and messages say v0.2.0. The branch keeps the name `release-2` until it merges, because
  live worktrees use it.

