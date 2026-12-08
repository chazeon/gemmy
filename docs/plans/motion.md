# Motion: how trajectories play

How the viewer plays a trajectory: what is compiled once, what moves per frame, how bonds and polyhedra form and
break, and which thread does what. This is the design as the code has it. The dated decision log, review findings,
measurements and build notes are in `docs/archive/motion-log.md`. Section numbers are the original ones, so a `§10.x`
or `§11.x` in a code comment or test points into that log (and `§2` to `§7` here). UI rules: `docs/ui.md` ("Player
bar", "Style panel: the window model"). Reader rules: `docs/plans/reader-contract.md`. Where each file lives:
`web/src/trajectory/README.md`.

## 2. The model: compile once, move many times

Running the whole `compileStructure` per frame is the wrong shape: it would re-pick the shown atoms, renumber points and
rebuild every mesh, so atoms would pop in and out and nothing could be interpolated. Instead split the work:

1. **Topology, once**, on frame 1: which atoms and images are shown, their materials, labels, point ids. This is
   today's compile, unchanged. The file opens paused on frame 1, like a video player; dragging the slider moves the
   play head and never re-runs this step.
2. **Positions, per frame**: for every shown point (`index`, `shift`) its position in frame *k* is the atom's
   *unwrapped* position plus `shift · cell_k`. Points keep their ids across frames, so the scene's references stay valid.
3. **Connectivity, per frame, with memory**: bonds and polyhedra are re-detected per frame and turned into events
   (§4), not rebuilt from scratch.

Unwrapping is required: a trajectory written wrapped makes an atom jump across the cell when it crosses a face. Unwrap
by the minimum-image step from the previous frame (`Δ − round(Δ_frac)`), once at read time. Variable cells (NPT) work
because `shift · cell_k` uses each frame's cell.

**The edge of the shown region: follow the same atoms** (owner's choice, §9). Whatever frame 1 shows stays shown and
moves; nothing is re-selected per frame. The edge can get ragged over a long run, which is fine: the compile already
shows atoms past the box. In `pipeline.ts` the box is only the start. Atoms outside it are added as bond ends
(`complete: "ends"`, `findBonds`), polyhedron ligands (`addPolyhedra`), one more hop for ligand bonds
(`complete: "polyhedra"`, `completeLigand`), clusters (`addClusters`) and displacement corners. Polyhedra are always
drawn whole. Each such atom is a point (`index`, `shift`), so it moves by the same rule as the atoms in the box.

What the motion code adds to this: the atoms that come in through connectivity, not through the box, depend on which
bonds and polyhedra exist, and in a trajectory that changes from frame to frame (§4). So there are two kinds of points:

- **Box points** (the box, the limits, the selection): picked on frame 1 and shown on every frame.
- **Completion points** (bond ends, ligands, the extra hop, cluster members): shown while a bond or polyhedron that
  needs them is alive, and grown or faded with it (§4). The point table covers every point needed on any frame, so a
  ligand image that only joins on frame 400 still has its id from the start and is hidden until then.

Points reached through bonds formed on a later frame: the neighbor list of frame *k* gives the image shift in
*wrapped* coordinates. It is turned into the unwrapped frame with each atom's accumulated wrap count
(`S + n_i(k) − n_j(k)`), so a ligand found on frame *k* is the same image that stays next to its center after that.

## 4. Bonds and polyhedra that form and break

- **Hysteresis, on by default.** A bond forms when `d < r_on` and breaks only when `d > r_off = r_on · (1 + h)`
  (default `h = 0.05`). This stops a bond near its cutoff flickering every frame. Polyhedra follow from the same bond
  graph, so they inherit it.
- **Debounce, on by default**: an event that reverses within `m` frames is dropped (default `m = 3`).
- **Tunable in the style panel.** `h` and `m` are config keys (a `motion` table in the compile config, strict like the
  rest) with style panel controls: a new `motion-nodes.ts` section and `config-edit-motion.ts`. Changing either one
  re-runs only the cheap hysteresis pass over kept candidates, so it updates live (§5.2). The defaults above are a
  starting guess, to be checked on a real run.
- **Events, baked.** The bake walks the frames once and writes, per bond and per polyhedron, its alive intervals
  `[k_start, k_end)`. A completion point (§2) is alive on the union of the intervals of the bonds and polyhedra that
  pull it in; a polyhedron stays whole because its ligands share its interval. Playback looks events up; it never re-detects. This is the "polyhedral build / destroy baked"
  in the notes.
- **Smooth appearance.** Over a short ramp (a fraction of a frame interval) a forming bond grows from its atoms and a
  breaking one shrinks; a polyhedron scales/fades in or out. A polyhedron whose vertex set changes (a 5-fold becomes
  6-fold) is a break of the old and a form of the new, cross-faded.
- **Bond detection is optional per scene**: a scene with no bonds and no polyhedra (the owner's usual style for oxides:
  cation spheres, TM polyhedra only) skips everything except the polyhedra centers' neighbors.

## 5. Speed: never block, do little, measure

Today nothing in the viewer runs in a worker, and the fastatoms wasm is built single-threaded
(`FASTATOMS_WASM_SINGLE_FILE`, no pthreads). Motion changes that: reading and baking a trajectory takes seconds, and
the page must stay responsive the whole time.

### 5.1 Two threads with one job each

- **Main thread: only playback.** It moves the play head, interpolates (§6), writes instance matrices and polyhedron
  vertex buffers, and draws. It never parses, never runs a neighbor list, never builds a hull. Budget: ≤ 4 ms per
  displayed frame for 10 k shown points, so 60 fps holds.
- **A motion worker: everything else.** It loads its own copy of fastatoms and the compile code (a third bundle,
  `motion.js`, built next to `viewer.js` and `compile.js`). It gets the dropped `File` itself (a File can be sent to a
  worker and sliced there, so the main thread never holds the text). It builds the frame index, parses, unwraps and
  bakes, and sends results back in chunks of frames.
- **Streaming, like a video.** Frames are playable as soon as their chunk arrives. The slider shows a "buffered"
  stretch the way a video player does. Playing past it waits on the buffer, and seeking past it asks the worker for that
  stretch first. The first frame is drawn before the rest is read.
- **Transfer, not share.** Chunks are `Float32Array`s whose buffers are *transferred* (zero-copy, ownership moves).
  `SharedArrayBuffer` would need COOP/COEP headers, which the hosted site on GitHub Pages cannot send, so it is out.
- **Fan out only the part that parallelizes.** The neighbor search per frame is independent across frames.
  Hysteresis is a sequential walk, but cheap. So the bake is two passes: (1) per frame, the *candidate pairs* within
  the largest break distance, which can run in a small pool of workers (`navigator.hardwareConcurrency − 1`, capped at
  4), each with a range of frames; (2) one sequential pass over those pairs for hysteresis, debounce and intervals.
  Start with one worker and add the pool only if step 1's numbers say pass 1 is the bottleneck.

Only hosted and `gemmy serve` pages have the compiler (`scene/compiler.ts`), so only they get motion. A single-file
page shows frame 1 as it does today.

### 5.2 Do less work

- **Verlet skin instead of a neighbor list per frame.** Build the list at `r_max + skin` and keep it while no atom
  has moved more than `skin / 2` since it was built. In between, only the listed pairs' distances are recomputed, from
  the unwrapped positions (the pair's shift stays valid in the unwrapped frame, §2). A full list then runs every 10–50
  frames, not every frame. This is plain TS over the pairs fastatoms already returns, so fastatoms needs no change.
  Only if the full list still dominates, ask fastatoms for a batched call (the `gemmy-fix-<topic>` branch).
- **Search only the species that have rules.** The neighbor search runs on the subset of atoms some visible bond,
  polyhedron or cluster rule names, for example the cations and O, not the H. A scene with no rules skips the search
  entirely.
- **Keep the candidates, so the panel is live.** Pass 1 keeps the pairs out to the largest break distance the style
  panel's slider allows (`r_on · (1 + h_max)`), not just the current `h`. Moving `h` or `m` in the panel then re-runs only
  pass 2, which is milliseconds, so the control updates live instead of re-baking.
- **Hot path in typed arrays.** The compile code uses `Vec3` tuples, which is fine for running it once. The
  per-frame code (interpolation, bond cylinder matrices, polyhedron vertex gather) works on flat `Float32Array`s and
  allocates nothing per frame. Visibility and ramps are a per-instance scale (or an alpha attribute), never added or
  removed meshes. Instance buffers use `DynamicDrawUsage` and are marked for upload once per frame.
- **Draw only when something changed.** Paused and still, the loop draws nothing new (`render/loop.ts` already runs on
  `requestAnimationFrame`).

### 5.3 Hashing the chemical environment

Hashing helps here, but as a cache key, not as a way to share geometry between different centers:

- **Polyhedron topology cache (worth it).** The key is the center's point plus its sorted ligand point ids. While a
  center's key is unchanged, its hull's faces (the index buffer) are reused and only vertex positions move. The hull is
  rebuilt only when the key changes (a ligand joins or leaves), or when a cheap per-face test finds that motion has
  made the old faces invalid (a vertex now lies outside a face's plane, as happens when an octahedron twists through a
  different triangulation). In most frames of a solid, that means zero hulls.
- **Bake cache (worth it).** The key is a hash of the file (its size plus a hash of its first and last MB, to stay
  cheap) plus the connectivity rules. The finished bake goes into IndexedDB under that key, so reopening the same
  trajectory is instant. Per the storage rules this is a convenience: a miss just bakes again.
- **Environment classes by species (not for speed).** A hash of (center species, sorted ligand species, coordination
  number) groups environments into classes like "Si O6" or "Si O4". That is a feature, for coloring by coordination or
  counting environments over time, and a later one. It does not make anything faster: two centers with the same class
  still have different geometry, so they cannot share hulls.

## 6. Smoothness and time

- **Time is continuous**: the play head is `t ∈ [0, N − 1]` in frames. Frame `k = floor(t)`, `α = t − k`, and every
  position is interpolated between frames k and k + 1. The unwrapped *fractional* coordinates and the lattice rows are
  lerped separately, then multiplied (`(lerp f) · (lerp cell)`), rather than lerping Cartesian positions. In a box that
  changes shape, an atom then stays at the same place in the cell between frames. `motion-compile/motion.ts` does this, and a
  test pins it. This makes playback at any speed smooth and makes scrubbing continuous.
- Linear first; Catmull-Rom over 4 frames is a later option for coarse sampling (a toggle, not the default, because it
  overshoots).
- **Percentage**: the slider shows and accepts a fraction of the run (`t / (N − 1)`), with the frame number (and the
  timestep, when the file has one) next to it. Keyframes "by percentage of playback" are then just this mapping; the
  player stores `t`, not a percentage, so frame-exact seeking stays possible.
- Speed in frames per second, with a stride (play every *n*th frame) for long runs; loop and bounce modes.

## 7. Where things live (files, by concept)

Viewer and compile (TS):

| File | What |
| --- | --- |
| `web/src/trajectory/read-job.ts`, `coordinator.ts`, `store.ts` | the read: frame refs from the scanner, batches, the checks and unwrap, the page's frames |
| `web/src/motion-compile/motion.ts` | per-frame point positions from (index, shift) + unwrapped frame |
| `web/src/motion-compile/connectivity.ts` | hysteresis, debounce, bond and polyhedron alive intervals (the bake) |
| `web/src/motion/entry.ts` | the motion worker's bundle entry (`motion.js`): read, unwrap, bake, send chunks (§5.1) |
| `web/src/motion-compile/candidates.ts` | pass 1: Verlet-skin candidate pairs per frame (§5.2); pure, with `motion-compile/pairs.ts` |
| `web/test/support/hull-cache.ts` (test support) | the polyhedron topology cache (§5.3) |
| `web/src/scene/motion-client.ts` | the main-thread side: start the worker, receive chunks, the buffered range |
| `web/src/draw-data/motion-frame.ts`, `animate.ts` | given `t`: the pure frame writes (motion-frame), and applying them to the three.js meshes (animate) |
| `web/src/react/player-bar.tsx` | play/pause, slider, frame/percent readout, speed; placement per `docs/ui.md` |

The IndexedDB bake cache of §5.3 is not built. `hull-cache.ts` (test support) is built and tested but not wired into the bake (§10.7i).

Plus the style panel pair from §4: `web/src/react/style-panel/motion-nodes.ts` and
`web/src/compile/config-edit-motion.ts`.

Viewer only, so in this phase TS leads: there are no Python twins and no `scene.json` contract change. That reverses
the usual "Python is the reference" order for these files, on purpose. Their tests are node tests on synthetic
fixtures (`tests/viewer_bundle.py`) rather than parity tests.

**Later phase: Blender (offline).** Blender is not realtime, so it needs no interpolation and no keyframes: the outer
process writes one scene per rendered frame (or one scene plus per-frame positions) and Blender renders them one at a
time. Then come the Python twins (`readers/trajectory.py`, `compile/motion.py`, `compile/connectivity.py`), with
parity tests against the TS, and the scene contract change (its own commit, a `SCENE_SCHEMA_VERSION` bump, golden
files updated deliberately). The events from §4 must be the same on both sides, so that a bond breaks on the same
frame in the viewer and in the render. All renders go through `.claude/tools/memguard.sh`, tiny only.

## 10. Rules by module

### 10.1 Reading (structure/trajectory.ts, reader contract R15–R18)
- **One reader.** `TrajectoryStream` reads in chunks. `readTrajectory` is the same stream fed the whole text, and each
  frame is read by the existing `readStructure`, so the type maps, labels and id order come from one place. The
  existing reader already sorts dump rows by id, so no second sort was needed.
- **A cut frame in the middle is an error** (R15), raised as soon as the next frame shows it, and naming that frame.
  Only a cut *last* frame is dropped, with a note. Why: only the end of a file can still be being written.
- **Every frame has the same periodic axes** (R16).
- **Memory.** Only frame 1's `Structure` is kept. Later frames become flat coordinate arrays right after their checks.
  A stream that has thrown is closed.
- **Dump frames come out one frame late.** The next `ITEM: TIMESTEP` is what ends a frame. That keeps a frame's
  trailing blocks and settles the next frame's header blocks. Kept as is: it costs one frame of latency in a file read.
- Known limits, accepted: an extxyz row counts as whole at 4 fields (R4's dump check has the same limit), and
  timesteps past 2^53 lose precision.

### 10.2 The worker (motion/, scene/motion-client.ts)
- **Transfer, not share.** Frame buffers move to the page without a copy. `SharedArrayBuffer` needs COOP/COEP headers,
  which GitHub Pages cannot send.
- **Frame 1's `Structure` rides on the first batch of frames** (`FramesBatch.structure`). There is no separate message
  type, so the page has one path.
- **An error discards the whole partial trajectory,** including frames already posted. A truncated `.gz` ends in an
  error (DecompressionStream fails at the cut), unlike a plain file's cut last frame.
- **Locating motion.js (integration step):** a `gemmy-motion` meta, checked by the same address rules as
  `gemmy-compiler`, and shipped by view.py, site.py and serve.py under a hashed name on the site. It is not derived
  gh-pages passes it.
- **Boundaries:** `structure/` and `compile/` use no DOM and no worker globals, so the same code runs in node, the
  page, compile.js and the worker. The worker imports nothing from `scene/`; the gzip test moved to
  `structure/gzip.ts`.

### 10.3 Positions (motion-compile/motion.ts)
- **Interpolation lerps fractional coordinates and the cell separately, then multiplies** (§6). A test pins it.
- A time of ±Infinity clamps to the ends, so an animation loop never throws. NaN is an error. Atom indices are checked
  before anything is written.

### 10.4 Candidate pairs, the Verlet skin (motion-compile/candidates.ts, motion-compile/pairs.ts)
- **The unwrapped shift is S_u = S_w + n_i − n_j,** where n is an atom's wrap count. A
  mutation test pins it.
- **The reuse bound is the largest atom move plus the second largest, plus a cell-change term**
  (cutoff · ‖L_k⁻¹‖ · ‖L_b − L_k‖). The reviewer re-derived it. Results equal a full search on every frame.
- **`candidatePairs` takes the Trajectory,** reading pbc from `structure.pbc`, so the periodic axes have one source.
- **Pairs are canonicalized and deduplicated,** so a search that returns only half the list still works. The tie-break
  rule lives once, in `pairs.ts` (`isCanonical`).
- **`DEFAULT_SKIN` is 1.5 Å,** from the real-dump sweep (§5.4). A skin smaller than the motion is slower than no skin
  at all (0.3 Å: 7.8 against 3.0 ms per frame).

### 10.5 Bond intervals (motion-compile/connectivity.ts)
- A pair missing from a frame's candidates counts as far. On its first frame a pair is alive only if near.
- **Debounce fills short gaps first, then drops short runs.** A run that touches the first or last frame is never
  dropped for being short. A test pins the order.
- `formDistance` is asked with the smaller atom first, so the result never depends on which frame saw a pair first.
- A bond with no interval after debounce has no entry: a missing key means never alive.
- **Finding:** debounce alone hides most flicker (the default m = 3 fills one-frame gaps). The style panel should say
  how the two controls overlap.

### 10.6 The polyhedron cache (compile/hull-cache.ts)
- **Keys are numbers,** one per (center, ligand set) lifetime, assigned by the caller. The ligand order stays fixed for
  that lifetime. Text keys cost as much as they saved at 50 k atoms.
- **Stats are split into built, invalidated and reused,** so a low reuse share says whether keys changed or faces
  went bad.
- **The tolerance is strict** (FLAT_TOLERANCE on the polyhedron's scale). Reuse gives *a* valid hull of the same
  points, not always the triangulation a fresh build would pick.
- **Findings:** octahedra almost never flip (their squares lie inside, not on the hull). Polyhedra with near-flat quad
  faces (cube, prism) do flip, and loosening the tolerance for them is a visual choice left for later. On the synthetic
  benchmark most rebuilds were key changes from having no hysteresis. Real faces going bad were 2% at 5 k atoms.

### 10.7h The bake wired into the player
The design:
- **Where it runs:** in the motion worker, as the frames stream. Pass 1 (candidates) runs on each frame before its
  buffer is transferred, so the worker keeps only the candidate pairs, never the frames. After "done" the worker runs
  pass 2 (`bondIntervals`) twice and posts one "bake" message (`motion/protocol.ts`, types in `motion-compile/baked.ts`):
  - **bonds**: pairs joined by a visible bond rule. The worker gets, per kind pair, the ordered ranges (min_distance,
    max_distance) of the rules that name it (`rulesNaming`'s order), and pass 2 tracks per pair which rule draws it: the
    first rule whose range holds the distance, both ends included, as the static compile (`bestBondRule`) picks. A pair
    stays with its rule inside the range widened by the hysteresis at both ends (r_on (1 + h) and r_min / (1 + h)),
    unless an earlier rule holds the distance inside its range narrowed by the same factor. Runs are per (pair, rule),
    debounced each. With h = 0 the rule is `bestBondRule`'s. A single r_min floor per kind
    pair does not exist, so two rules with different windows on one pair are two bonds, not one window from
    the smallest min to the largest max;
  - **links**: center–ligand pairs of a visible polyhedron rule. The ranges of a kind pair are the polyhedron rules that
    take either as the center (`linkRulesOf`), each with its own min and max; the rules are independent, each holds a
    link inside its own range with the same hysteresis, and a baked link entry is one (pair, rule). A polyhedron's ligand
    set on frame k is the center's links of its rule alive on k (this replaces `withinOwnWindow`, which narrowed the
    shared window without hysteresis or debounce).
- **What the worker is told:** kinds, not rules. The page turns the scene's atom points into kinds (one per distinct
  label and element), with two kind × kind tables of form distances (`BakeRules`). An atom that no scene point follows
  has kind −1 and is never baked, so the bake only sees the shown atoms. The candidate cutoff is the largest form
  distance times (1 + h). A recompile that changes the rules restarts the read (8 s on the real dump). Keeping the
  frames twice to re-run pass 1 would cost 176 MB.
- **Edge rule A holds:** no point is added. The whole-run scene is the frame-1 scene plus the bonds and polyhedra that
  form later between points already shown. A bond or polyhedron that would need a point that is not shown is not drawn
  in that interval. That is the ragged edge the owner accepted. (The points added are the
  wandering images (§10.7j) and the atoms the window cut on frame 1 along a non-periodic axis that walk in, below.)
- **Outside atoms.** The frame-1 compile of a trajectory also returns its *outside atoms*
  (`compile/outside-sites.ts`, found by `compileFirstFrame` in `compile/first-frame.ts`; the shape, `withOutside` and `NO_OUTSIDE` are the pure `outside-atoms.ts`): every atom no copy of which is in the window and that lies outside
  it along a non-periodic axis (tested as the window tests it, by its own fraction or by its molecule's center), each with
  the point and the atom primitive the compile would give it (ids `o0`, `o1`, ..., and the materials they name; the
  selection applies, a hidden atom has no primitive and is left out). They travel next to `molecules` and `centering`
  (the frame-1 result's `outside`, the session's `frame.outside`, replaced with the scene by a recompile); the scene is unchanged.
  The wander scan (`motion-wander.ts`) scans `withOutside(scene, outside)` and counts the zero shift for an outside atom
  (the scan skipped it for a shown point, whose own image is in the scene); a hit becomes a newcomer copied from the
  atom's primitive, with its material, as a wandering image is copied from its source. `bakeRules` gets the scene with them added (`withOutside`) and gives them kinds, so a
  bond or polyhedron forms with an atom that walks in. A bond or polyhedron that needs a point none of these made is still
  not drawn (the ragged edge)..
- **The whole-run scene** (`motion-compile/motion-topology.ts`, pure): frame-1 primitives keep their index. Every primitive
  gets its runs in an `AliveTable`, or null for always alive:
  - a bond's runs are its (pair, rule)'s; a bond is one primitive per (point pair, rule). A frame-1 bond takes the entry
    of the rule that holds its pair on frame 1; one the bake did not see is always alive;
  - a polyhedron is one ligand set over one run. When the set changes, the old polyhedron ends and a new one starts
    (§4), with the hull built from positions on its first frame. The coordination window still applies;
  - (a bond is alive only while both its ends are, and pulls in an end, when its rule completes
    ends (`pullsInFarEnd`: not `complete = none`, no selection), only on the frames its other end is inside the box, so a molecule wholly outside the window is hidden with its bonds; `atomsAndBondsAlive`.)
  - a point inside the display box is always alive. A point outside it (a completion point) is alive on the union of
    the runs of the bonds and polyhedra that touch it. A point nothing baked touches stays always alive.
  - A scene pair maps to a trajectory pair as (atom_p, atom_q, n_q − n_p), with n_p the whole cells between the
    point's frame-1 fraction (in the trajectory cell) and its atom's.
- **The render hides what is not alive** on frame floor(t): a dead instance gets a zero matrix, and a dead polyhedron's
  vertices collapse to one point. Picking skips them for free.
- **The page:** the scene is shown fixed-topology until the bake arrives (8 s on the real dump). Then it switches once
  to the whole-run scene (`updateScene`, the camera kept), and the tab's own doc stays the frame-1 scene for export.

### 10.7i Tuning h and m in the style panel

The decisions:
- **Contract first** (commit a181c5b): a `motion` table, `hysteresis` (0 to 1, default 0.05) and `debounce` (an
  integer ≥ 0, default 3), strict in Python and TS. Python accepts it and nothing there reads it yet, so a config stays
  one contract. The scene does not carry the config, so no golden file changed.
- **Live means pass 2 only.** The worker stays after its bake and keeps its candidates. A change of only h or m posts
  a retune, and the worker answers with a new bake; any other rule change still re-reads the file.
- **Headroom for raising h.** Candidates cover h up to 0.2 (`MAX_TUNED_HYSTERESIS`, the panel's top), so raising h
  inside the panel's range never re-reads. A config h above 0.2 collects at its own h. The cost is a larger pass-1
  cutoff (2.0 Å × 1.2 instead of × 1.05 for the real run's Si–O); measured below.
- **One Motion section**, shown only while a trajectory is on show: hysteresis as a percentage (0–20 %), debounce as
  "ignore blips shorter than N frames" (0–20).
- **The polyhedron topology cache (§5.3) is not wired.** A polyhedron's hull is built once per epoch, on its first frame,
  and then follows its points, so no per-frame hull is built and the cache has nothing to save.
- **Only the last retune is shown.** The page counts the bakes the worker still owes (one per open and per retune,
  answered in order), so an older reply that arrives after a newer request is dropped.
- **"Shorter than N" is strict.** A gap fills when it is shorter than m frames, so a six-frame gap needs m = 7. The
  browser test sets Ignore blips to 7 in the panel, checks the bond is alive in its gap, and checks the file is not read
  again (the `fileReads` hook).

### 10.7j Diffusing atoms: images and stretched bonds
- **Fix: a stretch gate.** Until the bake is in, a bond longer than its rule's max × (1 + h) is hidden
  (MotionFrame's break lengths, motion-rules.ts bondBreakLengths).
- **The owner's decision: keep the drifted atom and also show its periodic image** while the image is inside the box.
  motion-wander.ts sweeps the frames for whole-cell shifts that put a box atom inside the box, debounces them, and adds
  a point per (atom, image) (or extends an existing completion point's runs); bonds and polyhedra then map onto it.

## 11. Pool and window contracts

File names in this section that the code no longer has: `motion/pool-read.ts`, `motion/frame-index.ts` and `structure/trajectory.ts` were
replaced by `trajectory/read-job.ts`, the scanner (`web/src/scan/`, which is the frame index) and `trajectory/coordinator.ts`.
The batch messages, the window rules and the checks are written for that earlier layout; read them with `trajectory/README.md`.

### 11.9 Pool contract
The parse pool for plain (not gzip) files with a frame index. Coordinator: the motion worker's entry (`motion/entry.ts`),
through `motion/pool-read.ts`. Parse workers: nested workers of this same bundle, named `gemmy-parse`
(`motion/parse-worker.ts`, as the bake worker is named `gemmy-bake`). Their most is N = min(6, cores - 1, the file's
batches), the batches being ceil(bytes / BATCH_BYTES); a worker starts only when a batch finds every started worker busy,
so a short file starts few. With no `Worker`, or N = 0 (one core, or one batch), the same parse runs inline in the
coordinator (the executor is `parseBatch` itself, `lanes` 0). The core count is the page's (`OpenRequest.cores`, from
`navigator.hardwareConcurrency`): the motion files name no DOM global.

- **What is exact, what is pooled.** Frame 1 is always read the full way (`TrajectoryStream.readText`, the compile's
  Structure, ids, the checks). The last whole frame is read the full way too, from its start to the end of the file:
  that is where a cut-short tail is found and noted (R15). Frames 2 to the last whole frame but one are pooled, in batches of consecutive
  frames: a batch is the bytes from its first frame's offset to the next frame's offset, so every batch's end is an
  index offset (no frame's end is guessed).
- **Index.** The frame index streams its offsets per slice of the file (`motion/frame-index.ts` `frameStarts`, 8 MB
  slices, exact as before). `indexFrames` gives the offsets with the shared-header prefix (`headerOf`, null when the format
  has none), which the batches of fixed-cell XDATCAR frames 2+ are read with. A scan that throws (a cut frame before
  another frame, or a malformed frame) yields no index: the exact read then reads the rest of the file. A bare-CR file is
  indexed like any other (its lone CRs end lines, reader-contract.md). The coordinator cuts a batch once it holds at least BATCH_BYTES (4 MB, §11.7 step 3) of frames whose ends are known. The index's count is posted (`index`) when the scan ends.
- **Requests (coordinator → parse worker), `ParseRequest`:**
  `{ kind: "parse", batch, file: Blob, from, to, starts, reader, options, prefix, firstFrame }`
  - `batch`: the coordinator's batch number, counted from 0 in file order.
  - `file`: the whole File/Blob. A Blob is sent by reference, so no bytes are copied to the worker; the worker reads
    `file.slice(from, to)` itself.
  - `from`, `to`: the batch's bytes in the file (`to` is an index offset, or the start of the last frame).
  - `starts`: each frame's start, relative to `from`, in file order (the framer's `timestep` needs them).
  - `reader`: the row's name in `structure/readers.ts` (`readerNamed` gives its framer and fastatoms format).
  - `options`: the read options (`ReadStructureOptions`, structured clone).
  - `prefix`: the header a shared-header frame is read with (`withHeader`, a fixed-cell XDATCAR), or null.
  - `firstFrame`: the frame number of `starts[0]`, counted from 1, for error messages.
  - Rules (`ParseRules`, `{ kind: "rules", spec }`), sent once to each worker when it starts, and only when the read has a
    bake: the spec of pass 1 (`batchSpecOf`, bake.ts). A worker without rules only parses.
- **Pass 1 in the worker.** A worker with rules runs pass 1 on each batch it parses,
  after the parse: the batch's frames sorted by id (as the coordinator sorts them), unwrapped from the batch's own first
  frame (`batchUnwrapped`, R17 with no frame before the batch), then the batched neighbor search (`batchCandidates`, the
  same as the bake's). The reply's `candidates` (`BatchCandidates`: the frames' pairs, the full searches, the time) are
  transferred. The coordinator applies the batch as before (R16, R17 and the timestep check against frame 1 and the
  previous frame). If the batch passes, it moves the candidates to its own unwrap: the coordinator's unwrap is the
  batch's own plus whole cells per atom, the same on every frame of the batch, namely the first frame's unwrapped less
  its raw, rounded (`batchOffset`); each pair's shift gains offset_i − offset_j (`shiftCandidates`). The wrapped positions
  and the distances do not change; a pair with i < j stays canonical, and a pair of one atom keeps its shift. The bake
  takes these candidates (`BakeSink.candidates`) and does not see the frames' pass 1 again. A batch that fails a check,
  is refused, or is not batched (frame 1, the cut-short tail, gzip, the stream's batches) gets pass 1 in the bake
  (`BakeSink.frames`), so every frame's pass 1 runs exactly once.
  - Rebake and retune (compile, §10.7h): a rebake reads the file again, so the pool gets the new rules; a retune keeps the
    candidates (the spec's cutoffs do not depend on the hysteresis within MAX_TUNED_HYSTERESIS).
  - Parity (tests/test_ts_pool.py `test_pass_one_in_the_parse_workers_gives_the_bake_of_pass_one_in_the_bake`): every
    trajectory text the suite has, plus a synthetic drift whose atoms cross the faces, at four batch sizes: pass 1 in the
    workers (inline, scrambled answers, and the real WorkerPool with fake workers) gives the bake of the same batches with
    pass 1 in the bake (the same full searches and alive runs), and the alive runs equal the stream's. The bake's
    candidates are counted, so a test shows the workers' batches were used. Mutation: with the shift disabled the test fails.
    pass 1 (the same CPU as before, in fewer places, so the read waits for it). The batch size (item 2 below) is set in §11.7.
- **Replies (parse worker → coordinator), `ParseReply`:**
  - `{ kind: "parsed", batch, frames, timesteps }`: one `BatchFrame` per frame, in `starts` order, and
    `timesteps` one per frame. Each frame is `{ lattice, pbc, scaled, ids, identity }`: `scaled` the wrap-false fractional positions (Float64Array,
    COORDS per atom, file order, as fastatoms gives them), `ids` (Int32Array or null), `identity` (the type column as
    Float64Array, else the labels as strings: `readFrameBatch`'s `BatchFrame`), `timesteps[k]` is the frame's
    TIMESTEP value (number or null; a NaN, from a dump block with no number, fails the timestep check). The typed arrays' buffers are transferred, never copied.
  - `{ kind: "refused", batch, frame, message }`: the batch could not be parsed as a batch (fastatoms threw, or the frame
    count is not `starts.length`). `frame` is `firstFrame`.
  - A worker that fails to load or stops (its `error` event) gets no reply: the requests it held are sent again to the
    other workers, or parsed inline when none is left. A stopped worker is not an error of the read.
- **Ordering and checks (coordinator, in batch order).** Replies may come back in any order; the coordinator applies
  them in batch order and holds the rest. At most two batches per lane are in flight (2N; one when the parse is
  inline): the coordinator applies the oldest before it cuts another, and while the index is still scanning it applies
  any settled batch at the head of the queue, so frames reach the page before the scan ends. Applying a batch is the same as the stream's
  batch path: R16 against frame 1 (periodic axes, atom count, ids, identity), the ascending-id permutation, R17 unwrap
  from the previous frame, and the timestep check (finite). A batch that fails any of these, or a `refused` reply, is
  read the exact way from its bytes (`TrajectoryStream.readText`, the same as today's stream), which names the frame
  whose check failed. So a pool read and today's read give the same frames, or the same error.
- **To the page, unchanged.** Frames leave through the same `frames` messages (`BatchPoster`, `motion/chunks.ts`): the
  bake gets each batch's frames before the page does; frame 1's Structure rides on the first batch; `consumed` is the
  batch's end byte; `progress` is that byte over the file size. Then `done` (the note of a cut-short tail), then the
  bake's `finish`. Errors are `error` messages, as today; the page discards the read.
- **Not pooled.** Gzip (it cannot be sliced, so it keeps the single-worker stream), a format with no framer, a dump with an
  element column (its frames must be read one at a time: the coordinator reads them exact, no workers), and blank text
  (no frame index; the stream reports it). These stay on today's `streamTrajectory` path, unchanged.

### 11.10 Window contract
Why: §11.5 says what a window is. This section fixes the parts the frame store (Float32 frames), the pool and the
player share, before any of them is written. It refers to §11.8 (the frame index, branch frame-index) and §11.9 (the
pool's batch messages, branch reader-pool); both merge before this step, and the references stay as they are. The image
events are a pure module (deleted; the reader's unwrap in `structure/batch-frames.ts` does the same job).

- **Runs and generations.** Every window request and every reply carries `run`, a number the coordinator bumps when a
  run opens and at each rebake (a rebake changes what the page's bake holds for the window). The page keeps the run
  it is showing and drops a reply whose `run` or `center` differs from its current request. On reopen the coordinator
  abandons the unanswered requests (they get no reply) and discards the old run's index and image events.
- **When a run is windowed, decided once.** The decision is made when the exact frame count is known: for a plain file,
  when its index is complete (§11.8). Until then frames stream to the page as they do today, and the page keeps them.
  At the decision, frames x atoms x 12 B at most 256 MB keeps every frame in the page (the 234 MB private run, 84 MB, keeps all); over
  it, the page holds only the window (the 1.1 GB dump, 393 MB, windows). A plain file whose index is null (§11.8: a
  scan that throws, or no multi-frame format) and a gzip file cannot be re-parsed frame by frame, so the coordinator keeps
  every frame as Float32 whatever the size (11.5); the page still holds only the window when the run is windowed.
- **Requests beyond the frames read.** Before the file is read to its end, a request's frames past the frames read so
  far are clamped to them. The reply covers what exists, and the rest of the request is served again (in the same run)
  as more frames arrive. The coordinator does not hold a request that can be answered now.
- **The window.** Frames `[c - 64, c + 64]`, clamped to `[0, N)`, where `c` is the play head's frame. That is 129 frames:
  8 192 atoms in Float32 is 98 KB a frame, so about 12.6 MB in the page (11.5's "about 25 MB" was Float64). Its frames
  are one contiguous byte range of the file (from the first frame's offset to the end of the last frame's bytes), so a
  window is parsed as one batch.
- **The page's request on seek.** The page posts `{kind: "window-request", run, center: c}` to the coordinator (the motion
  worker). Window requests share the coordinator's single queue with the bake's work. Among window requests a newer
  one skips an older one that has not started, and it discards the result of one in flight, so the page's latest seek
  is always the next thing served after the bake batch in progress.
- **The reply.** `{kind: "window-reply", run, center, first, last, positions, lattices, timesteps}`, with `last` exclusive.
  `positions` is a Float32Array of `(last - first) x atoms x 3` unwrapped fractional coordinates, frame-major, in frame
  1's atom order (the same order the page's positions use now). `lattices` is a Float64Array of `(last - first) x 9`
  (each frame's rows, R18). `timesteps` is a Float64Array of `last - first` values, NaN where a frame has none (an
  extended XYZ or XDATCAR frame, R18, R23), so it transfers as the other buffers do. The buffers are transferred, not
  copied. Float32 precision is relative: an unwrapped coordinate n cells out has an error of about 6e-8 n cells (Float32's
  relative step, 6e-8), so at 10 cells it is 6e-7 of a cell, still far under the 1e-4 Å target.
- **What the coordinator keeps.** Whole, for the run: the frame index (the byte offset of each frame, in file order,
  11.8, and its prefix, below), the image events (below), frame 1's Structure, and each frame's lattice and timestep
  (nine numbers and one number a frame, small). The bake's per-frame bond data is compact and is kept whole, as the
  bake already holds it. For a windowed plain file the coordinator keeps no Float32 frames. For a gzip run, or a plain
  file with no index, it keeps every frame (11.5).
- **The index hands back its prefix.** A shared-header format (XDATCAR) reads its frames with the file's header in front
  of them when they have none (R19; `withHeader` in structure/trajectory.ts). The index therefore returns its prefix
  with the offsets: `headerOf` of the first frame's lines, or null for a format with no shared header. `indexFrames`
  computes it today and drops it; the index's own step adds it to the result.
- **How a far frame is rebuilt.** The re-parse input is the prefix, then the frame's bytes `[offset_i, offset_{i+1})`.
  The last frame ends at the end of the last whole frame (R15), which the index's count gives. A fixed-cell XDATCAR
  frame's cell is the header's, so it takes its lattice from the kept per-frame lattices, not from the parse. The parse
  gives the raw fractional coordinates (`getScaledPositions({ wrap: false })`, as the batch gives them) and the ids. The
  ids are checked against frame 1 (R16) and permuted to frame 1's order. Its unwrapped coordinates are the raw ones plus
  its image shifts, `imagesAt(events, frame, base)`: `base` is the nearest kept frame's images when one is kept, else
  nothing, and the replay starts at frame 1. The shifts are integers, so the rebuilt frame equals the sequential unwrap
  (R17) up to rounding. It needs no neighboring frame's coordinates. (Built: a far frame is unwrapped by
  `unwrapStep` in structure/batch-frames.ts, the R17 minimum image, from the frame before it; the event design below
  was dropped.)
- **Image events (dropped).** The sparse event arrays (frame, index, shift, replayed from a base) and their module
  (`motion/image-events.ts`) were not built: the reader's unwrap (`unwrapStep`, structure/batch-frames.ts) gives the
  same shifts, and nothing needed a second copy. A window still needs no events of frames before its base, because
  the unwrap of a far frame is rebuilt from the frame before it.
- **What the player shows while a window loads.** The loaded range `[first, last)` is drawn on the slider as a band,
  so the reader sees what is ready. A seek inside the loaded band moves at once. A seek outside it keeps the last
  shown frame on screen until the reply for the current run and center comes (no blank frame), and the readout shows
  the frame the play head is on. The message line holds one standing message, "Loading frames a-b", cleared by the
  reply. Play does not start before the window under the head is loaded.
- **Fit with the pool (§11.9).** The window is written as "parse frames [a, b) from the index" and nothing else: a
  pool batch and the coordinator's single parse serve it the same way, so the window does not depend on how the pool
  is built. The coordinator owns the order: frames come back, are checked and unwrapped in frame order, and only then
  reach the window.
