# PLAN: atoms that move (trajectories)

Goal: open a trajectory (extxyz with many frames, a LAMMPS dump with many frames, a VASP XDATCAR later) and play it in
the viewer: atoms move smoothly, bonds and polyhedra form and break without flicker, and a player bar scrubs and plays.
The viewer comes first and alone; Blender is a later, offline phase (§7).

Source: `docs/goal_motion.md` (the owner's notes). Each question there is answered below; the owner's decisions are in
§9.

## 1. What already exists

- fastatoms reads frames: `io.read(text, { index: ":" })` returns `Atoms[]` (extxyz, lammps-dump). Today
  `structure/fastatoms.ts` asks for one frame, and `lammps-dump.ts` (twin of `readers/lammps_dump.py`) keeps only the
  last complete one (R4).
- vesin is already in reach: fastatoms `neighborList("ijSd")` is vesin. No new dependency is needed for per-frame
  neighbors (answers "do we need access to vesin?": no, only possibly a batched call, §5).
- The viewer compiles in the browser (wasm + TS twin of `compile/`), so the builder side is already wasm where it
  matters. Atoms, bonds and displacements are `InstancedMesh`es (`render/instancing.ts`), which take new matrices
  cheaply each frame.
- shadcn has no player component, but it has what one is made of: `slider.tsx` (Radix), `button.tsx`, `tooltip.tsx`,
  `kbd.tsx`. The player bar is those, no new library.

## 2. The model: compile once, move many times

Running the whole `compileStructure` per frame is the wrong shape: it would re-pick the shown atoms, renumber points and
rebuild every mesh, so atoms would pop in and out and nothing could be interpolated. Instead split the work:

1. **Topology, once**, on frame 0: which atoms and images are shown, their materials, labels, point ids. This is
   today's compile, unchanged. The file opens paused on frame 0, like a video player; dragging the slider moves the
   play head and never re-runs this step.
2. **Positions, per frame**: for every shown point (`index`, `shift`) its position in frame *k* is the atom's
   *unwrapped* position plus `shift · cell_k`. Points keep their ids across frames, so the scene's references stay valid.
3. **Connectivity, per frame, with memory**: bonds and polyhedra are re-detected per frame and turned into events
   (§4), not rebuilt from scratch.

Unwrapping is required: a trajectory written wrapped makes an atom jump across the cell when it crosses a face. Unwrap
by the minimum-image step from the previous frame (`Δ − round(Δ_frac)`), once at read time. Variable cells (NPT) work
because `shift · cell_k` uses each frame's cell.

**The edge of the shown region: follow the same atoms** (owner's choice, §9). Whatever frame 0 shows stays shown and
moves; nothing is re-selected per frame. The edge can get ragged over a long run, which is fine: the compile already
shows atoms past the box. In `pipeline.ts` the box is only the start. Atoms outside it are added as bond ends
(`complete: "ends"`, `findBonds`), polyhedron ligands (`addPolyhedra`), one more hop for ligand bonds
(`complete: "polyhedra"`, `completeLigand`), clusters (`addClusters`) and displacement corners. Polyhedra are always
drawn whole. Each such atom is a point (`index`, `shift`), so it moves by the same rule as the atoms in the box.

What the motion code adds to this: the atoms that come in through connectivity, not through the box, depend on which
bonds and polyhedra exist, and in a trajectory that changes from frame to frame (§4). So there are two kinds of points:

- **Box points** (the box, the limits, the selection): picked on frame 0 and shown on every frame.
- **Completion points** (bond ends, ligands, the extra hop, cluster members): shown while a bond or polyhedron that
  needs them is alive, and grown or faded with it (§4). The point table covers every point needed on any frame, so a
  ligand image that only joins on frame 400 still has its id from the start and is hidden until then.

Points reached through bonds formed on a later frame: the neighbor list of frame *k* gives the image shift in
*wrapped* coordinates. It is turned into the unwrapped frame with each atom's accumulated wrap count
(`S + n_i(k) − n_j(k)`), so a ligand found on frame *k* is the same image that stays next to its center after that.

## 3. Reading: is a seekable format needed?

Not to start. Recommended order:

- **Step one: an in-memory frame index.** One pass over the text records each frame's byte offset (extxyz: the count
  line; dump: `ITEM: TIMESTEP`). Frames are parsed on demand, a window around the play head is kept, older ones are
  dropped. A `File` in the browser is seekable already (`Blob.slice`), so a 1 GB dump does not have to be in memory.
- **Positions as one `Float32Array` per frame** (3 × N floats). Memory estimate: 10 k atoms × 1 000 frames × 12 B ≈
  120 MB if all are kept, so the window matters for big runs but not for typical ones (1 k atoms × 1 000 frames ≈
  12 MB, keep all).
- **Later, only if measuring says so: a baked binary** (`.gemmy-traj`: header + per-frame Float32 positions + cell +
  bond/polyhedron events), seekable by fixed stride. It is also what Blender would read. Do not design it before §5's
  numbers exist.

The last-complete-frame rule (R4) stays for single-frame reads; the trajectory reader uses every complete frame and
drops a short last one with a warning.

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
page shows frame 0 as it does today.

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

### 5.4 Measure first (step 1)

Measure with a script, not a guess, on synthetic runs (`examples/make_structures.py`-style generators, never research
data) of ~200, ~5 k and ~50 k atoms × 500 frames. Time per frame for: index + parse, unwrap, full neighbor list,
skin-reuse distance pass, hysteresis pass, hull rebuilds per frame with and without the topology cache, and the
main-thread update. The numbers go into this section. They decide whether the worker pool, the subset search and the
binary format (§3) are built.

**First numbers** (`scripts/bench_motion.sh`, on the owner's Mac, 2026-11-27). The input is synthetic stishovite
supercells (SiO₂, Si in O octahedra), random-walked and written wrapped. Each value is the median ms per frame:

| atoms | frames | read (all frames, extxyz) | neighbors at 2.2 Å | Si–O hulls (gather + hull) | main-thread update |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 198 | 500 | 0.05 | 0.17 | 0.21 | 0.00 |
| 4 998 | 200 | 1.24 | 3.97 | 6.76 | 0.08 |
| 49 998 | 20 | 12.7 | 41.9 | 86.9 | 0.73 |

What this decides:
- **Playback is cheap.** The update (lerp plus one matrix per atom, without GPU upload or draw) is under 1 ms at 50 k
  atoms, well inside §5.1's 4 ms.
- **The bake is the cost, and hulls are its biggest part:** twice the neighbor search. The topology cache (§5.3) is
  the first optimization to build, then the Verlet skin (§5.2).
- **Without either, a full bake is 11 ms per frame at 5 k atoms and 130 ms per frame at 50 k.** Baking 1 000 frames at
  50 k atoms would take about two minutes. That needs the worker and those two savings, but not yet the worker pool,
  until the cache and skin are measured.
- Not measured yet, because the code does not exist: unwrap, the skin pass, hysteresis and the cached hulls. Their
  steps add them to the benchmark.

**A real run** (an owner's NPT LAMMPS dump of hydrous silica: 1 836 atoms, Si/O/H; 4 001 frames, 247 MB, a triclinic
cell that changes every frame, scaled wrapped coordinates, rows out of id order). It was read with `readTrajectory` on
the owner's desktop. The data stays there and is never committed.
- `readTrajectory`: 12.5 s for all 4 001 frames (3.1 ms per frame), with R16 holding on every frame. The
  process held 1.1 GB (RSS) at the end: the text as a JS string plus Float64 frames. So the worker's
  streaming (§5.1) and frame windowing (§3) are needed for files this size; a 247 MB string in a page tab is too much.
- Unwrap works. The largest step any atom takes between frames is 0.31 Å, and no step is near a cell jump (a ≈ 25 Å).
- The bake on 50 real frames: neighbors at 2.0 Å took 2.0 ms per frame, and Si–O gather plus hulls 3.7 ms per frame
  (540 octahedra).
- **The bake passes on 1 000 real frames** (cutoff 2.2 Å; one full neighbor search is 3.0 ms per frame):

  | skin | ms per frame | full searches |
  | ---: | ---: | ---: |
  | 0.3 Å | 7.8 | 1 000 (every frame: slower than no skin) |
  | 0.5 Å | 6.2 | 504 |
  | 1.0 Å | 3.1 | 153 |
  | 1.5 Å | 0.76 | 1 |
  | 2.0 Å | 1.15 | 1 |

  So `DEFAULT_SKIN` is 1.5 Å. The fast H atoms set the bound, since the search covers every species. Searching only
  the species that have rules (§5.2) would let a smaller skin work, and is the next saving.
  The Si–O bond pass (r_on 2.0 Å) takes 0.95 ms per frame. It finds 3 240 bonds (540 × 6), and with the default
  h = 0.05 and m = 3 each has a single interval: no bond flickers. Without hysteresis or debounce there are 31 extra
  intervals.
- **Flicker is real.** Of 27 000 Si environments, 7 had 5 O within the cutoff instead of 6, so without hysteresis
  (§4) about one polyhedron would change shape every few frames.

## 6. Smoothness and time

- **Time is continuous**: the play head is `t ∈ [0, N − 1]` in frames. Frame `k = floor(t)`, `α = t − k`, and every
  position is interpolated between frames k and k + 1. The unwrapped *fractional* coordinates and the lattice rows are
  lerped separately, then multiplied (`(lerp f) · (lerp cell)`), rather than lerping Cartesian positions. In a box that
  changes shape, an atom then stays at the same place in the cell between frames. `compile/motion.ts` does this, and a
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
| `web/src/structure/trajectory.ts` | frame index (offsets), on-demand frame read, unwrap; `Trajectory` type |
| `web/src/compile/motion.ts` | per-frame point positions from (index, shift) + unwrapped frame |
| `web/src/compile/connectivity.ts` | hysteresis, debounce, bond and polyhedron alive intervals (the bake) |
| `web/src/motion/entry.ts` | the motion worker's bundle entry (`motion.js`): read, unwrap, bake, send chunks (§5.1) |
| `web/src/compile/candidates.ts` | pass 1: Verlet-skin candidate pairs per frame (§5.2); pure, with `compile/pairs.ts` |
| `web/src/compile/hull-cache.ts` | the polyhedron topology cache (§5.3) |
| `web/src/motion/bake-cache.ts` | the IndexedDB bake cache and its key (§5.3) |
| `web/src/scene/motion-client.ts` | the main-thread side: start the worker, receive chunks, the buffered range |
| `web/src/render/motion-frame.ts`, `animate.ts` | given `t`: the pure frame writes (motion-frame), and applying them to the three.js meshes (animate) |
| `web/src/react/player-bar.tsx` | play/pause, slider, frame/percent readout, speed; placement per `docs/ui.md` |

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

## 8. Steps (each green on `scripts/check.sh`, one concern per commit)

1. **Measure** (§5.4): a benchmark script and a synthetic trajectory fixture generator; numbers written into this plan.
Viewer phase:

2. **Read frames in the worker** (extxyz and LAMMPS dump): `trajectory.ts`, frame index, unwrap, the `motion.js` bundle
   and `motion-client.ts` with chunked transfer, from the start (adding the worker later would mean redoing the
   plumbing); reader-contract rules for multi-frame files added to `docs/plans/reader-contract.md` first.
3. **Positions per frame**: `motion.ts`, node tests on a synthetic 3-frame fixture (one atom crossing a face).
4. **Player bar + playback of atoms only** (no bonds/polyhedra moving yet: they stay at frame 0 or are hidden);
   opens paused on frame 0; `docs/ui.md` gets the player bar's rules in the same step.
5. **Bonds and polyhedra follow positions** with fixed topology (stretch, no events).
6. **Connectivity events**: hysteresis + debounce + intervals, completion points alive with what pulls them in (§2),
   node tests (a bond oscillating near its cutoff must not flicker; a ligand that joins on a later frame keeps its
   polyhedron whole).
7. **Style panel controls** for `h` and `m`, re-running only pass 2 (§5.2); the polyhedron topology cache (§5.3).
8. **Ramps**: forming/breaking animation, polyhedron cross-fade.
9. **Optional**: XDATCAR; Catmull-Rom; a clean-edge toggle (re-pick the box per frame with fades) if A turns out
   not to be enough; and, if step 1's numbers call for them, the binary format, the worker pool and the IndexedDB bake
   cache.

Blender phase (later, §7): Python twins with parity tests, the scene contract change, per-frame offline render.

Steps 2–3 (reader) and 4 (player bar UI, against a stub trajectory) touch disjoint files and can run in parallel once
the `Trajectory` type is written down.

## 9. Decisions

Decided by the owner on 2026-11-27:

1. Formats: extxyz and LAMMPS dump first, XDATCAR next.
2. Shown atoms are picked on frame 0. The file opens paused on frame 0 and the user drags or plays from there, like a
   video player.
3. Hysteresis and debounce are on by default and can be tuned in the style panel (§4).
4. Viewer first. Blender comes later and offline: it renders frame by frame and is not realtime (§7).
5. The edge of the shown region follows the same atoms (A): nothing is re-picked per frame, and a ragged edge is fine,
   since atoms already show past the box to keep polyhedra whole (§2). Atoms pulled in by connectivity follow the
   bonds and polyhedra that need them.

## 10. Decisions made while building, and what was found (2026-11-27)

The lead's decisions, made during the first two rounds, with their reasons. Each names where it lives.

**The owner approved these on 2026-11-27** ("your plan sounds good, go ahead"):
- the player bar rules (§10.7);
- the defaults: h = 0.05, debounce 3 frames, skin 1.5 Å;
- a cut frame in the middle is an error, and a truncated `.gz` is an error;
- quad-faced polyhedra may re-triangulate under the strict tolerance for now;
- `motion-plan` merges to `main` only once integration works end to end, after a readability review.

How the style panel shows h and m (they overlap) is the lead's choice, and comes with the panel step: one "Motion"
section, hysteresis as a percentage and debounce as "ignore blips shorter than N frames".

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
  from the compiler's meta: the two files are hashed independently.
- **Publishing:** the publish agent's gh-pages file list (`.claude/agents/pusher.md`, step 10) was out of date. It
  allowed neither `compile.<hash>.js` nor `motion.<hash>.js`, and it still expected `view/` and per-example
  `index.html`. The owner approved updating it (2026-11-27) to what `gemmy.site` writes: the four hashed scripts and
  styles at the root, and per example its committed structure file, `config.toml` and `thumbnail.png`. The current
  gh-pages passes it.
- **Boundaries:** `structure/` and `compile/` use no DOM and no worker globals, so the same code runs in node, the
  page, compile.js and the worker. The worker imports nothing from `scene/`; the gzip test moved to
  `structure/gzip.ts`.

### 10.3 Positions (compile/motion.ts)
- **Interpolation lerps fractional coordinates and the cell separately, then multiplies** (§6). A test pins it.
- A time of ±Infinity clamps to the ends, so an animation loop never throws. NaN is an error. Atom indices are checked
  before anything is written.

### 10.4 Candidate pairs, the Verlet skin (compile/candidates.ts, compile/pairs.ts)
- **The unwrapped shift is S_u = S_w + n_i − n_j,** where n is an atom's wrap count. The agent derived it and a
  mutation test pins it; the first brief had the sign reversed.
- **The reuse bound is the largest atom move plus the second largest, plus a cell-change term**
  (cutoff · ‖L_k⁻¹‖ · ‖L_b − L_k‖). The reviewer re-derived it. Results equal a full search on every frame.
- **`candidatePairs` takes the Trajectory,** reading pbc from `structure.pbc`, so the periodic axes have one source.
- **Pairs are canonicalized and deduplicated,** so a search that returns only half the list still works. The tie-break
  rule lives once, in `pairs.ts` (`isCanonical`).
- **`DEFAULT_SKIN` is 1.5 Å,** from the real-dump sweep (§5.4). A skin smaller than the motion is slower than no skin
  at all (0.3 Å: 7.8 against 3.0 ms per frame).

### 10.5 Bond intervals (compile/connectivity.ts)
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

### 10.7 The player bar (docs/ui.md "Player bar")
- The lead wrote the UI rules so the work could start: a bottom-center island, play/pause, a stock slider with a
  loaded range, `k / N`, a speed menu, Space and the arrow keys, looping, and opening paused on frame 1. The
  owner approved them (§10, top).
- Browser tests and screenshots for UI work run on the owner's desktop (more memory for Chrome), not on the Mac.
- **Settled after the first build** (the lead's calls, written into docs/ui.md):
  - the arrows keep turning the view, and `,` and `.` step a frame, as in video players. Taking the arrows would
    have lost the turn on every trajectory;
  - the bar grows to fill the room between the lens row and the corner island, up to 560 px. The first build's slider
    was about 66 px, too short to scrub thousands of frames. Under 320 px of room (641–760 px windows, or the dock open
    on a small screen) the bar moves above the bottom row, as on a phone;
  - the phone's speed-menu fold is dropped, since the row fits at 393 px;
  - the one-popup rule holds both ways for the speed menu;
  - a phone sheet opens above the bar.
- **Finding:** the existing browser suite fails on the desktop on the base commit too (a timeout on "tap on the phone
  sheet"), so the cause is the desktop's Chromium environment, not the player. It must be fixed before the desktop can
  be trusted for the full suite.
- **From the player review** (the lead's calls):
  - the loop wraps with period N, so the last frame owns [N−1, N) and is shown before frame 1. The first build never
    showed it;
  - a held Space does not repeat;
  - the readout is not a live region, so it is not announced 30 times a second;
  - on a focused slider the arrows step one frame (PageUp/PageDown step 10);
  - scrubbing pauses and resumes, as in video players;
  - a render is requested only when t changed.
- **Finding, for the desktop browser suite:** the phone tests use mobile emulation (touch), but the driver sends mouse
  events (`Input.dispatchMouseEvent`). Under touch emulation those do not reliably make the pointer/click sequence a
  tap does, and Radix opens on pointerdown. The fix is a mode-aware tap in the driver (touch events, or
  `Input.synthesizeTapGesture`, on the phone). This is the likely cause of the "tap on the phone sheet" failures.
- Test hook: `window.__gemmyPlayback` exists only when `window.__gemmyTest === true` (set by the browser test before
  load).

### 10.7a The integration round (ship, points, animate)
- **Shipping motion.js** (merged): one `ScriptKind` per script (`COMPILER_SCRIPT`, `MOTION_SCRIPT`) feeds a shared
  `scriptUrl` with the compiler's address rules, and the compiler's messages are unchanged. Only pages with a compiler
  get the `gemmy-motion` meta: the loader page, the serve page and the hosted site. The single-file `gemmy view` page
  has neither. A page with a compiler but no motion meta says "This page has no motion worker" and starts nothing.
- **Scene points to trajectory atoms** (merged, `compile/motion-points.ts`): there is no pipeline change, because the
  scene already carries what is needed. `Point.ref` starts with the supercell atom index, and the trajectory atom is
  `index % atomCount`: fastatoms' supercell is image-major and atom-minor, the same rule `buildSites` and
  `supercellLabels` use. `Point.fractional` is in the supercell's cell, so the mapping multiplies by the repeats. Snap,
  wrap and image shifts are already in it. The shared rule for "a point is an atom" is `isAtomPoint` (`ref !== null`),
  next to `PointTable`. The scene must have been compiled with the same config (supercell), and a mismatch is not
  detected in general. Pinned by an exact test: at frame 0, every mapped point equals its scene position within 1e-9 Å,
  in the plain, supercell, snapped, outside-ligand, bond-end, non-periodic and triclinic cases. When an atom moves,
  every copy and image of it moves by the same vector.
- **Animating the meshes** (in review fixes): one walk over the scene gives each drawn instance a Placement (its group,
  its owner and a Form). The static path and `MotionFrame` write through the same `writeForm`. A reviewer bundled the
  old code and confirmed the static output bit-identical on every fixture and on mutated scenes. A permanent hash test
  now pins it. `update()` takes 0.78 ms at 10 k atoms. Dash and dot counts, hard edges and zero-length pieces are
  fixed at rest (fixed topology). Decisions from the review:
  - instanced meshes are not frustum-culled, so their bounding sphere is reset for picking rather than recomputed
    each frame;
  - the drawn meshes belong to `LoadedScene`, not a module variable, for tabs;
  - the dash and dot arithmetic lives once, in `geom/dashes.ts`;
  - `instancing.ts` (580 lines) is split into placements, forms and polyhedra.

### 10.7b Wiring (in progress)
- **Detecting a trajectory without reading the file on the main thread:** only the head of the file is read (a few
  MB). An extxyz or dump whose head has at least two frame starts takes the trajectory path. Anything else takes the
  single-frame path, unchanged.
- **First paint from the head:** types are resolved, and frame 0 is compiled, from the head's first frame through the
  existing path (same type card, config, budgets and warnings). The worker streams the whole file meanwhile.
- **Behavior change:** a multi-frame dump used to open on its *last* complete frame (R4, single-frame read). In the
  trajectory path it opens paused on frame 1, as the owner chose (§9, decision 2), and the last frame is one press of
  End away.
- A recompile from the style panel rebuilds the MotionMap and MotionFrame, keeping the frames and the play head. A
  worker error keeps the static frame-0 scene and puts the error on the message line.
- Bonds and polyhedra follow their points with fixed topology in this step. The bake (forming and breaking) comes next.
- **From the wiring review** (the lead's calls):
  - the trajectory starts when its tab is *shown* (`loader.showLoaded`), not inside the load. Starting it in the load
    let two quick drops, or a background load, drive the shown tab's player;
  - a revisited tab restarts its trajectory from frame 1. Frames are not kept per tab, to save memory;
  - the head is gated by content (a count line or `ITEM:` on the first non-blank line). A small non-gzip
    non-trajectory file reuses the head as its text, so it is not read twice;
  - a first frame larger than the head grows the head, doubling up to a cap. Past the cap, the message line says the
    file was read as one frame;
  - while streaming, the slider spans an estimated whole run (frames so far divided by the share of bytes read), and
    playback holds at the loaded end;
  - motionMap stays out of the compiler API. Measured: hull and pipeline were already in viewer.js through
    default-kind, so it would save only 0.7 KB.
- **The final integration runs on both machines** (the owner, 2026-11-27). Before motion-plan goes to main:
  - on the Mac, `scripts/check.sh --browser` and the trajectory browser test, with a synthetic trajectory and with
    the real dump. The dump is copied to the session scratchpad, never into the repo;
  - on the desktop, the same tests plus the real dump.
- **Finding:** viewer.js grew 10.8 KB with the wiring (animate, frames, the session, motion math). quickhull3d was
  already there before.

### 10.7c Codex review of motion-plan (2026-11-27)
Run with `codex exec --sandbox read-only` against `main...HEAD`, told not to ask for defensive code. It reproduced
each finding in node. Triage:
1. "A dropped trajectory opens a static scene": not a bug. The wiring was on its own branch, not yet merged.
2. **Atom identity across frames (R16).** The check compares count, element and style key, not ids:
   - an extxyz with an `id` column whose rows swap order swaps two atoms' motion, because `readStructure` keeps row
     order for extxyz;
   - a dump whose ids go from [1, 2] to [2, 3] passes.

   Fix: carry the id column through the frame read, order by id, and reject a changed id set, naming the frame.
3. **A cut extxyz frame swallows the next frame (R15).** When a frame declares more atoms than it has rows, the
   splitter reads the next frame's count and comment lines as rows. Fix: a bare count line where a row is expected
   ends the frame as cut (an error in the middle, by R15).
4. **The hull cache reuses a planar polygon after the cloud becomes solid.** One triangle for a tetrahedron. Fix:
   remember whether the cached faces came from a solid hull, and rebuild on a change of shape.
5. **A click on the slider thumb while playing leaves playback paused.** Radix fires its commit only when the value
   changes. Fix: resume on pointer release or cancel when the scrub started during play.
6. **A bond breaks one frame early at exactly the largest break distance.** Candidates use `< cutoff`. Fix: keep
   `<=` at the cutoff, in the full search filter and in the reuse path.

Items 2–6 are fixed after the wiring merges (the wiring touches the same files).

### 10.7d Codex review of the wiring merge (2026-11-27)
Eight real findings. The gzip and buffered-seek ones were reproduced in node; the rest come from reading the source:
1. **A gzip trajectory can open as one frame.** The head probe is capped at the compressed size and takes compressed
   EOF for decoded EOF. Fix: grow the probe against a decoded budget, and tell the two EOFs apart.
2. **The selection, details card and Center stay at frame 1** while the atoms move.
3. **A ring's faces stay pinned to its frame-1 centroid.** The centroid is a computed point, so it does not move.
   Fix: recompute it from the animated members.
4. **SVG export draws frame 1,** while PNG draws the shown frame.
5. **A seek past the loaded end is lost.** It stops at the loaded end and stays there. Fix: keep the requested
   target, and move the head to it as frames arrive.
6. **Returning to a tab that is still loading can build the stage and start its worker twice.** Fix: a generation
   per show request.
7. **Each new batch rewrites every mesh buffer while paused,** even when nothing visible changes. Fix: compare the
   sample actually drawn.
8. **LAMMPS timesteps appear only at the end of the read** (the lead's §10.7b choice to set them once). Fix: append
   per batch without copying.

Fixed in two batches on separate files: 1, 3 and 5–8 in the wiring files, 2 and 4 in the views that read point
positions. The contract between them: `shownHead` (a signal of the head the meshes show) and `displayedPositions()`
(the drawn positions, in scene.points order) in `ui/trajectory-motion.ts` (the session's head signal is `ui/trajectory-session.ts`).

### 10.7e Fixes merged (2026-11-27)
All 13 Codex findings (§10.7c items 2–6, §10.7d items 1–8) are fixed, each with a test that failed first. Notes:
- **The page reader broke the contract for extxyz ids.** It kept row order instead of ascending id order (intro of
  reader-contract.md). Now fixed, with fixture `R11-extxyz-id-order`. Both Python backends (ASE and the fastatoms
  binding) still keep row order on that case. They are listed as strict expected failures, a known gap to fix on the
  Python side.
- R16 refuses a changed id set (its own contract commit).
- A ring centroid's members come from its polyhedron primitive (`center_point_id` and the ligands). The MotionMap
  records them, and the centroid is the mean of its members at every time.
- A seek target is kept apart from the shown head, and opening another file clears it. The desktop browser run caught
  that regression.
- A show request has a generation (`beginShow`), so only the latest one presents a tab.
- An idle batch redraws nothing: the drawn sample (frame and share) is compared, not the frame count.
- The selection, the details card, Center and the SVG export follow the shown frame through `scene/drawn.ts`.

### 10.7f Final integration, first pass (2026-11-27)
- **The Mac's full browser suite found 9 regressions** that the desktop could not show, because its own suite breaks
  on touch taps. `main` passes all 79 tests in tests/test_browser.py; motion-plan failed 9, all on draw counts:
  - a structure opens with about twice the draws;
  - a single-file page that cannot compile draws when nothing is dropped on it;
  - a tab switch while loading draws.

  Cause: `stopTrajectory()` ran at every tab show and always asked for a render, even with no trajectory. Fixed (it
  returns at once with no session), with the goldens unchanged. The Mac suite is back to 79 of 79. **Lesson:** the per-feature desktop tests did not cover the existing suite. The final run
  on the Mac caught it, which is why the owner asked for it.
- **Real LAMMPS dumps are often named `*.atom`** (the owner's are, from `dump … atom … <run>.atom`). The page sorts a
  dropped file by its name first, and `.atom` is not a dump name (reader contract, Formats: `.dump`, `.lammpstrj`,
  `dump.*`), so the drop was refused as "not a .json scene file". This predates motion. **The owner chose a manual
  format choice over adding names** (2026-11-27). A file no rule takes by name gets a card asking its format,
  preselected from its first lines (`ITEM:` means LAMMPS dump, a count line means extxyz). The rule is in docs/ui.md
  ("A file whose name does not say its format"), built on branch `motion-format` and merged. Notes:
  - Cancel behaves as the types card's does: the same outline button, and the tab stays;
  - an unknown file dropped next to a POSCAR becomes its own tab, which asks;
  - a head-read failure before the choice still shows as a plain "Could not load".

  The Mac's full browser suite passes at 1a4150e: 116 passed, with the goldens unchanged. The types-only-sidecar gap stays
  open: the types card already sets types by hand, so a sidecar is not needed for that.
- **The real dump, end to end** (renamed `traj.dump` to get past the name gap, with a `[types]` sidecar):

  | | Mac, Chrome, GPU | desktop, Chromium, SwiftShader |
  | --- | ---: | ---: |
  | first frame on screen after the drop | 283 ms | 331 ms |
  | all 4 001 frames read | 8.2 s | 13.7 s |
  | playback | 60 fps; at 4× the head moved 362 frames in 3 s, as expected | 2 fps (software GL) |
  | page errors | none | none |

  The estimated frame count started at 3 887 (Mac) and settled to 4 001.
- **Found in the screenshots:**
  - the readout `frame 4001 / 4001` overlapped the slider's end. Fixed: the readout is as wide as the longest label
    the run can show, in `ch` of tabular figures, and does not shrink;
  - a sidecar holding only `[types]` is taken as a full dropped config, so no bonds, shapes or colors are derived
    and Periodic falls back to off. This predates motion, but a type map next to a dump is the common case. Proposed
    for the owner: a config with only `types` keeps the derived defaults.
- One-off real-dump driver: the session scratchpad (`realrun/`), never committed.
- **Final Mac run at 639e2cf:** `scripts/check.sh --browser` exits 0. The unit tests: 1702 passed, 76 skipped,
  1 xfailed. The browser suite: 113 passed, 1 skipped (the screenshot test, which needs GEMMY_TRAJECTORY_SHOTS).
  Desktop: the motion browser tests pass. The desktop's full suite still fails on touch taps, which predates motion
  (§10.7). Still open before main: the owner's go on the `.atom` and types-only-sidecar gaps, and the readability
  review.

### 10.7g Readability pass (2026-11-27)
A Sonnet readability review of the whole branch, then four agents on separate file groups (compile, render, structure,
ui), after the lead wrote the shared helpers (`geom/axes.ts`, `geom/numbers.ts`, `compile/point-index.ts`, the
exported `lastFrame`). The results:
- one copy each of the axis constants, the point-index lookup, clamp, the gzip reader and the count-line/`ITEM:` rule;
- files split by concept: `render/motion-frame.ts` (pure) and `animate.ts` (three.js), `hard-edges.ts`,
  `outward-faces.ts`, `structure/frame-head.ts`, `react/bar-placement.ts`, `ui/test-hooks.ts`, and the trajectory
  tests in three files;
- stale comments fixed. The bake modules (pairs, candidates, connectivity, hull-cache) say "not wired yet" (§8 steps
  6–7);
- guards against impossible states removed where no behavior depends on them. `seek` and `setSpeed` keep their NaN
  guards (user input), and `drawnPositionOf` keeps its end-of-points null (the driver walks to it);
- left as they are: polyhedron `ranges` stay tuples (the pinned hashes cover their shape); the scene reader's capped
  loop and the worker's compressed-byte count are not shared (sharing would change behavior); candidates' 3×3 math
  stays hand-written (compile/ has no three.js).
- **Final Mac run at db4b8ea:** `scripts/check.sh --browser` passes (1707 unit tests). The browser suite passed 116 of
  116 in three of four full runs. The first run failed one test with a bare "comparison failed", which did not come
  back in three reruns. That one browser test is flaky, and it is not yet identified; the streaming-hold check is a
  known timing-sensitive candidate.

### 10.7h The bake wired into the player (step 6, 2026-11-27)
The owner asked to wire the bake with the player. The lead's design, written before the agents start:
- **Where it runs:** in the motion worker, as the frames stream. Pass 1 (candidates) runs on each frame before its
  buffer is transferred, so the worker keeps only the candidate pairs, never the frames. After "done" the worker runs
  pass 2 (`bondIntervals`) twice and posts one "bake" message (`motion/protocol.ts`, types in `compile/baked.ts`):
  - **bonds**: pairs joined by a visible bond rule, with r_on = the rule's max_distance and r_min = its min_distance
    (audit M, 2026-11-30: the bake first read r_on only). A bond forms from r_min up to r_on, both included, as the static
    compile draws a pair, and breaks below r_min / (1 + h) or above r_on (1 + h). Several rules naming a pair bake as one
    window, from the smallest min to the largest max (a polyhedron rule with a narrower window keeps its own links, below);
  - **links**: center–ligand pairs of a visible polyhedron rule, the same window of its min_distance and max_distance. A
    polyhedron's ligand set on frame k is the center's links alive on k. Two rules with the same center and ligands but
    different windows share the pair's links, baked for the wider window; the narrower rule keeps the frames the pair's
    distance, read from the page's frames, is inside its own window (`motion-polyhedra.ts` `withinOwnWindow`). That
    narrowing has no hysteresis or debounce.
- **What the worker is told:** kinds, not rules. The page turns the scene's atom points into kinds (one per distinct
  label and element), with two kind × kind tables of form distances (`BakeRules`). An atom that no scene point follows
  has kind −1 and is never baked, so the bake only sees the shown atoms. The candidate cutoff is the largest form
  distance times (1 + h). A recompile that changes the rules restarts the read (8 s on the real dump). Keeping the
  frames twice to re-run pass 1 would cost 176 MB.
- **Edge rule A holds:** no point is added. The whole-run scene is the frame-0 scene plus the bonds and polyhedra that
  form later between points already shown. A bond or polyhedron that would need a point that is not shown is not drawn
  in that interval. That is the ragged edge the owner accepted.
- **The whole-run scene** (`compile/motion-topology.ts`, pure): frame-0 primitives keep their index. Every primitive
  gets its runs in an `AliveTable`, or null for always alive:
  - a bond's runs are its pair's. A frame-0 bond the bake did not see is always alive;
  - a polyhedron is one ligand set over one run. When the set changes, the old polyhedron ends and a new one starts
    (§4), with the hull built from positions on its first frame. The coordination window still applies;
  - (audit M, 2026-11-30: a bond is alive only while both its ends are, and pulls in an end only on the frames its other
    end is inside the box, so a molecule wholly outside the window is hidden with its bonds; `atomsAndBondsAlive`.)
  - a point inside the display box is always alive. A point outside it (a completion point) is alive on the union of
    the runs of the bonds and polyhedra that touch it. A point nothing baked touches stays always alive.
  - A scene pair maps to a trajectory pair as (atom_p, atom_q, n_q − n_p), with n_p the whole cells between the
    point's frame-0 fraction (in the trajectory cell) and its atom's.
- **The render hides what is not alive** on frame floor(t): a dead instance gets a zero matrix, and a dead polyhedron's
  vertices collapse to one point. Picking skips them for free.
- **The page:** the scene is shown fixed-topology until the bake arrives (8 s on the real dump). Then it switches once
  to the whole-run scene (`updateScene`, the camera kept), and the tab's own doc stays the frame-0 scene for export.
- **Not in this step:** the h and m controls (step 7, a config contract change), ramps and cross-fades (step 8), and
  `min_distance` in the bake (it reads r_on only; every default rule has min 0).

- **Built (2026-11-27).** Three Haiku agents worked in parallel on disjoint files, with the page wiring done by the
  lead:
  - the worker bake: `CandidateStream`, `motion/bake.ts` (`Baker`) and `bondRuns`;
  - the whole-run scene: `compile/motion-rules.ts` (`bakeRules`), and `motion-topology.ts` with `motion-bonds`,
    `motion-polyhedra`, `motion-images` and `motion-runs`;
  - the render: `MotionFrame(scene, alive)`, with `update(positions, frame)`.
- **Decisions made while building:**
  - `BakeRules` carries `pbc`, from `config.cell.periodic`, the axes the scene was compiled with;
  - the worker's search gives every atom the species placeholder "X". fastatoms' neighbor list reads positions, cell
    and pbc only;
  - kind −1 pairs are dropped in pass 1;
  - one polyhedron per (center, rule, ligand set). A set that comes back later reuses its polyhedron, with several runs;
  - a dead polyhedron collapses onto its first corner (the group does not record the center). A bond's dash and dot
    pieces are hidden with their bond, and arrows are always alive;
  - the stage's `updateScene` is passed into `startTrajectory` by the loader. Importing it in trajectory-load made an
    import cycle (stage → render loop → trajectory-load) that broke the whole bundle ("gemmy is not defined");
  - the SVG export traces `shownScene()`, the scene without the pieces that are not alive on the shown frame (the
    points are kept, so indices still match).
- **Sonnet review, fixed:**
  - a recompile to no rules could take a stale bake (a rebake now cancels the worker);
  - a recompile before the first batch was ignored (the rules now come from the head's atom count);
  - the SVG drew dead pieces.
- **Known limits, from the review:**
  - the link distance is per kind pair, so with two polyhedron rules for one pair the smaller rule sees the larger's
    ligands, and its frame-0 polyhedron gets a duplicate;
  - a ligand that no scene point follows (atoms filtered out by limits or a selection) is not counted, so a
    polyhedron may draw with a lower coordination;
  - a bond that forms later takes the first rule that names its pair, ignoring the rule's distance window.
- **Real dump on the Mac** (1,836 atoms, 4,001 frames; O–H bonds up to 1.2 Å, Si(O) polyhedra up to 2.0 Å): the read
  ends 10.8 s after the drop, and the whole-run scene shows 2.1 s later (12.8 s). Playback is still 60 fps, there are
  no page errors, and the heap ends at 26 MB.
- **Found on the way:** a sidecar with only `[types]` has no rules, so nothing is baked: the known types-only gap.
- **Browser test:** `test_a_bond_breaks_and_re_forms_in_the_player` uses a 15-frame Si–O pair. Its bond is alive on
  frames 1, 7 and 13 as [1, 0, 1], read through the `bakeShown` and `aliveBondCount` test hooks.
- **Bug found by that test, fixed:** a sidecar config whose first table is `[[bonds]]` was taken for a label map, so the
  structure failed to load (`compile/files.ts` sidecarKind).
- **Flaky test, likely identified:** `test_comma_and_period_step_a_frame_and_space_plays_and_pauses` failed once in a
  full run (a step back after a pause read t = 0, not −1) and passed on a rerun. This is probably the unidentified
  flake of §10.7g. Not fixed yet.
- After all merges, `scripts/check.sh --browser` passes on the Mac: 1735 unit tests and 117 browser tests.

### 10.7i Tuning h and m in the style panel (step 7, 2026-11-27)

The owner said "yes build them". The lead's decisions:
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
- Agents: one Haiku for the worker retune, one for the panel, on disjoint files.
- **Only the last retune is shown.** The page counts the bakes the worker still owes (one per open and per retune,
  answered in order), so an older reply that arrives after a newer request is dropped (the worker agent found the gap).
- **"Shorter than N" is strict.** A gap fills when it is shorter than m frames, so a six-frame gap needs m = 7. The
  browser test sets Ignore blips to 7 in the panel, checks the bond is alive in its gap, and checks the file is not read
  again (the `fileReads` hook).
- **Finding: the browser driver pressed off-screen targets.** The taller dock (Motion added) scrolls when a click reveals
  a style folder, which put the O folder above the viewport. The driver now scrolls each target into view first; the
  page's behavior is the intended one.
- **The export golden changed** (site-panel: `[motion]` with its defaults), in its own contract commit.
- **Real dump on the Mac** (1,836 atoms, 4,001 frames, Si–O polyhedra to 2.0 Å, O–H bonds to 1.2 Å; step 6's numbers in
  brackets): read ends 11.6 s after the drop (10.8 s), bake shown at 14.3 s (12.8 s), so the 0.2 headroom costs about
  1.5 s in all. A debounce change in the panel shows its new bake in 2.9 s with no read, against a full re-read before.
  60 fps, no page errors, heap 20 MB.
- **Sonnet review (c895047..HEAD): no bug.** It traced retune, rebake, open, stop, a recompile to no rules, two retunes in
  flight and a retune then a rebake, and found the bookkeeping and worker lifetime right. Its minor notes, left as they
  are: the panel rounds a config h such as 0.055 to a whole percent (display only); the kept candidates are about 1.5×
  larger, held while the worker is idle (the chosen headroom); the Motion section shows for a trajectory with no rules,
  where it does nothing.

### 10.7j Diffusing atoms: images and stretched bonds (2026-11-27)

The owner tried the 234 MB private run (1,746 atoms, 4,001 frames; scratchpad only) and saw H atoms
walk out of the box and O–H bonds of 3–5 Å right after a style change, which became 1.x Å after a wait.
- **Finding: the long bonds were the frame-0 topology.** Before the bake, and after each recompile until its bake, the
  page draws frame 0's bonds; each joins two fixed atoms, so a bond to a diffusing H stretches across the box. A scan of
  every 10th frame after the bake found no bond past 2 Å (longest 1.66–1.68 Å: the debounce holding a bond through a
  gap of up to m frames), so the bake's image mapping is right.
- **Fix: a stretch gate.** Until the bake is in, a bond longer than its rule's max × (1 + h) is hidden
  (MotionFrame's break lengths, motion-rules.ts bondBreakLengths).
- **The owner's decision: keep the drifted atom and also show its periodic image** while the image is inside the box.
  motion-wander.ts sweeps the frames for whole-cell shifts that put a box atom inside the box, debounces them, and adds
  a point per (atom, image) (or extends an existing completion point's runs); bonds and polyhedra then map onto it.
- Known gaps: a polyhedron around a wandering center image is not drawn (polyhedra center only on frame-0 box centers);
  a bond or polyhedron window change still re-reads the file (~14 s), with the gated frame-0 topology meanwhile.

### 10.7k Where the read's time goes (2026-11-28)
The owner asked how much faster the browser could load, and whether the time is in wasm or TS. Measured on the 234 MB private run
dump (234.5 MB, 1 746 atoms, 4 001 frames) in node 26 on the Mac, read as the worker reads it (1 MB chunks, a streaming
TextDecoder, TrajectoryStream), under `--cpu-prof`. The driver is in the session scratchpad (`prof/`), never committed.
- Reading the file and decoding it to text: 81 ms (2.9 GB/s). The disk and TextDecoder are not the cost.
- The whole read: 8.3 s, 28 MB/s (the browser's 11.6 s also overlaps the bake).
- By stage, innermost first:

  | stage | ms | share |
  | --- | ---: | ---: |
  | per-frame `readStructure`: wasm compute | ~2 000 | 24% |
  | per-frame `readStructure`: JS around the wasm (embind marshalling per value, UTF-8 string decodes, the glue's type readers) | ~2 300 | 28% |
  | per-frame `readStructure`: gemmy's own text checks on every frame (`hasCompleteFrame` splitting each row with `/\s+/`, `neutralizedElementColumn`, `elementOfLabel`, `unmappedTypes`, `labelAtoms`) | ~900 | 11% |
  | line and frame splitting in TS (`LineSplitter`, the dump splitter's `feed`) | ~1 200 | 14% |
  | unwrap, R16 checks, flattening | ~200 | 2% |
  | GC and the rest | the remainder | |

- **Finding:** the C++ parse is a quarter of the time. About two thirds is JS: the per-frame round trip through a full
  `Structure` (strings and objects per atom, through embind) and the text handling around it, all to keep a frame's
  coordinates and cell.
- **A larger dump** (the owner's, 1 112 MB, 8 192 atoms, 3 types, 4 001 frames, scaled coordinates): the read alone is
  41.7 s (26.7 MB/s) with a 384 MB peak in node when the frames are not kept, so it scales linearly and the shares are
  the same (per-frame `readStructure` 67%, of which wasm 9.9 s and JS 21.4 s; TS splitting 11%; decode 8%). In the
  page the frames are also kept: 8 192 x 3 x 4 001 coordinates are 393 MB as Float32 on the main thread (twice that as
  the worker's Float64), plus the bake's candidate pairs per frame. So at this size memory, not only time, needs the
  frame window (§3) or 16-bit coordinates.
- **fastatoms already reads many frames in one call** (`readAll`; the owner pointed it out). Fed batches of frames
  cut from the stream at `ITEM: TIMESTEP`, keeping only `getScaledPositions({ wrap: false })` and `cell` per frame
  (then `dispose`): the 234 MB run in **2.6 s** (was 8.3 s, 100 frames a batch, 158 MB RSS) and the 1.1 GB dump in
  **11.4 s** (was 41.7 s, 50 frames a batch, 302 MB peak RSS). No fastatoms change is needed for this 3-4x. The rest is
  the wasm parse itself, so a worker pool over batches is the next multiplier.
- **A 1.1 GB file cannot be one JS string:** V8 caps a string at about 536 M characters (`readFileSync` throws
  ERR_STRING_TOO_LONG). Batches must be cut from the stream, as the worker already streams.
- Not yet checked: that readAll's frames equal the current reader's (atom order by id on a dump whose rows are out of
  id order, R16; the type map; unwrap). Frame 1 stays the full readStructure read for the compile.
- **Fast load step 1, done (2026-11-28, §11.7):** frames 2 onwards are found by a framer per multi-frame row
  (`structure/framers.ts`, on bytes) and read in batches of up to 64 frames, one fastatoms `readAll` each. Frame 1 is
  still the full `readStructure`. Measured with one driver before and after (text in, frame digests compared, so the
  frames are identical): the 234 MB run 8 027 ms → 2 845 ms (29 → 82 MB/s), the 1.1 GB dump 36 453 ms → 12 716 ms (31 → 88
  MB/s). `readAll` sorts a dump's atoms by id but not an extended XYZ's, so an extended XYZ batch frame is sorted by id
  here (R16). The per-frame checks left are the atom count, the periodic axes, the ids (when frame 1 has them) and each
  atom's identity: the type column of a LAMMPS file (its element and style key follow from the type under a map), else
  fastatoms' labels. Not compared per frame: a dump's element column with no map, and an extended XYZ's species text
  beyond fastatoms' labels. A frame that fails a check is read the exact way, which names what differs.
- **Superseded for now:** the multi-frame reader in fastatoms below is not needed first; batched `readAll` comes first.
- **Next, decided with the owner pending:** a multi-frame reader in fastatoms (bytes in; frame offsets, one coordinate
  array and one cell per frame out; frame 1 still read whole for the compile). It removes the embind marshalling, the
  per-frame checks (done once on frame 1, plus the cheap per-frame atom-count and id checks) and the TS splitting. The
  estimate is about 2 s single-threaded, then a pool of workers over byte ranges for well under a second. That is a C++
  change, for the fastatoms session (memory: gemmy-fix-<topic> branches).

- **The bake in its own worker (2026-11-28, the owner's trace).** On the 1.1 GB private dump (8 192 atoms, three types,
  two pair bond rules, bonds and polyhedra) frames reached the page at about 30 per second, while the reader alone does
  about 285: the motion worker ran pass 1 before each batch. The hot loops (`withKnownKinds` and `buildList` without
  per-pair allocation, `buildList`'s keys numeric) cut pass 1 from 22.7 to 12.4 ms per frame (node, 300 frames). The
  bake then runs in a nested worker (`motion/bake-sink.ts`, `motion/bake-worker.ts`), so frames go to the page at once.
  Headless Chrome, the frames loaded in the first 20 s of a drop (the bake on): before 32 to 42 per second (two runs),
  after the hot loops 42, with the bake in its own worker 200 (all 4 001 frames by about 20 s, where the read ended at
  93 s before). The bake lands at 127 s before, 124 s after the hot loops, and 95 s with the bake worker: it trails the
  read, its pass 1 being the 12 ms per frame.

- **Pass 1 in one batched fastatoms call (2026-11-29).** The bake's pass 1 called `neighborPairsIn` once per frame, with one
  cutoff for every pair of atoms. It now calls fastatoms' `neighborListBatch` once per batch of frames, with a cutoff only
  for the kind pairs a bond or link rule names (each out to its form distance plus the hysteresis band) and the rules'
  skin inside the call (c52ca3e). Measured on the bake's pass 1 alone, in node, two runs each (ms for the whole pass 1 of
  the file; frames per second in brackets): the synthetic 8 192-atom dump, 200 frames (a random walk, 40.8 Å
  cube, scratch only, never committed) 690 ms → 490 ms (about 290 → 410 frames/s); the 234 MB run, 4 001 frames, 1 746 atoms
  28 000 ms → 3 900 ms (about 140 → 1 020 frames/s). The bonds and links are identical: a digest of every alive run
  (sorted, so the order within a frame does not count) matches before and after on both files. Pass 2 is not in these
  numbers. `fullSearches` now counts the batch's rebuilds (one per batch's first frame, plus the skin's), so it differs
  from the per-frame list's count. Batches are the reader's 64 frames. The speedup assumes those 64-frame batches:
  a short batch (a chunk-end flush) starts with a full search of its own, so many short batches cost more.

### 10.8 What is not needed (yet)
- **No fastatoms (C++) change.** The neighbor search and parsing are already native, and the per-frame loops are
  cheap in TS. The first candidate, if a need shows, is hull building (quickhull3d in JS).
- **No worker pool, no binary format, no IndexedDB bake cache.** On the real dump the bake is a few ms per frame in
  one worker.

### 10.9 Open, for the integration step
- ~~Scene points to motion points~~: done (§10.7a). `MotionPoint` needed each scene point's trajectory atom and its frame-0
  fractional coordinates in the trajectory's cell. With a supercell, compile site indices are supercell indices, so
  the mapping back to trajectory atoms (and the extra lattice shift) must be worked out and tested.
- Wiring: worker → playback state → `pointPositions` → instance matrices. Pass 1 and pass 2 then feed bonds and
  polyhedra, with numeric polyhedron ids taken from the bond intervals.
- Search only the species with rules (§5.2): the next bake saving, and it would let a smaller skin work.
- ~~The style panel's `motion` controls (h, m), re-running pass 2 live.~~ Built in §10.7i.
- Jump ahead: a seek past the loaded end could read from the target first; needs out-of-order page storage and a bake that tolerates frames read out of order (bond hysteresis depends on earlier frames). Not in this cut.
- Resumable frame scan (audit 4, finding 6): a frame that spans many pushes is rescanned from its start on each push, and
  the scanners (`structure/framers.ts`) are pure functions of the bytes, so they cannot resume. Tried: gating a rescan until
  the buffer doubles, which bounds the rescans to a few per frame. It was reverted: a frame whose last bytes arrive in a push
  the gate skips is not emitted until the next doubling, so the stream's frames come out late (test_ts_worker_loop, the
  "a frame is found as soon as its bytes say where it ends" contract, fails). A cursor needs each scanner rewritten as a
  state machine that keeps its counts between pushes, with the store offsets it holds moved when the buffer compacts.

## 11. Fast load (design, 2026-11-28)

Why: §10.7k measured the read at about 28 MB/s, two thirds of it JS around the wasm, and the page keeping every frame
as a Float64Array on the main thread (`trajectory-load.ts` pushes each batch's frames). On the owner's 1.1 GB dump
(8 192 atoms, 4 001 frames) that is 42 s to read and about 790 MB of frames in the page tab. OVITO opens files like that
at once because it indexes frame offsets and parses frames when they are shown. This section designs the same, from
parts gemmy already has.

### 11.1 Targets
| dump | first frame shown | every frame playable | page memory for frames |
| --- | ---: | ---: | ---: |
| the 234 MB private run, 1 746 atoms | < 0.5 s | < 1.5 s (now ~12 s) | as now (84 MB Float32) |
| 1.1 GB, 8 192 atoms | < 0.5 s | < 4 s (now ~45 s) | bounded: a window, ~15 MB |

The bake (bonds after hysteresis) may land after "playable", as today: the gated frame-0 topology shows meanwhile.

### 11.2 What is taken from the owner's LAMMPS reader, and what is not
The owner offered a C++ reader from another project (pybind11, OpenMP; reviewed 2026-11-28).
- **Taken (the design):** an index of frame byte offsets built by scanning the file in parallel chunks; random access
  to a frame by its offset; one array per column; atoms sorted by id.
- **Not taken (the code):** it opens files by path and uses OpenMP and std::thread. A dropped file in a page is a Blob
  with no path, and threads in wasm need SharedArrayBuffer, which needs COOP/COEP headers that static hosting cannot
  set. Workers over `Blob.slice` ranges give the same parallelizm with no new C++.
- **Bugs found in it, reported to the owner:** `load_frame` reads 2 048 bytes after the BOX BOUNDS line with `fread`
  and then searches for `ITEM: ATOMS` past them, so it likely returns the next frame's atoms with this frame's box;
  each indexing thread never advances `current_pos`, so every thread scans to the end of the file; the index is keyed
  by timestep in an unordered_map (file order lost, a restart's repeated timestep collapses); it always reads 9 box
  numbers (an orthogonal box has 6); per value it does a hash lookup by column name, a string copy and `atof`.

### 11.3 The pipeline
```
File ─┬─ plain: index worker scans bytes for frame starts ──┐
      └─ gzip: decompress in order, index while it streams ─┤
                                                            ▼
   coordinator (the motion worker)  ── frame 1: readStructure (the compile's Structure, ids, checks), as now
      │  hands byte batches (Blob.slice ranges, or decompressed Uint8Arrays) to the pool
      ▼
   pool of N parse workers: TextDecoder → fastatoms readAll(batch) → per frame: raw fractional, cell, ids;
                            pass 1 of the bake (candidate pairs) on the same frame
      │  transfer typed arrays back, tagged with frame numbers
      ▼
   coordinator, in frame order: id permutation (frame 1's order) and R16 checks, unwrap (R17), pass 2 (hysteresis,
   debounce), image events; keeps the frames (all, or a window, 11.5)
      │  posts frames near the play head
      ▼
   page: positions for the shown window only; the player asks for a window when it seeks
```
- **Index.** For a plain file the coordinator scans `Uint8Array` slices of the Blob for `ITEM: TIMESTEP` (a dump) or
  frame count lines (extxyz). This is a byte match, about 1 GB/s, and it can be split over the pool too. The index is
  a list of offsets in file order, never keyed by timestep. A gzip file cannot be sliced, so it is decompressed once in
  order and indexed as it streams. Its batches are the decompressed bytes, handed on as they come.
- **Parse.** Each pool worker loads its own fastatoms (about 700 KB of wasm) and parses whole batches with `readAll`.
  It keeps only `getScaledPositions({ wrap: false })`, the cell and the id column, then disposes the Atoms. Measured
  single-threaded: 3.2x on the 234 MB private run and 3.7x on the 1.1 GB dump (§10.7k). The pool multiplies that by about its size:
  N = hardwareConcurrency - 1, at most 6.
- **Order-dependent work stays in one place.** Unwrapping needs the previous frame, and pass 2 walks frames in order.
  Both are cheap (unwrap measured 0.07 ms per frame at 8 192 atoms), so the coordinator does them in frame order as
  batches arrive, holding a batch that comes back early. Pass 1 (the neighbor search) is per frame and independent,
  so it moves into the pool, next to the parse.
- **Frame 1 is read the full way,** as now: it is the compile's Structure, with species, labels and the type map, and
  the expensive checks run on it once. Later frames are checked for what can differ: the atom count and the ids (R16).

### 11.4 Rules that must hold, checked by parity tests before the switch
Every fixture and reader-contract case reads to the same frames as today's TrajectoryStream: R15 (a cut-short last
frame is dropped, with the note), R16 (same atoms; rows out of id order sorted by id; a dump with an element column),
R17 (unwrap across a changing triclinic cell), R18 (timesteps), scaled and unscaled coordinates (`xs` and `x`; `xu`
already unwrapped), and extxyz with a per-frame lattice. One synthetic dump with rows out of id order is added.

### 11.5 Memory: keep all, or a window
- **Small runs keep everything,** as now, but as Float32 (precision 1e-7 of the cell, well under 1e-4 Å): the 234 MB private run's
  frames are 84 MB. This holds while frames x atoms x 12 B stays under a budget (256 MB).
- **Large runs keep a window.** The page holds the frames within ±64 of the play head (8 192 atoms: about 25 MB) and
  asks the coordinator for a new window when it seeks. The coordinator keeps the index and the **image events**: for
  each atom, the frames where its unwrap image changes, which are few. A frame far away is re-parsed from its byte
  range (one frame of the 1.1 GB dump is ~280 KB of text, a few ms with readAll), then unwrapped from the nearest
  kept frame's images plus the events. The bake's per-frame bond data stays compact and is kept whole.
- **gzip runs** cannot re-parse one frame without decompressing from the start, so they keep every frame in the
  coordinator as Float32, and only the window goes to the page.

### 11.6 Across formats (owner, 2026-11-28: the load must scale across formats)
Nothing in the pipeline is LAMMPS-specific except one thing per format: how to find where a frame starts. So each row
of the readers table (`structure/readers.ts`) that holds several frames gets a **framer**, and the rest is shared:
the batches, the pool, fastatoms `readAll`, the coordinator, unwrap, the window and the bake. Adding a format is adding
a row with its framer, never a new pipeline. (Another reason the owner's reader is taken as a design and not as code:
it is a LAMMPS dump reader only.)

| framer kind | how frames are found | formats |
| --- | --- | --- |
| marker | a byte pattern starts each frame | LAMMPS dump (`ITEM: TIMESTEP`) |
| count line | a frame is a count line, a comment line and that many rows: read the count, skip that many lines | extxyz, plain xyz |
| shared header | one header, then a marker per frame with coordinates only: each batch is the header plus its frames | VASP XDATCAR (`Direct configuration=`, done: a fixed cell shares the first header; a variable cell repeats it, R19) |
| none | no framer: the file is read in order in one worker with readAll, still batched by size | any other multi-frame format fastatoms reads |

- A framer works on bytes (`Uint8Array`), never on JS strings, and returns frame offsets. A count-line framer is
  sequential (it must read each count), but it only scans for newlines, so it stays near memory speed.
- A framer is one small pure function per kind, with node tests on synthetic files (a frame cut short, a CRLF file, a
  count line that lies).
- The parse is whatever fastatoms reads for that row. A format fastatoms does not read is out of scope here, as today.
- The per-frame check (atom count, ids when the format has them, R16) and the frame-1 full read are the same for every
  format.

### 11.7 Steps (each measured, its own commit, green on `scripts/check.sh --browser`)
1. **Framers and batched readAll in today's worker.** A framer per multi-frame reader row (11.6) in place of
   LineSplitter and the per-frame readStructure; parity tests (11.4) for every format. Expected 3-4x (measured in the prototype).
   Done (§10.7k, "Fast load step 1"). The steady streaming frame count is done here as well: the page estimates the count
   from the file's size and the bytes per frame so far (`motion/frame-count.ts`), shown with a tilde while reading. The
   exact count comes from the frame index (`motion/frame-index.ts`, §11.3, a byte scan of the offsets beside the read,
   before the pool): done, see §11.8 for its numbers. A gzip file keeps the estimate.
2. **Frames as Float32 and progressive play,** with the first frame shown from frame 1's read, before the rest.
   Done in two commits (`b20089ec` types, `cfaf6018` the change). **Audit before the change (2026-11-29):** (a) frames are
   kept on the page in `ui/trajectory-load.ts` (`session.frames`, now `session.read.frames` in `ui/trajectory-session.ts`), as they arrive, each a `TrajectoryFrame` with a Float64
   `fractional`; the motion worker posted them by transfer (`motion/chunks.ts`), so the page held 8 bytes per value, not
   the 4 that §11.5 assumed. (b) The first frame is shown before the rest: the page reads only the file's head
   (`ui/trajectory-head.ts`) and compiles frame 1's scene; the worker's batches follow, and the player holds at the
   loaded end (`ui/playback.ts`). (c) Play starts while frames still stream: `playback.play()` is allowed while `reading`,
   and the head follows the arrivals (§10.7 "Streaming"). So progressive play was already in place, and the step is only
   the precision. **The change:** the stream keeps unwrapping in Float64 (`unwrapStep` in `structure/trajectory.ts`, the
   state's `raw` and `unwrapped`), and `pageFrame()` copies each frame to a Float32Array in `BatchPoster.send`, after the
   bake has taken its Float64 frames (the bake gets the batch before the page copy, so the bake and the candidates are unchanged). The
   page code reads `FrameArrays` (either precision), `PageFrame` is what the page holds. **Measured** (node, the motion
   worker's loop over the 234 MB run (1 746 atoms, 4 001 frames, triclinic): fractional bytes on the page 167.7 MB
   before, 83.8 MB after (ArrayBuffers 170.5 to 84.6 MB). Note §11.1's "as now (84 MB Float32)" was the target, not the
   state: it was 168 MB Float64. The whole read in node 3.45 s before, 3.55 s after; the first frame at 31 to 32 ms either
   way. **Precision:** Float32 keeps about 6e-8 of a fraction, so a position error is about 6e-8 times the fraction's
   magnitude times the cell length. The node test (`tests/test_ts_page_frames.py`) measures the largest difference of
   `pointPositions` on the two paths: 4.8e-7 Å on the triclinic case (a face crossed and recrossed, a cell that changes at
   frame 4), 7.6e-6 Å on a 60-frame drift to 23.7 cells (bound 1e-4 Å). The page's values are exactly `Math.fround` of the
   worker's. **For the bake (not changed):** it still receives Float64 frames from the same loop, before the page copy, so
   the bake reads what it reads today; a bake that wants Float32 (less memory in the bake worker's copies, bake-sink.ts
   `frames` copies with `slice()`) would take `pageFrame` itself, and would need its own precision check (the pair
   distances, the candidates' reuse bound) before that.
3. **The pool,** with Blob.slice batches for plain files, pass 1 in the pool, and unwrap and pass 2 in the
   coordinator. Expected: the 234 MB private run ~1 s, the 1.1 GB dump ~3 s.
   **Done (2026-11-29, §11.9).** Measured in headless Chrome on this Mac, the hosted viewer, a drop through the page's
   file input, time to every frame loaded (the read ended), median of two runs; the bake is not yet shown at those times.

   | file | before (stream, one worker) | after (pool) | first frame after |
   | --- | ---: | ---: | ---: |
   | 234 MB run, 1 746 atoms, 4 001 frames | 2.9 s | 1.0 s | 0.24 s |
   | 1.1 GB dump, 8 192 atoms, 4 001 frames | 12.2 s | 3.3 s | 0.36 s |

   The pool's batches were 8 MB then (tuned below); the workers are cores - 1, at most 6. The
   numbers are under the target (~1 s and ~3 s) for the 234 MB run and the 1.1 GB dump. Parity: tests/test_ts_pool.py (every
   stream case and fixture text, four batch sizes, parses in order and scrambled); the browser suite runs the workers.
4. **The window** for large runs (the page's memory bounded), with image events and re-parse on seek.
5. **Only if measured:** a column-wise, sorted-by-id multi-frame reader in fastatoms (11.2's design, with its bugs
   fixed), for the fastatoms session.

   **Batch size (2026-11-29, the pool round after §11.9's pass 1 moved to the workers).** The same headless Chrome, a
   fresh profile per run, the pass 1 of the workers (§11.9), two runs each; seconds from the drop to every frame loaded /
   to the bake shown (medians):

   | batch | 1.1 GB dump (4 001 frames) | 234 MB run (4 001 frames) |
   | --- | ---: | ---: |
   | 4 MB | 5.9 / 16.0 | 2.2 / 4.3 |
   | 8 MB | 6.5 / 16.7 | 2.2 / 4.4 |
   | 16 MB | 6.3 / 17.4 | 2.6 / 4.8 |
   | 32 MB | 6.6 / 17.1 | 2.7 / 4.9 |

   4 MB is the best or tied on both files, so `BATCH_BYTES` is 4 MB (pool-read.ts). It is about 14 frames a batch on the
   1.1 GB dump and about 70 on the 234 MB run. Each batch's first frame is a full neighbor search, so a smaller batch runs more
   of them; the table is the measure of what that costs, and at 4 MB it costs nothing visible on either file.
   **Not done, next: element-column dumps on the pool.** The stream reads a dump whose ITEM: ATOMS line names an
   `element` column one frame at a time (`startTrajectory`'s `batchReads`), because the batch's identity is the type
   column and the per-frame element check (R16, against frame 1's element and style key) would not run. The way on:
   the batch's identity for such a dump without a map is each atom's `symbol|type` in id order, read from the text
   (a symbol that names no element and a type column together give the exact key; the check is then at least as strict
   as the exact read's, so a frame that fails falls back exact). Then the existing parity tests (test_ts_pool.py, the
   element-column fixtures) and a synthetic dump whose element changes on a later frame must give the exact read's error.
   Not started; the element column's batch path is the stream's exact read until then.

   **Known limit, not yet fixed: the bake's candidates are kept whole for retunes (Codex audit, 2026-11-29).** The worker
   keeps every candidate of the read so the hysteresis and debounce can be retuned without a read (`retuneBake`, §10.7h).
   Each frame's candidates are kept whole, so memory grows with the candidate count: the audit's estimate is 30 000
   candidates a frame over 4 001 frames, about 3.36 GB. The page cannot hold that. Next: compact candidate storage, or
   window them (keep the candidates of the frames the retune needs). No code yet; the retune and rebake paths keep
   their present behavior until then.

**Arrival pattern and the streaming buffer (2026-11-29).** The page's loaded count, sampled about every millisecond
in headless Chrome on this Mac, the hosted viewer, a drop of each file, with the pooled read (§11.9) at the pool's real
worker count (min(6, cores - 1); `CORES` 2 for one worker). The rows are two runs each where two were taken. These are
examples of what the pool delivered on these files, **not tuning inputs**: the streaming buffer is measured at run time
from the arrivals it gets, and no constant was set from them. The largest gap in every run is the wait for the first
batch (the head read and the index scan).

| file | workers | frames a batch (median, largest) | batches | gap between batches (median, p90, largest) | mean rate (frames/s) | read ends |
| --- | ---: | ---: | ---: | --- | ---: | ---: |
| 234 MB run, 1 746 atoms, 4 001 frames | 6 | 72 (111 to 144) | 57 to 58 | 7 to 24, 80 to 156, 589 to 673 ms | 1 221 to 1 654 | 2.4 to 3.3 s |
| 1.1 GB dump, 8 192 atoms, 4 001 frames | 6 | 16 (32) | 248 to 252 | 20, 44 to 52, 1 368 to 1 992 ms | 545 to 582 | 6.9 to 7.3 s |
| 234 MB run, 1 746 atoms | 1 | 72 (72) | 59 | 120, 124, 454 ms | 555 | 7.2 s |
| 1.1 GB dump, 8 192 atoms | 1 | 16 (16) | 253 | 84, 93, 2 031 ms | 168 | 23.8 s |
| synthetic, 40 000 atoms, 120 frames (165 MB, a random walk) | 6 | 4 (4) | 33 | 18 to 20, 56 to 92, 1 119 to 1 153 ms | 59 to 60 | 2.0 to 2.1 s |
| synthetic, 40 000 atoms, 120 frames | 1 | 4 (4) | 33 | 92, 111, 1 134 ms | 30 | 4.0 s |

The synthetic case is `gen_big`'s random walk (scratch, never committed), 40 000 atoms a frame, as large as the owner's
range (30 000 to 50 000). The one-worker runs show the arrival rate a slow machine gets: the same batches, further apart.

The rule that the arrivals set (docs/ui.md, Streaming): a batch is the frames that land at once, measured; the buffer is
two batches (never under 2 frames); the head is held that far behind the count the arrivals carry on to by now (the last
batch plus the rate times the time since). The head moves on at its own clock, never faster than the playback speed,
never back, and a batch that lands moves nothing. The simulated schedules (tests/test_ts_playback.py, the `simulate`
driver with the page's tick of 16.7 ms) check the same rules on the arrivals above and on irregular batches:

| schedule (speed 1 unless said) | head held by the buffer | largest gap held | longest stall | share of ticks at the playback speed |
| --- | --- | ---: | ---: | ---: |
| 1 frame every 500 ms | yes, all the time | 1 frame | 0 | 0 (followed at 2.0 frames/s, the rate) |
| 2 frames every 100 ms | yes | 3 frames | 0 | 0 (followed at 20.0 frames/s) |
| 500 frames every 10 ms | no | 0 | 0 | 100% |
| 72 frames every 20 ms, speed 4 | no | 0 | 17 ms | 100% |
| 16 frames every 20 ms, speed 4 | no | 0 | 17 ms | 100% |
| 4 frames every 40 ms (100 frames/s), speed 4 | yes | 7 frames | 0 | 25% |
| irregular 1 to 150 frames after 0 to 400 ms, speed 1 | no | 0 | 0 | 100% |
| irregular 1 to 150 frames after 0 to 400 ms, speed 4 | no | 0 | 0 | 100% |
| irregular 1 to 6 frames after 0 to 400 ms (about 17 frames/s), speed 1 | yes | 7 frames | 417 ms | 30% |

Every schedule: the head never moves faster than the playback speed, a batch that lands while the head plays moves
nothing, and a stall is never longer than two of the largest gaps between batches (the irregular trickle's 417 ms is about
its 7-frame buffer refilled at its rate, after the frames ran out). A seek or a drag to the loaded end lands two batches short of it
(the test pins 590 at 600 loaded for batches of 10).

Superseded here: the audit's "2 s of arrivals" buffer (§11.11) and the 90% follow share. A buffer of rate times seconds is
the wrong size on any machine but the one it was measured on, and it is about 2000 frames with the pool's arrival rate.

### 11.8 Decisions
- The whole compile does not move to C++ (owner, 2026-11-28, from §10.7k): the time is in crossing between JS and
  wasm per frame, not in TS computation, and the compile runs once per structure. Only the per-frame path moves:
  batched `readAll`, then a pool.
- §10.8's "no worker pool" is superseded by these numbers.
- **Checked against an outside answer (Gemini, pasted by the owner, 2026-11-28).** It agrees with this design:
  File.slice in a worker, a frame offset index, a small cache of nearby frames, bytes over strings, carry the partial
  line across chunks, CRLF, triclinic boxes, columns read from each `ITEM: ATOMS` line. Where gemmy differs, from
  measurement: decoding a batch with TextDecoder is not a cost (81 ms for 234 MB), only a whole-file string is;
  SharedArrayBuffer needs COOP/COEP headers that static hosting cannot set, so buffers are transferred instead; a
  changing atom count per frame stays refused (R16), as it is today. Its useful number: a lean byte parser reaches
  300-600 MB/s in JS and around 1 GB/s in wasm, against about 95 MB/s for batched `readAll` (it still builds an Atoms
  per frame). The targets need about 280 MB/s for the 1.1 GB dump in 4 s, which `readAll` reaches with a pool of 3 or
  more workers, so step 5 (a lean reader in fastatoms) stays measured-only. It would mostly help older machines.
- **The bake's neighbor search on the 8 192-atom dump (three atom types, 2 048 + 4 096 + 2 048 atoms; octahedra and hydrogen
  bonds), 2026-11-28.** 300 frames in node, at the search cutoff 2.64 Å (2.2 Å × (1 + the 0.2 tuning band)): a full
  search is 21 ms per frame and finds 109 k pairs; the Verlet skin does not help here (0.5 Å: 20.5 ms, 1 Å: 18.3 ms,
  1.5 Å: 19.7 ms), because re-measuring the longer list costs as much as searching. So pass 1 alone is about 80 s
  for 4 001 frames on one core: at this size the bake, not the read, is the larger cost once step 1 lands (11 s).
  - **More than half the pairs are of element pairs no rule uses:** Al–O 24.6 k and H–O 25.4 k are needed; Al–H 22.2 k,
    O–O 33.2 k, Al–Al 1.5 k and H–H 1.9 k (54%) are not. The search covers every atom at the largest cutoff.
  - `neighborPairsIn` also builds a fastatoms Atoms per frame (8 192 placeholder species strings through embind).
  - **Decided order:** (1) pass 1 into the pool (step 3), (2) search only the element pairs the rules use, each at
    its own cutoff, (3) a batched neighbor call in fastatoms that takes flat positions for a batch of frames with
    per-element-pair cutoffs (PR-style, for the fastatoms session), measured before it is asked for. WebGPU (a
    vesin-like GPU search) is not needed: with (1)-(3) the bake is estimated at a few seconds, landing after the frames
    are playable, as designed.
- **Frame index (2026-11-29, `motion/frame-index.ts`).** The worker scans a plain file's Blob slices (8 MB) as bytes with
  the row's framer and keeps the offset of each whole frame, in file order; the page takes its count (exact, the same
  frames the reader ends with: a cut-short last frame is out, R15, by the reader's own splitter for the file's last
  frame). Measured in node on the two research files (Blob slices, `openAsBlob`): the 1.1 GB dump (8 192 atoms) 4 001
  frames in 1.84 s (605 MB/s; the slice reads alone take 0.21 s, the rest is the framer's `indexOf` on each frame); the 234 MB run
  (the 234 MB run, 1 746 atoms) 4 001 frames in 0.42 s (561 MB/s). Both are well before the read's end (the 1.1 GB
  read is ~42 s). The scan is about 2x memory-bound reads; the framers' `indexOf` calls are the rest.
- VASP XDATCAR (2026-11-28, owner's request; contract R19 to R24): the page plays it as the other trajectories. Its frames
  are found by the configuration lines, and the layout (fixed or variable cell) is told from the text. Its frame numbers
  are the readout's; its configuration numbers are labels, so no timestep. The Python compile reads the last complete
  frame, as a dump does (R4), and the page's trajectory view starts at frame 1, as for every trajectory. That difference
  is the existing one between the two, recorded in R24 and not changed here.

### 11.9 Pool contract (plan §11.7 step 3, 2026-11-29)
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
- **Pass 1 in the worker (§10.7k's bake, moved; 2026-11-29).** A worker with rules runs pass 1 on each batch it parses,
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
  - Measured (headless Chrome, this Mac, a drop through the page's drop handler, median of runs; "frames loaded" is the
    read's end, "bake shown" the bake's, both from the drop). Before: HEAD, pass 1 in the bake. After: pass 1 in the
    workers, 8 MB batches. The 1.1 GB dump (8 192 atoms, 4 001 frames, the bond and polyhedron rules of §11.8) and the 234 MB private run,
    1 746 atoms, 4 001 frames, its own rules):

    | file | frames loaded before → after | bake shown before → after |
    | --- | ---: | ---: |
    | 1.1 GB dump | 4.7 s → 6.5 s | 22.9 s → 16.7 s |
    | 234 MB run | 1.3 s → 2.2 s | 7.1 s → 4.4 s |

    The bake is earlier by 6 s and 2.7 s; the frames are later by 1.8 s and 0.9 s, because the parse workers now also run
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
- **Measured (2026-11-29, §11.7 step 3):** recorded in §11.7 when the step lands.

### 11.10 Window contract (step 4 groundwork, 2026-11-29)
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
- **The page's request on seek.** The page posts `{kind: "window", run, center: c}` to the coordinator (the motion
  worker). Window requests share the coordinator's single queue with the bake's work. Among window requests a newer
  one skips an older one that has not started, and it discards the result of one in flight, so the page's latest seek
  is always the next thing served after the bake batch in progress.
- **The reply.** `{kind: "window", run, center, first, last, positions, lattices, timesteps}`, with `last` exclusive.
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
  nothing, and the replay starts at frame 0. The shifts are integers, so the rebuilt frame equals the sequential unwrap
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

**Measured (2026-11-29).** The image events on the 234 MB run (a private run, 4 001 frames, 1 746 atoms, periodic in all three
axes, read in a node script outside the repo, its rows sorted by id as R16 gives them): 103 083 events, about 26 a
frame, which is 1.24 MB (12 B an event) against 83.8 MB of Float32 frames. Building all 4 001 frames' events takes
52 ms (after a 1.9 s parse of the text in the script). `unwrapAt` on every frame equals `readTrajectory`'s unwrapped
coordinates to 9e-15 (the test asks 1e-12). So a window's events are a rounding error in memory next to the frames.

### 11.11 Audit 2 reader decisions (2026-11-29)
A second Codex audit of the readers (R15 to R25) found six reader faults. Each is fixed or checked, as its own commit, and
the reader contract (docs/plans/reader-contract.md) states the rule each one holds to.
- **Quoted extended XYZ Properties name the species (R11).** `Properties="species:S:1:Z:I:1:pos:R:3"` was read as having no
  species column, so a change of label between frames (Fe_one to Fe_two) was accepted. The page and Python read quoted and
  unquoted Properties alike (2c078af3).
- **The XDATCAR byte framer follows the text splitter's rules (R19, R22).** A cut `Direct config` after a full header
  made the framer throw (the index, gzip and stream reads all failed where the splitter gives a dropped tail). The framer
  now waits on that line; a blank line before a frame's rows is not a row; a configuration line where a row belongs cuts
  the frame (b380c8e8).
- **A single read gives the last complete frame (R22, R24), on both sides.** The Python readers cut an extended XYZ at its
  last complete frame (readers/extxyz.py) and error on a complete XDATCAR frame with a short row before its last row
  (67e9509f). The page's single read now cuts the text to its last complete frame with the page's own splitter, and names
  the frame in a multi-frame file (a3925a99). A cut frame before another is an error naming it, on every path.
- **The batch species (R16), checked and not reproduced.** The Codex scenario (a VASP 4 variable-cell XDATCAR, one atom per
  frame, comments Fe, Fe, O, Fe) is refused at frame 3 on every path: exact, stream, and the pool at batch sizes that split
  and join frames 2 and 3, with scrambled replies. The batch read gives each frame its own comment's species. The
  pinning tests stay (7f420272, e1f19c0f); no reader change.
- **Limit: ids above 2^53 (R16, audit item 9).** On the page an atom id is a number, exact up to 2^53. fastatoms gives its
  id column as a Float64 array with no BigInt form, so two ids above 2^53 that round to one double (9007199254740992 and
  ...993) read as one atom. The Python readers do not compare trajectory ids yet (§7). No code change: the binding has no
  cheap BigInt form. This is recorded as a limit of R16 (39d28a1c).
- **Not measured.** The change to the batch path is none (the batch read, batch-frames.ts and trajectory-batch.ts are
  unchanged); the dump framer is unchanged, so the 234 MB run and the 1.1 GB dump load as before.

### 11.12 Audit 2, items 2 and 6 (2026-11-29)
- **Hold-back limits the clock only** (`1463cdee`). The streaming buffer used to limit every move of the head: Next did
  nothing and Previous jumped to frame 1 with 20 frames loaded, a scrub's release lost its seek, and a seek past a
  corrected count kept its old target. Now a step, a seek, a play, or a count change while paused goes to its target as far
  as the loaded frames go (a seek past them waits at the loaded end). The clock alone keeps the buffer and never moves the
  head back. A count change clamps the target, and a pause drops the clock's own target. Decision: a seek or drag to the
  loaded end is no longer held two seconds short of it (docs/ui.md, Streaming, says so). **Superseded
  (2026-11-29, §11.7):** a seek or drag is held at the streaming buffer's edge again, the buffer now measured from the
  arrivals (two batches, not two seconds of the rate), and the clock's own rule is the one in §11.7.
- **The card's fractions are in the frame's cell** (`926a5478`). The displayed frame carries the trajectory's lattice at the
  shown time (`cellAt`, lerped as the positions are), and a point's fraction is its displayed position over that cell, the
  fraction the positions were made from. Before, the follow view used the scene's display box, so a cell that grew or a
  cropped box misread fractions (0.50 for 0.25; 0.45 for 0.35). The node fixture's scene fraction now matches its rest
  position over its cell, as a compiled scene's does.

### 11.13 Review fixes (Sonnet review of the merged round, 2026-11-29)
- **An atoms-only bake runs no pass 1** (`batchCandidates` with no kind pair; the parse worker does not unwrap a batch
  that names none). Before, every trajectory with no bond or link rule wrapped, converted and searched every frame, and
  a parse worker unwrapped each batch, for pairs that were never searched. The atom runs (wander images and held runs)
  come from the frames in wholeRunScene, so the bake's message still goes out, with no pair. Measured with the Baker
  alone (scratch bench, not in the repo; pass 1 over all frames, median of 3 runs before and 5 after, Mac):
  - the 234 MB run (4 001 frames, 1 746 atoms, no bond rule, read 6.6 s): 215 ms before, 0 ms after;
  - a synthetic 40 002-atom extended XYZ (20 frames, `make_trajectory.py`): 39 ms before, 0 ms after.
  Tests: `test_pass_one_with_no_kind_pair_runs_no_search_and_gives_no_pairs` (a search that throws) and
  `test_a_pool_read_with_no_pair_rule_gives_no_candidates_and_the_stream_s_empty_bake` (the pool, four batch sizes).
- **A pause shows its frame at once** (`e8d7ef1b`). While the head plays, the readout holds a frame for up to 160 ms,
  and a pause that came inside that hold left the readout and the card on the frame before the head's. The shown frame
  now records that it was set while playing, and the stop publishes once (ui/shown-frame.ts, syncMotion). Browser test
  `test_a_pause_shows_the_head_frame_and_its_card_at_once`: a head at 10 read 6 before the fix.
- **The card's fractions are in the supercell's cell** (`4b5f702e`). The displayed cell was the trajectory's lattice,
  but a point's fraction is in the supercell's cell, so a supercell made the card's fractions too large by the repeat
  count. cellAt now scales each row by the scene's supercell (compile/motion.ts). Test in tests/test_view_drawn.py:
  a 10 Å cell in a 2 × 2 × 2 supercell reads 0.25 for an atom at 5 Å, as the static view does (0.5 before).
- **A forward seek never pulls the head back** (`56d15c46`). The seek clamped to the buffer's edge, which can fall
  behind a head that played ahead of it (a batch that enlarges the buffer). A forward seek now holds the head where it
  is until the edge reaches the target (ui/playback.ts). Test: the head at 15 holds after a seek to 20 past an edge at 10. §11.14 reverses this: a seek past the limit now lands on the limit,
  pulling the head back if the limit has fallen behind it.
- **Python reads a multi-frame extxyz's species from its last frame** (`54ecd12f`). The cut text began with frame 1, so
  its header and count were frame 1's: a file whose frames differ failed on the ASE reader ("2 style keys for 1 atoms").
  extxyz.last_frame gives the last complete frame's own text, and both readers read that (R24 on both sides; the page's
  read already did). Fixture R24-extxyz-species-of-last-frame: two Fe atoms, then one O.
- **The linear-time polyhedra test compares sizes** (`31b2b0b5`). It asserted under 500 ms, which the load broke. It now
  times 14 and 22 cells (3.9 times the atoms; best of three) and asserts a time ratio under 8: linear takes about 3.9,
  the quadratic scan about 15.

### 11.14 A seek past the loaded end lands on the hold limit (2026-11-29)
Question (owner): on the play bar, a click past the buffer's tail made the cursor follow the tail, and the owner suspected
that per-arrival work at the tail slowed the read. Measured first (step 1), then changed.

Measured on the desktop (headless Chrome, a synthetic LAMMPS dump of 8192 atoms and 2000 frames, 555 MB of text per
run; the read is the worker's and the page's frames as they arrive). Three heads: parked (paused at frame 1), chasing (a
paused seek to the last frame once 50 frames are in), playing (play from frame 1 at the edge). Throttle is CDP
`Emulation.setCPUThrottlingRate` on the page and on every worker it attaches (`Target.setAutoAttach`; six workers at 1x,
three at 4x and 16x, one per read). Figures are the mean of the runs listed.

| Case, before the change (today's code) | 1x read | 4x throttle | 16x throttle |
|---|---|---|---|
| Parked: frames a second | 621 (2.96 s) | 232 (8.2 s) | 28 (27.5 s) |
| Chasing: frames a second | 602 (3.05 s) | 241 (8.0 s) | 43 (28.0 s) |
| Chasing: head moves during the read | 6 (one per batch), to frame 2000 | 6, to frame 2000 | 2, to frame 2000 |
| Playing: frames a second | 587 (3.08 s) | 236 (7.9 s) | 47 (28.0 s) |
| Playing: share of samples the hold stopped the head | 0 | 0 | not reliable |
| Playing: frame time, mean / p95 | 9.3 / 16.7 ms | 30.8 / 16.7 ms | 972 / 250 ms |

| Case, after the change (lands on the hold limit) | 1x read | 4x throttle |
|---|---|---|
| Parked: frames a second | 599 (3.06 s) | 232 (8.2 s) |
| Chasing: frames a second | 611 (2.95 s) | 239 (8.1 s) |
| Chasing: head moves during the read | 0; it stays on the limit (frame 200 at 1x, frame 64 at 4x, frame 368 at 16x) | 0 |
| Playing: frames a second | 610 (3.00 s) | 231 (8.0 s) |
| Playing: frame time, mean / p95 | 9.3 / 16.7 ms | 31.3 / 16.7 ms |

At 16x (after the change): parked 28 frames a second, chasing 50 (head stays on frame 368), playing 51 with a frame time
mean of 979 ms, the same as before: the page cannot play at that throttle, so the 16x rows are not a playback measure.

What the numbers say. The chase does not slow the read: parked and chasing read at the same rate (621 against 602
frames a second at 1x, 232 against 241 at 4x), so the read's speed is the worker's and the page's frame work is not the
cause. The per-batch moves were six a read, which is cheap; the owner's suspicion about the tail is not borne out here.
The change is still wanted: the head should not creep with the tail, and a seek should stop where the loaded frames
allow. Before the change a paused chase walked to the last frame (2000); after it, the head stays on the limit as the
frames arrive.

The hold limit did not stop plain play on this machine at any speed: at 4x the read still outruns play (231 frames a
second against 30), so the hold never bit. The owner's slow-machine case (loading slower than playback) was not reached;
16x throttling is too slow for the page to play (frame time near a second), so the hold share is not measured there.
The hold-back is kept as it is.

Behavior (ui/playback.ts): a seek or a drag lands on the frame asked, or on the hold limit when the frame asked is past
it (`target` is gone: the landed frame is the head). A paused head stays paused there, and the arrivals do not move it.
A playing head plays on from the limit under the clock rule. Steps and the keyboard are as before. Tests:
tests/test_ts_playback.py (a paused seek past the edge lands and stays; a playing one plays on; a seek inside the range
lands on the frame), and tests/browser/trajectory.mjs step 0 on the desktop (a paused click past the tail of a 1200-frame
stream: the head does not move as the read runs, and the readout's frame number does not change).

Future work: the jump-ahead line in §10.9.

### 11.15 Frame scanner speed (A5, 2026-11-29)

The TypeScript frame scanner (`web/src/scan/`, Track A) against the current index (`motion/frame-index.ts`), refs only,
on synthetic files made on the desktop (1.09 GB dump, 1000 atoms a frame; 1.12 GB extended XYZ, 4000 atoms a frame), 
median of 3 (`web/bench/scan-bench.ts`). The frame counts agree (33000 and 9000).

| Path | dump, one push | dump, 4 MB pushes | extxyz, one push | extxyz, 4 MB pushes |
|---|---|---|---|---|
| line path, no object per line | 220 MB/s | 206 MB/s | 180 MB/s | 175 MB/s |
| with the row-skip path | 634 MB/s | 599 MB/s | 563 MB/s | 533 MB/s |
| current index | 289 MB/s | | 280 MB/s | |

The line path was below the 330 MB/s bar, so the row-skip path (one byte walk per plain row, no state object per row)
was added. The first line path, with a line object per line, ran at 147 and 110 MB/s, and held a 1 GB push in memory
until the driver split one line at a time. The numbers are a single machine and synthetic rows; a real file with long
headers or many blank lines is not measured here.


### 11.16 Track D's read: two hot loops (2026-11-30)

The owner tried Track D (`ee09a70c`) and found the load uneven and no faster. Measured on the Mac (headless Chrome, one
run each, `baseline/measure.py` with the full load curve recorded): the 1.1 GB dump read in 17.4 s against the old
build's 6.8 s, at about 250 frames/s steady, then the page froze for 2.8 s before its last 17 frames (the old build
froze there too). A CPU profile of every worker and the page found two causes:

- **Parse workers: `frameText` decoded each line on its own.** It split the frame into line records, called
  `TextDecoder.decode` once per line and concatenated strings. In Chrome that was about 3 s of every 8 s in each parse
  worker, plus 0.8 s of garbage collection, against a few hundred ms in fastatoms itself. It now walks the bytes once,
  copies the kept lines (each with one LF) into one buffer and decodes that once. The text is the same, character for
  character; node bench on 100 MB of the dump: 300 → 580 MB/s (Chrome's per-call decode cost is far higher than node's).
- **Page: the wandering-image scan allocated per atom and frame.** `wanderingShifts` and `insideBoxRuns`
  (compile/motion-wander.ts) made a position array, three range objects and a generator for every atom on every frame.
  They now reuse one array and one range per axis, and make a shift's array only for a non-zero shift.

After both (one run each):

| | Track D as built | with the fixes | old build |
|---|---:|---:|---:|
| 1.1 GB dump: every frame loaded | 17.4 s | 4.5 s | 6.8 s |
| 1.1 GB dump: freeze before the last frames | 2.8 s | 1.2 s | 2.8 s |
| 234 MB run: every frame loaded | ~4 s | 1.75 s | ~2 s |

Left: the 1.2 s freeze at the 1.1 GB read's end, and the first frame (0.6–0.7 s against the old 0.38 s).


### 11.17 Scanner speed: TS against fastatoms wasm (2026-11-30)

The TypeScript frame scanner (`web/src/scan/`) against fastatoms' wasm `Scanner` (the 4492c0b build in
`web/vendor/fastatoms`), refs only, on the desktop (Linux, Intel i7-14700K, node v26.8.2), median
of 3 (`web/bench/scan-bench.ts`, mode `all`). MB = 1e6 bytes. The synthetic files are the §11.15 shapes, regenerated with
`gen.py` (dump 1089.4 MB, 33000 frames of 1000 atoms; extended XYZ 1116.8 MB, 9000 frames of 4000 atoms). Both scanners
find the same frames (33000 and 9000). The fastatoms rows time each push as the page makes it: the chunk is copied into
the wasm input buffer inside `push`.

| format | pushes | TS scanner | fastatoms wasm |
|---|---|---|---|
| dump | one push | 825 MB/s | 330 MB/s |
| dump | 4 MB pushes | 751 MB/s | 325 MB/s |
| extxyz | one push | 715 MB/s | 277 MB/s |
| extxyz | 4 MB pushes | 670 MB/s | 274 MB/s |

The wasm scanner is slower than the TS scanner on both layouts here, so the page keeps its TS scanner for now. The
index row of §11.15 is gone: `motion/frame-index.ts` no longer exists on this branch.

For comparison, fastatoms' own bench of the same scanner code, native (850c852, unchanged through 4492c0b;
`bench/scan_throughput.{cpp,py}`, Apple M6, clang -O3, Python 3.12, 1 GiB synthetic files, refs only, median of 3): dump
942 MB/s C++ and 940 MB/s Python at 4 MB pushes; extended XYZ 585 and 610 MB/s. XDATCAR was not measured on either side.
The wasm build runs at about a third of native, which points at the copy into wasm memory and the JS↔wasm crossings per
push, not at the scanning itself.

Decided (owner, 2026-11-30): the page keeps the TS scanner, and Python keeps its own scanner (fastatoms is an optional
install there). fastatoms' Scanner stays the reference that the three-way fuzz checks against. The repin takes the new
pin and the far-atom rule only.
