# gemmy's data model: the final shape

What gemmy's data is and how it flows, once the redesign is done. This is the planned end state. Its companions: the
findings about the code as it is (`docs/plans/data-model-findings.md`), two reviews of these documents
(`docs/plans/data-model-audit.md`), and the transition plan (`docs/plans/data-model-transition.md`). Revision 3 answers
both reviews and the second Codex audit at the level of architecture; the implementation-level items it raised are
checklists on the transition plan's phase contracts. Revision 4 answers the interfaces reviews (Gemini's and Codex's
third audit): member offsets, the bond-shift formula, stages that consume settled frames, frames reached by lease,
revision inputs apart from publication, and a valid prefix at every read stage. The decisions are in §10; the terms are defined in §11.

## 0. The central design

Three data items, connected by two actions:

    [ structure / trajectory ]  = compile =>  [ scene / motion ]  = render =>  [ output ]

- **The input can vary.** Every format, reader and backend ends in one structure / trajectory. Nothing after it knows
  which file, reader or language produced it.
- **The render end decouples.** The page canvas, the exports, Blender and any later renderer read only scene / motion.
  None of them reaches back into the config, the trajectory, the compile or a file.
- **The scene holds the intermediate data.** Scene / motion is the contract in the middle: self-contained (a renderer
  can sample any frame from it alone, §5.3), complete enough for every reader of it (renderers, picking, the card, the
  panel), and never read back by the action that made it.

Compile and bake are one action. A structure is a trajectory of one frame; compiling it is the same computation as
baking a trajectory, run over one frame, with the static compile's stage order (§3.7).

This is the project's founding shape: the first commit (cd0e8fca, 2026-04-01) split the work into "two explicit phases"
around `scene.json`, and the second (bfdb7cfa) tested the boundary and judged a second renderer addable "without
touching compile logic". The final shape keeps that split and widens the middle from scene to scene plus motion.

```mermaid
flowchart LR
  FILES[("files<br/>text · binary · gzip")]
  CONFIG[("config<br/>choices only")]
  TRAJ[("structure / trajectory<br/>atom table + frames")]
  RULES[("rules<br/>resolved, with ids")]
  SCENE[("scene / motion<br/>images · keyed primitives · runs<br/>style table · sampling buffers")]
  OUT[("output<br/>canvas · PNG · SVG · video<br/>path-traced render")]

  FILES -- "read (open · scan · cut · decode · normalize)" --> TRAJ
  CONFIG -- resolve --> RULES
  TRAJ -- compile --> SCENE
  RULES -- compile --> SCENE
  SCENE -- render --> OUT
```

Five rules hold everywhere:
1. **One producer per data item.** Each item is made by one action from upstream data only.
2. **Identity is defined once, where the thing is born,** and carried, never re-derived: an atom's at the read, a rule's
   at the resolve, an image's and a primitive's at the compile.
3. **Choices are stored; derived values are computed.** The config holds what the user chose; detection, defaults and
   resolved styles are derived on demand (the color model's rule, made general).
4. **Every item is published as revisions.** Reading and compiling are progressive: each published revision is immutable,
   has a watermark and a provisional tail, and says how far it is final (§5.4).
5. **Memory is bounded.** Frames, candidates and runs are held in windows sized by a budget, never in full for a large run
   (§1.5); the measured ceiling of today's code is memory, not time.

## 1. Structure / trajectory (the input contract)

### 1.1 Shape

- **Atom table**, fixed for the whole run, one row per atom the read produces (a file's atoms; a CIF's sites as decoded;
  a binary trajectory's atoms from its topology file):
  - `atom`: the canonical atom id, 0-based, the row's place in the table. It is what every later item calls the atom.
  - `source_id`: the file's own id (LAMMPS id, PDB serial, extended XYZ id) when the file has one, as the text the file
    writes (a name: an integer, a word or a UUID, compared as text), or none. Ids are unique within a frame; a duplicate id is an error naming the frame.
  - `label`: the file's name for the atom (species, type label, atom name, map label), else the element symbol; the style
    key. `element`: by gemmy's element rules (R8-R13), or `X`. `residue` (an index into a residue table) and `type` (the
    LAMMPS type), or none.
  - **Order:** frame 1's file order; nothing is sorted (later frames are placed by id). A file without ids promises that its
    order is the identity (every frame lists the same atoms in the same order, R16); a frame that breaks it is refused.
- **Frames**, appended in file order. Each frame: `number` (1-based), `cell` (lattice rows and origin), `pbc` as the file
  says it, `timestep` or none, and positions as **fractions plus image flags**: per atom a Float32 fraction of the frame's cell from its origin, in
  [0, 1) on periodic axes (unwrapped on open axes), and an Int32 count per periodic axis, so the
  unwrapped position is exact at any drift (Float32 unwrapped coordinates lose precision past about 1,000 cells).
- **Trajectory status:** frames accepted (normalized and valid), frames scanned, the total (exact, or an estimate while
  reading), whether reading is done, notes (dropped tail, frames
  whose steps reached the half-cell limit, §3.2).
- A **structure** is a trajectory of one frame.
- **The cell kind is fixed by frame 1:** a run whose frame 1 has a cell keeps a cell on every frame (a later frame with
  none is an error naming it); a run whose frame 1 has none uses frame 1's made-up box throughout (§3.1), and a cell that
  appears later is ignored with a note.

Far atoms stay in the table (§3.8). Refs, label files and displacement files always name atoms by `atom`.

### 1.2 Made by: read = open, scan, cut, decode, normalize

Reading is one action with five stages. Each stage's output is private to reading; only the trajectory leaves it.

```mermaid
flowchart LR
  FILE[("file")]
  BYTES[("byte source<br/>plain or gzip")]
  REFS[("frame refs<br/>+ canonical text")]
  BATCH[("batches")]
  RAW[("decoded frames<br/>flat arrays + conventions")]
  TRAJ[("structure / trajectory")]
  FILE -- open --> BYTES
  BYTES -- scan --> REFS
  REFS -- cut --> BATCH
  BATCH -- decode --> RAW
  RAW -- normalize --> TRAJ
```

**Open.** A file becomes a byte source: a plain file can be sliced at any offset; a gzip file (magic bytes, R5) can only be
streamed from its start, and its offsets are decompressed offsets. One BOM rule. Truncated gzip fails with one text.

**Scan** (built and in its final shape today, `web/src/scan/README.md`): the trajectory state machines, one line-driven
machine per format (extended XYZ, LAMMPS dump, XDATCAR; `machine.ts`, `driver.ts`), with Python twins and a differential
and split-invariance fuzzer. It decides the format by content first (R5) and single versus trajectory on its first push (or with lookahead until a
push decides),
emits frame refs `{number, start, end, timestep, header}` for complete frames only (a cut last frame dropped with a note;
a malformed frame an error at its deciding line), gives each frame a canonical text, and is resumable (the same refs for
any split of the bytes). **The head hands off:** the head read (format, frame 1, the refs so far, the scanner's cursor,
and for gzip the live stream) passes to the trajectory read as it is, so nothing is scanned or decompressed twice; a head
that reaches its size cap without deciding the format falls back to the name. Binary trajectories (XTC, TRR, DCD) are not
scanned: their reader indexes steps. A single structure is one frame.

**Cut.** Refs are grouped into batches by byte weight (4 MB); a batch never spans a change of governing header (columns,
atom count, cell form), so each batch has one header, small batches first so
frame 2 arrives early; a binary batch is a range of steps. A batch is the unit of decoding and of the compile's per-frame
part. Queues between stages are bounded (§1.5).

**Decode.** Decoders turn a batch into flat arrays and nothing else: per frame the cell and origin, pbc, the coordinates
**with their convention** (every coordinate triplet present, each fractional or Cartesian and wrapped, unwrapped or
unspecified when the format cannot say; image flags when present), the identity evidence (names and elements separately,
LAMMPS type labels and Masses comments, CIF occupancies),
and per atom what the file says (names, types, ids, residues, masses). A decoder makes no policy choice. Each backend is
one adapter: fastatoms (wasm on the page; the binding in Python), chemfiles (wasm on the page: PDB, GRO, TPR, XTC, TRR,
DCD), ASE (Python: the fallback). An adapter avoids a library object per frame and per-value crossings where its backend
has a batch call (fastatoms `readAll` to typed arrays); where it has none, the adapter states its per-frame cost.

**Normalize.** The normalizer applies gemmy's reading rules to decoded frames: the order by `source_id`, labels and
elements, the cell and origin, the made-up box, frame 1's identity and the same-atoms check (R16), unwrapped positions (§3.2), the
timestep. It is the only place those rules live. It takes batches in frame order and checks a batch frame by frame.

**Every stage keeps a valid prefix:** when scanning, decoding or normalizing fails at frame j, the frames before j land
and the failure names j and its stage.

### 1.3 Progressive

The head comes first: format, single versus trajectory, the atom table and frame 1. Then the scan runs ahead, decoders run
in parallel, and the normalizer appends frames in order, each append a new trajectory revision. A scan or decode error
stops reading; the frames before the failing frame stay and stay playable. **Before frame 1 can exist the read may need
input** (§7.1): a format choice, a LAMMPS type map, label elements, or a binary trajectory's topology file. The
paused read keeps its cursor, buffers and gzip stream and resumes from them, without scanning or decompressing again;
closing the prompt releases them.

### 1.4 Home

Open, scan and normalize are twins in Python and TS (the scanner held by its fixtures and fuzzer, the normalizer by the
reader-contract fixtures). Decoders are backends. Python reads one frame (the last complete frame of a multi-frame file,
as the CLI does today, read standalone: its own frame-1 cell policy and identity, no unwrap history); reading many frames in Python is not planned now (§10). The page reads progressively in workers.

### 1.5 Memory, windows and replay

The 1.1 GB dump measured about 3.9 GB peak in the browser, with 402 MiB of stored frames and 400 MB of pair trace: memory,
not time, is the limit. So:
- **The frame store is a window.** The session holds a budgeted window of frames (around the play head, plus what the
  compile is working on); frames outside it are dropped and read again from their refs on demand. Small runs fit whole. Readers reach frames only
  through a **lease** from the window, held through preparation, display and export; a published revision holds no
  frames and no handle to them, so eviction never changes what a revision says.
- **Checkpoints make replay exact.** Every C frames the read and the compile save their ordered state, keyed by the inputs they are valid for (image flags,
  molecule connectivity and fragments, open runs and gaps, edge-band state, hull state, candidate coverage); a replay for a
  seek or an edit restarts from the nearest checkpoint and gives the same result as the first pass. A gzip file replays by
  streaming from its start or a kept restart point, under the same budget.
- **Accounting is in bytes,** for everything resident: decoded batches in queues, worker and wasm buffers, refs, stored
  frames, candidates, run chunks, checkpoints, the revision on show and the one being built, and buffers pinned by the
  presenter or an export. The read runs ahead of the compile only while credit remains; a batch larger than the credit is
  split or read alone.
- **Compile state is bounded:** candidates and finished run chunks behind a checkpoint can be evicted and rebuilt by replay.
- **Budgets** (atoms, sidecars, images, frames, candidates) are explicit page limits with messages, carried forward from
  today's load budgets; they are enforced in the phase that changes each allocation.

## 2. Config and rules

### 2.1 The config holds choices only

The config (TOML or JSON, Python-valid, one schema in both languages) holds what the user chose: the cell window (periodic
axes, box, limits, eps, whole molecules), styles per label and per element, the scheme, materials the user defined, bond,
polyhedron and cluster rules the user wrote, detection settings, selection and highlight, labels and displacements,
motion tuning, the LAMMPS type map, and the input convention where a format cannot say it (§3.2). Presence is tracked: a
field the user did not set is absent, and export writes only present fields. Derived values (the scheme's auto choice, the
file's periodic axes, the kind defaults, built-in materials) are never stored. A label element the user picked is a
choice; one inferred from the label is not.

### 2.2 Detection

Detection derives bond, polyhedron and ring rules from the structure and the detection settings, with its own search reach
(covalent radii plus tolerance), independent of resolved rule cutoffs.
- **Enablement is a setting per kind, and it wins over list presence:** absent from the config, a kind is detected for a file
  opened alone and for a supplied config whose list of that kind is absent; a list present in a supplied config turns it
  off; an explicit setting overrides both.
- **Effective rules** = the user's rules plus the detected rules of the detected kinds, minus detected rules a user rule
  replaces (same canonical key, §2.3). Detection emits one rule per canonical key.
- **Promotion:** editing a detected rule writes it into the config as a user rule with that canonical key; it replaces the
  detected rule of that key only, and the kind stays detected. Its reset baseline is the detected value; undo removes the
  promoted row and the detected rule shows again. Clearing detection for a kind is a setting change.
- **Export writes detected rules out as user rules** of their kinds, plus the settings, so `gemmy compile` reads exactly the
  rules the page used (parity is promised for rules; derived styles are not exported). Python has no detection twin (§10).

### 2.3 Rules, resolved once

**Resolve** turns the effective rules into one rule book:
- **Rule identity:** in the session every rule has a stable id that survives edits, reordering and undo (`u1`, `u2`, ...
  for user rules; for detected rules a canonical content key: kind, match mode, names, and for polyhedra the ligand
  names). Positional ids (`bond:3`) appear only in serialized output (`scene.json`). Panel rows, folds, drafts and
  selections name rules by session id; an address names a rule by its canonical content key, which survives reopening.
- **Precedence, once:** a label rule, visible or hidden, takes the whole pair (bonds) or the whole center (polyhedra) from
  element rules; the pair's or center's rules are then the visible rules of the winning kind, in order. Several rules may
  name one pair or center.
- **Lookups by name:** the rules of a pair or a center; the drawing rule at a distance; cutoffs per named pair. Size grows
  with the rules, never with the square of the structure's names.
- **Precision:** windows are inclusive at both edges and compared in Float32 on both sides, so the twins agree at edges.

The rule book exists in Python and TS (a twin, small).

## 3. Geometry: periodicity, the window, placement and molecules

The rules that place atoms in space. The compile applies them on every frame; one frame and many follow the same rules.

### 3.1 Axes, cell and coordinates

- **Resolved periodic axes:** one flag triple per tab, the config's `cells.periodic` if present, else the file's pbc (raw
  pbc stays in the trajectory). A made-up box is open on all axes and cannot be made periodic. Every stage reads the
  resolved triple. A periodic axis repeats forever; an **open** axis has no images, no unwrapping, no folding, and no bonds or
  pulls across it.
- **One coordinate basis:** fractions of each frame's own cell, measured from that frame's origin. The window, folding and
  interpolation work in fractions; Cartesian limits are tested on the frame's Cartesian positions measured from its origin.
  A changing cell (NPT) changes the basis per frame; an atom keeps its place in the cell.
- **No cell:** Cartesian positions with no cell get a made-up box around frame 1's atoms with 2 A on every side, the same
  for every frame (§1.1). Fractional positions with an all-zero cell are refused.

### 3.2 Unwrapped positions: unwrapping is reading's job

An atom's **unwrapped position** `p(k)` is its position over frames, continuous across faces. The normalizer builds it from what the input
gives, per periodic axis, and stores it as wrapped fraction plus image flag (§1.1). Open axes are always as read.

| The input gives | Examples | Unwrapped positions |
|---|---|---|
| Unwrapped positions | `xu yu zu`, `xsu ysu zsu` | taken as given (exact) |
| Wrapped positions with image flags | `x` + `ix iy iz`; a data file's flags | position plus flags times the cell (exact) |
| Wrapped positions | `x y z`, `xs ys zs`; POSCAR, CIF, XDATCAR, most extended XYZ | reconstructed: frame 1 as read, each step by the minimum image, molecule-aware (R17's forest from frame 1, independent of the config) |

- **Precedence when a frame has several:** exact forms first (unwrapped, then wrapped with flags), then wrapped.
- **Exact position first, resolved axes second:** the normalizer reconstructs each atom's source position from the chosen
  triplet and its flags, then stores it on the resolved axes; on an axis the config opens, the flags fold into the
  fraction, so the override never loses the exact position.
- **Frames that switch columns** (R3 lets each frame use its own): exact frames are anchors and are never moved; a run of
  wrapped frames between anchors is reconstructed from the anchor before it.
- **A format that cannot say** whether its positions are wrapped (extended XYZ) is read as wrapped unless the config's
  input convention says unwrapped.
- **The half-cell limit:** a reconstructed step is right only while each atom, and each frame-1 bonded pair's vector,
  moves less than half a cell. Where a bonded pair's vector jumps by about a cell between frames (the observable sign),
  the frame is named in a note. Exact input has no such limit.
- A single structure has one frame and nothing to unwrap.

### 3.3 The unwrapped basis

Every whole-cell shift in this section is measured on unwrapped positions (§3.2), never on the stored fractions, which are
storage only. An atom's **unwrapped position** `p(k)` on frame k is continuous across faces. Integer offsets between atoms,
between an image and its atom, and between a molecule's members are measured between unwrapped positions, so they change only
when chemistry changes (a bond forms or breaks), never because an atom crossed a face. A single structure's unwrapped positions are its
one frame as read.

### 3.4 Placement groups: atoms and molecules

- **Membership** is fixed on frame 1: each finite connected group of the bond rules in force (on frame 1's unwrapped positions,
  every qualifying edge and shift counted); for atoms no bond joins, the residues the file gives; else none. A group whose
  bond graph closes a loop with a nonzero total shift (self-image and parallel edges counted) is **infinite** (a network
  solid, a polymer through the box, a MOF framework) and is not a molecule: its atoms are placed one by one. Winding is
  evaluated on frame 1 and fixed for the run: a group that is finite on frame 1 stays a molecule (placed by its offsets)
  even if a later bond would close a winding loop.
- **A molecule's member offsets** are integer triples `o`: the whole cells along frame 1's bond-shift tree from the
  molecule's lowest atom (walked breadth-first, each step adding the edge's bond shift `S_AB`, §3.6). Frame 1's unwrapped
  positions of wrapped input may split a molecule across a face (`.95` and `.05`); `p + o` puts it back together
  (`.95` and `1.05`). The offsets are constant for the run (unwrapped positions are continuous), and the molecule's
  center is the mean of `p + o` over its members, so it never jumps.
- **Connectivity over time** is evaluated on intra-molecule edges only: a bond that forms between two molecules does not
  merge them; a residue group is always connected (its members are joined by membership, not by bonds).
- **Dissociation:** on a frame where a molecule's intra-molecule bond graph falls apart, each connected part becomes a
  **fragment** with id (molecule, lowest atom of the part) and is placed on its own, keeping its members' offsets
  (nothing jumps). Fragments rejoin when they bond again with a bond shift that agrees with their offsets; a bond that
  joins them across another image leaves them separate fragments. Splits and joins are debounced like bonds. This
  is per-run, ordered work (§4.2). An intact molecule larger than half the cell is unaffected.
- **Whole molecules** on: each molecule or fragment is a placement group; off: every atom is. Left out of the config: on
  for a molecule (no periodic axis, or the file has residues), off for a crystal.

### 3.5 The window and images

- **The window** is the display box, per axis a range `[lo, hi]` of cell fractions (`cells.box`), plus optional Cartesian
  limits. A periodic axis left out is [0, 1]; an open axis left out is uncut.
- **Images are keyed `(atom, n)`:** the atom drawn at `p(k) + n`, for an integer triple `n` (zero on open axes). For an atom
  placed alone, the images that exist on frame k are the `n` with `p(k) + n` inside the window. For a molecule member,
  `n` is the molecule's: the member is drawn at `p + o + n` (its offset, §3.4), so its image key is
  `(atom, n + o)`, and the molecule's images are the `n` with its center + `n` inside the window. Placed and pulled requests for the same `(atom, n)` are one image.
- **Edges:** an atom placed alone uses the inclusive window with `cells.eps`: in [0, 2] an atom at fraction 0 has the images 0, 1
  and 2 (it lies on three faces), on an edge four, on a corner eight. A molecule's center uses the half-open window
  `[lo, hi)`: once per period. A molecule's members are drawn at its `n` even where they stick out.
- **Folding:** as `p(k)` moves, image `n` leaves the window through one face and image `n - 1` (or `n + 1`) enters at the other;
  keys change exactly when the drawn image changes, and positions are never rewritten.
- **Edge band and smoothing, with spatial bounds first:** an image exists while its anchor is inside the window widened by a
  band `b` (fractions of the cell, `cells.eps` scaled by the motion hysteresis); it starts only inside the window itself.
  Debounce may fill a gap only for an image that stays inside the widened window, and may drop a short run only if another
  image of the unit exists on those frames: smoothing never shows an image beyond the band and never leaves a unit with no image
  in a window at least one period wide. Bounds are tested at sampled frames (§3.6 covers between them).
- **Narrow windows** (less than a period) may show no image of a unit on some frames: correct cutting.
- **Keep centered** (a trajectory): the reference is the largest molecule (ties by lowest atom; with no molecule, every
  atom), its center taken on unwrapped positions; if it dissociates, the largest fragment that holds its lowest atom (debounced,
  a documented single step). Each frame's translation moves that center to the target (the window's center on cut axes; on
  an uncut open axis the middle of the box, as today: phase 4 contract §3). It is per-run work, published in motion (§5.3) and used by placement
  and sampling alike. Left out: on for a molecule, off for a crystal.

### 3.6 Pulls, closing and between frames

- **The bond shift:** the neighbor search on wrapped fractions gives a pair A, B a whole-cell shift `S` (the bond vector
  is `f_B + S - f_A`). On the unwrapped basis the bond's shift is `S_AB = S + c_A - c_B` (`c` the image flags), so that
  `p_B + S_AB - p_A` is the same bond vector. A neighbor pulled from host image `(A, n)` is the image `(B, n + S_AB)`.
  `S_AB` is constant while the bond persists, because unwrapped positions are continuous.
- **What pulls:** `complete: ends` (default) pulls the far end one hop; `none` nothing; `polyhedra` one more hop for ligands.
  A polyhedron pulls its full ligand shell at its center image; `image_centers` builds polyhedra at a center's edge images.
  A strict selection suppresses pulls, as today. With whole molecules on, a pull brings the atom only.
- **Closing:** once a frame's images are known, every bond whose rule matches and whose two ends are images at `n` and
  `n + S_AB` is drawn, whatever its `complete`. A pulled image exists while what pulls it exists; a primitive that needs a
  image beyond the reach of pulls is left out on those frames (the ragged edge).
- **Between frames:** an image existing on frame k is drawn during the step from k to k + 1 at `p + n` with `p` interpolated
  linearly in the unwrapped basis; images that start on k + 1 appear at the boundary; an image leaving the window slides out during the
  step (it may pass the band between sampled frames) and the next image appears at k + 1. Bonds, shells and computed points
  are drawn between their endpoint images, which share the unwrapped basis, so they never stretch across the box. The
  keep-centered translation is interpolated linearly with the step.

### 3.7 The one-frame stage order

At one frame the compile keeps today's order, which the engine reproduces and the N = 1 tests pin (§9); its complete form
(cluster and shell resolution, arrow eligibility, the exact handling of `shell_of` and highlights) is pinned from today's
`compile/pipeline.ts` in phase 4's contract: wrap and snap →
images in the window → whole-molecule placement → Cartesian limits on the placed images → selection (`select`; a strict
selection suppresses pulls) → bonds and their pulls → polyhedra and their shells (`shell_of` and highlighted centers may
add images outside the window, as today) → displacement arrows (their corners are images) → closing bonds → visibility
(hidden atoms keep their images and lose their spheres; ghosts per highlight). A cluster centroid is a computed point of
its member images; an arrow's tip is its start image plus its vector.

### 3.8 Far atoms and outlines

- **Far atoms** are a search limit, not a renumbering: the neighbor search excludes atoms beyond its numerical reach (about
  1e6 cells or cutoffs out), measured on unwrapped positions rebased per batch, at the search cutoff in force (the rules' cutoff, or
  detection's reach). The mask is recomputed when that cutoff changes. An atom that becomes far only on a later frame is
  excluded on that frame with a note; the frame does not fail.
- **Outlines:** the scene carries the unit cell (`cell`, from the origin) and the window (`display_box`), always set; on an
  uncut open axis the window's outline spans the atoms' extent; the made-up box is marked, so the unit-cell outline starts hidden for it.

## 4. Compile (the one action from structure to scene)

### 4.1 What it decides

For each frame: the images (§3.4-3.5), which bonds join them and by which rule, which polyhedra and clusters form and their
ligand sets, the displacement arrows, and visibility; over the run: when each of those exists, as runs. At one frame it
follows the static stage order (§3.7).

### 4.2 Two parts

- **Per frame** (stateless, parallel, in the worker pool): raw inputs only: the candidate pairs within the named cutoffs
  (the neighbor search for the label and element pairs some rule names, at the cutoff widened to the largest tuning band),
  their distances and unwrapped-basis shifts, and each atom's unwrapped position. Nothing here depends on another frame.
- **Per run** (ordered, sliced over frames): everything history depends on: the drawing machine, molecule connectivity,
  fragments and rejoins, the keep-centered translation, image existence with the edge band, pulls and their dedup, ligand
  sets and epochs, hulls, assembly of keyed primitives.
- **Stages consume settled frames only.** Each per-run stage steps frame k only after the stage before it has settled k,
  so what a stage hands on is final: a later frame that fills a bond gap or rejoins a fragment changes nothing a later
  stage already consumed. The price is latency: each stage trails its input by at most its debounce. A stage reports what
  settled since its last report, including the settled prefix of a run still open (a bond present on every frame so far).

**The drawing machine decides when a bond or link is drawn** (built today, `motion-compile/connectivity.ts`, kept): each
pair and rule have their own state, so every matching rule draws (rules are additive, as in the one-frame compile;
corrected by the phase 4 contract, §1.1); per frame, a rule starts drawing a pair when its window holds the distance and
keeps drawing it while the distance stays inside its window widened by the hysteresis; independent links (polyhedra) are
held the same way. Hysteresis is causal. Debounce then fills gaps shorter than
m frames and drops runs shorter than m frames, in that order. The same form (state per item, a step per frame, runs out)
decides image existence, fragments, and ligand-set epochs.

**Polyhedron topology:** an epoch is a stretch of frames with one ligand set; `topology_locked` (the default today) keeps the
epoch's first hull; `topology_adaptive` starts a new hull within an epoch when the old faces become invalid.

At one frame the per-run part has nothing to smooth: a structure's compile is the per-frame part plus assembly.

### 4.3 Progressive, revisions and edits

- **Revisions:** each published scene / motion revision is immutable, with a **watermark** and a provisional tail.
  Each per-run stage reports its own frontier: the earliest frame that a later frame could still change (for debounce, the
  start of the earliest gap or run still shorter than m that touches the tail; for hysteresis, none; for fragments and image
  existence, the same as debounce; for epochs, the start of an open epoch's hull decision). Each stage's input frontier is the frontier of the stage before it; the
  watermark is the last stage's frontier, so it ends before the earliest of them (epochs included). End of file or a read failure flushes the tail at the last accepted frame.
- **Inputs and publication:** a revision carries its **inputs** (tab, read generation, hashes of the topology and tuning
  inputs: compatibility) apart from its **publication** (the job that made it, its sequence within the job, the frames
  it covers: identity and order). The session keeps one current job per kind and adopts a scene revision only from the
  current compile job, with matching inputs and a newer sequence; a result of a cancelled job is dropped even when undo
  has returned to the same inputs. A style revision carries the hash of the rule ids it resolves and shows with any scene
  revision of the same hash, so a paint edit never rejects a topology result still being built. A recompile has its own ordered catch-up cursor: it compiles the frames already read in order, then follows the
  read.
- **Edits, by the first item they touch:** normalization edits (periodic axes, the LAMMPS type map, label elements, the input
  convention) re-read; topology edits (rules and their structural fields: visibility, `complete`, `image_centers`, topology
  mode; windows; detection settings; selection; whole molecules; keep centered; atom visibility; displacements) recompile
  from frame 1 while the read goes on; tuning edits (hysteresis, debounce within the band) re-run the per-run part on kept
  candidates, where those cover the frames (§1.5); paint edits (colors, materials, radii, scheme) publish a style revision.
- **During a recompile** the previous revision stays on screen and playback stays inside its watermark; the replacement
  targets the play head at the time of the edit. When the replacement's watermark covers that head it is swapped in;
  if the replacement ends before it (a shorter run), the head is clamped to the replacement's last frame.

### 4.4 Home

The neighbor search: the page uses fastatoms (wasm); Python uses ASE's neighbor list, and the fastatoms binding when it
becomes a runtime dependency. The one-frame compile is a twin (Python compiles one frame, N = 1); a trajectory compile in
Python is not planned now (§10).

## 5. Scene / motion (the middle contract)

### 5.1 Images (points)

A point is an atom image `(atom, n)` (§3.5), or a computed point (a cluster's centroid, keyed by its cluster primitive). Keys
are stable as the scene grows and across recompiles that keep the atoms and shifts; no positional id names a point.

### 5.2 Primitives

Every primitive has an **instance key** (the images it is drawn at) and an **entity key** (its atoms, unwrapped-basis shifts and
rule), so selection follows chemistry across folds while drawing stays per image:
- **atom:** instance key = its image; entity key = its atom.
- **bond:** instance key = ((A, n), (B, n + S_AB), rule id); entity key = (A, B, S_AB, rule id), canonical: the smaller atom
  first, and for a self-image pair the shift whose first non-zero component is positive. `S_AB` is unwrapped-basis, so ordinary
  wraps do not change the entity key. A bond crossing a face of a [0, 1] window has two instances with one entity key.
- **polyhedron:** instance key = (center image, rule id, epoch occurrence, hull occurrence within the epoch); entity key = (center atom, rule id); `image_centers`
  gives one drawn polyhedron per center image.
- **cluster:** instance key = (rule id, member images); entity key = (rule id, member atoms with unwrapped-basis shifts normalized to
  the lowest member, rings in canonical cycle order).
- **displacement arrow:** instance key = (start image, its displacement request); entity key = its atom and request.

When a selected entity has several instances on a frame, the highlight goes to the image picked, else the image with the
smallest `n` (lexicographic).

### 5.3 Motion: a self-contained sampling interface

Motion is what every reader needs, with no access to the config or a file, and immutable once published:
- **Frames by lease:** motion holds no positions. A reader samples frame k with frames leased from the session's window
  (§1.5): k alone at an integer time, k and k + 1 between them. A lease keeps its frames resident until released, through
  preparation, display and export; a frame the window lacks is read again before the lease is granted.
- **Per frame, in motion:** the keep-centered translation, the cell and origin, and the display box, up to the watermark.
- **Image recipes:** an image `(atom, n)` = the atom's unwrapped position plus `n`, through the frame's transform (§3.1); a
  molecule member's image already carries its offset (`n + o`, §3.5); a computed point = the mean of its members.
- **Runs:** for every image and primitive, the frames it exists, as intervals.
- **Metadata for readers:** what the card, the panel and the exports need, from the same revision: per atom its label, element,
  `source_id`, residue; per frame its number, timestep and cell; per primitive its rule provenance; and the rule list with
  rules that draw nothing (the panel's authoring actions go to the session, not into motion).
- **Interpolation on unwrapped positions:** `p(k) + alpha * (p(k+1) - p(k))` in the unwrapped basis (from the stored values:
  `f(k) + c(k) + alpha * (f(k+1) - f(k) + c(k+1) - c(k))`), plus `n`, then through the interpolated cell (§3.1).

### 5.4 Revisions and settledness

Scene / motion is published as revisions (§4.3): a topology revision (images, primitives, runs, metadata) and a style revision
(the style table), each with its own version, both under the revision key (the tab, the read generation, and hashes of the topology, tuning and
paint inputs). The watermark and the sampleable
intervals bound what may be shown (§7.1). Renderers and the presenter read a revision, never a mutable scene.

### 5.5 Style table

Resolved from the config, keyed by what styles depend on (label, element, rule id): colors, radii, materials, opacity. A
paint edit publishes a new style revision only. Renderers regroup their internal resources (instance groups by material),
refresh bounds and picking, and exports read the new style revision, all without a recompile.

### 5.6 Serialized form

`scene.json` is a one-frame scene / motion, the **scene document**: what Python's one-frame compile returns, what the
page writes from a committed frame, and the shape the twins are compared on: the images with their actual positions (not recipes into a file), keyed
primitives with positional rule ids and their resolved materials (the style table stays an in-memory revision, not part of
the file: phase 4 contract §6.1), the cell, the source origin, the display box and the made-up-box marker, with one schema
version from one source for Python, the page and standalone TS tests. It stays the file Blender reads. A multi-frame form,
if added, is a normalized companion file of coordinate buffers, recipes and runs, never a reference to the source file.

## 6. Render (the action from scene to output)

- **Renderers read only scene / motion** (a revision, with leased frames): the page canvas, the PNG and traced SVG
  exports (video is future scope), and
  Blender. Camera, view and render settings are separate render inputs (the Blender render plan stays its own file). Each
  renderer keeps its internal state (meshes, instance slots, materials) to itself.
- **Drawing a frame:** the images and primitives whose runs contain the frame, at their sampled positions, with the style
  table's look. Whether a frame is drawn at all is the renderer's own control: the frame loop draws only when the view is
  dirty (`render/loop.ts`); the moving-quality machine picks the drawing level while the view or head moves
  (`render/moving-quality.ts`); the readout gate paces the frame number.
- **Picking returns a instance key;** the card and the readout describe its entity key at the shown frame.
- **Exports:** PNG captures the committed frame on the canvas; traced SVG samples the committed revision at the shown frame,
  never config-derived values.

### 6.1 The presenter decides when the scene and the numbers update

Between scene / motion and the page's renderers there is one sink, the presenter (built today, `ui/presenter.ts`; its
shape is kept). Each tick it takes one snapshot, `Shown` = { the topology and style revisions on show, `t` and from it
frame `k` and share `alpha`, playing, the selection }, and decides from it:
- **Points move** when the revisions, `k`, `alpha` or the drawing level changed; the highlight follows.
- **The frame number** goes through the readout gate: at most one change per 160 ms while playing (the label may lag the
  picture by up to that, by design), at once when paused, stepped, seeked or dragged.
- **The card** is described again only when what it shows changed, never while the slider is held.
- **A redraw** is requested when points moved, or when the selection, camera, style or drawing level changed.

What the end state adds:
- **A pure sink.** `present` reads derived inputs only and writes only to the page. Attaching motion, swapping a revision
  in, and resolving the selection on a new revision are explicit session steps before the tick, not tick side effects.
- **Sliceable preparation.** Frame preparation runs in chunks into a second set of instance buffers, committed with its
  revision, time, view and selection when complete; while playing, preparation that falls behind skips frames rather than
  queueing them.
- **Requested and committed frames.** The play head is the requested frame; the committed frame is what was last
  prepared and shown. Picking, the card and exports read the committed frame and its revision. FramePrep finishes once
  started unless a seek or an incompatible revision supersedes it, so continuous playback always commits.
- **One bound.** The head is bounded by the watermark and the sampleable intervals, the same bound the player bar and
  keyboard use; outside them playback holds (§7.1).
- **Per tab.** The presenter's state is held by the tab runtime beside the session (§7), one per tab.

## 7. The session (the page, on top)

One **TabSession** per open file owns: the source and its sidecars, the user inputs (format, type map, label elements,
topology), the trajectory (reading), the config with its revisions and undo, the rule book and its session rule ids,
scene / motion revisions (compiling), the selection, the view, the play head, and the panel's folds and drafts by rule
id. The **tab runtime** holds the session value beside what runs against it: the read and compile jobs, the frame window,
a paused read, and the presenter's state; the reducer turns events into a new session and effects, and the runtime runs
the effects and dispatches their outcomes back as events. Nothing about a tab lives elsewhere.

- **Undo** steps through config revisions; the config holds only choices, so a revision is the whole state the user made.
- **Selection** is a entity key (an atom, a bond, a polyhedron's center and rule) plus the image it was picked at.
  It follows its atom across folds: on a frame where the picked image does not exist, the highlight moves to another image of
  the same entity (§5.2); when none exists, the highlight disappears and the selection stays.
- **Saved:** the config (export), preferences in the browser, and in the address the source, the view and the selection
  (for sources that have an address: a URL, a gist, a gallery example; a dropped file has none).
- **Live reload** (`gemmy serve`) is a source update: it starts a read with its progress bar and retries a failed fetch.

### 7.1 State machines

**Read.**

```mermaid
stateDiagram-v2
  [*] --> Opening
  Opening --> NeedsInput: format, type map, label elements or topology needed
  NeedsInput --> Opening: the user answers
  Opening --> Structure: one frame
  Opening --> Reading: a trajectory; frame 1 normalized
  Opening --> Failed: unreadable
  Reading --> Reading: frames appended (a new trajectory revision)
  Reading --> Done: the scan ended and the last batch landed
  Reading --> Failed: an error at frame j (frames before j kept)
  Reading --> Stopped: tab closed, or a normalization edit
  Done --> Stopped: a normalization edit
  Structure --> Stopped: a normalization edit
  Stopped --> Opening: re-read
```

**Compile.**

```mermaid
stateDiagram-v2
  [*] --> FrameOne
  FrameOne --> Growing: frame 1 compiled
  Growing --> Growing: frames compiled (a new revision, watermark extended)
  Growing --> Settled: read Done or Failed, tail flushed
  Growing --> Retuning: tuning edit
  Settled --> Retuning: tuning edit
  Retuning --> Growing: still reading
  Retuning --> Settled: reading over
  FrameOne --> FrameOne: topology edit (new generation)
  Growing --> FrameOne: topology edit (new generation)
  Settled --> FrameOne: topology edit (new generation)
  Retuning --> FrameOne: topology edit (new generation)
  FrameOne --> CompileFailed: compile error
  Growing --> CompileFailed: compile error
  CompileFailed --> FrameOne: an edit
```

Paint edits never change the compile's state (a new style revision). A normalization edit stops the read and with it the
compile; both start again.

**Playback.**

```mermaid
stateDiagram-v2
  [*] --> Paused
  Paused --> Playing: play
  Playing --> Paused: pause, or the end in "once" mode
  Playing --> Holding: the head reaches the bound (watermark, sampled frames)
  Holding --> Playing: the bound moves past the head
  Holding --> Paused: pause, or the read ended at the head
```

The play head moves only by user events and the clock; a seek lands at most on the bound.

## 8. Homes

Every shared data shape is declared once: `web/src/model/` (layer 0, types plus the few functions that define what the
data means) and its Python twin `gemmy/model/` (stdlib frozen dataclasses). The code layers hold functions and import
their shapes from there (`docs/plans/data-model-interfaces.md` §0).

| Concept | Python | TS (page) | C++ (fastatoms) |
|---|---|---|---|
| decoders | fastatoms binding, ASE | fastatoms wasm, chemfiles | the parsers |
| scanner, normalizer | twin (one frame read) | twin | |
| config schema, presence | twin | twin | |
| config export | | page | |
| detection | none (export writes detected rules) | page | |
| rule book | twin | twin | |
| neighbor search | ASE (the fastatoms binding when a runtime dependency) | wasm | the search |
| compile, one frame | twin | twin | |
| compile, many frames | not planned now | page | |
| scene / motion contract | `model/scene_file.py` (the scene document), reader and writer | reader and writer | |
| style resolver | twin | twin | |
| progressive reading and compiling, memory windows | | page only | |
| renderers | Blender | canvas, exports | |
| session, panel, presenter, play head | | page only | |

Moving the scanner or normalizer into C++ is not planned: the TS scanner indexes at 561-605 MB/s and the unwrap costs
0.07 ms per frame, so the move buys nothing on the page. The page's gain is in decoding: batched `readAll` and a pool
took the 234 MB dump from 8.3 s to 1.0 s, and the 1.1 GB dump from 41.7 s to 3.3 s (archived measurements). Python's PDB,
GRO and binary reading stays as today (no chemfiles adapter; the R26 expected failures stand).

## 9. Tests that follow from the shape

- Goldens keyed by identity (image keys, instance keys, entity keys), not position.
- **N = 1 parity:** the engine at one frame equals the static compile's output for every fixture, both twins; Python and
  the page compare scene documents for the same frame read standalone (§1.4).
- **Frame k without history:** with smoothing off and the run's placement context shared, frame k of a trajectory compile
  equals a one-frame compile of frame k. History (hysteresis, debounce, epochs, molecule splits) is tested on its own.
- Python and TS compile the same one-frame scene from the same input; reader-contract fixtures per backend.
- Renderers are tested against scene / motion revisions only.
- **Memory and speed** are measured, not assumed: the 1.1 GB dump stays under its budget with the frame window, and load
  and scrub are reported per stage with peak memory on the desktop before any speed claim.

## 10. Decisions (owner, 2026-12-01, from both reviews)

1. **Refs** name the canonical `atom` everywhere; `source_id` is shown in the card, not typed in refs.
2. **Detection on the Python side:** export writes detected rules as user rules; no Python detection twin.
3. **Unwrapped input and image flags are taken as given** (§3.2); R2 and R3 change accordingly.
4. **Geometry:** every shift is measured on unwrapped positions (§3.3); molecule centers use the half-open window; a pull brings the
   atom only; dissociation follows connectivity (§3.4); selection follows its atom across folds (§7).
5. **Scope:** Python compiles one frame. A Python trajectory compile and moving the scanner or normalizer to C++ are not
   planned now.

## 11. Glossary

Each term is used in one sense across the end state, the transition plan and the interfaces.

- **atom** (`atom`, `AtomId`): a row of the atom table, 0-based; what refs, label files and every later item call an atom.
- **source id** (`sourceId`): the file's own id for an atom (LAMMPS id, PDB serial, extended XYZ id), shown, not typed in
  refs.
- **fractions, image flags** (`fractions`, `imageFlags`): how positions are stored: a fraction of the frame's cell, in
  [0, 1) on periodic axes, plus the stored whole-cell counts per periodic axis (as LAMMPS's `ix iy iz`).
- **bond shift** (`S_AB`): the whole cells from A's unwrapped position to B's image across a bond (§3.6).
- **unwrapped position** (`p(k)`): wrapped fraction plus image flags; continuous across faces. Every whole-cell shift is
  measured between unwrapped positions (the unwrapped basis).
- **lattice shift** (`n`, `AtomImage.shift`): the whole cells an image or a bond is translated by when drawn; never stored
  in frames (those are image flags).
- **member offset** (`o`): a molecule member's whole cells from its lowest atom along frame 1's bonds (§3.4).
- **image** (`AtomImage = (atom, n)`): a periodic image of an atom, drawn at `p(k) + n` with `n` a lattice shift; placed
  images come from the window, pulled images from pulls.
- **placement group** (`PlacementGroup`, `PlacementGroupId`): what placement moves as one: an atom alone, a molecule, or a fragment.
- **molecule, fragment, residue group:** a finite bonded group fixed on frame 1; a connected part of a molecule that came
  apart; a residue the file gives, joined by membership.
- **window:** the display box (`cells.box`) plus Cartesian limits.
- **instance key** (`InstanceKey`): which images a primitive is drawn at; **entity key** (`EntityKey`): what the
  primitive is (atoms, unwrapped-basis shifts, rule), independent of where it is drawn.
- **rule id** (`RuleId`): a session rule id (`u1`) or a detected rule's content key (`RuleKey`); positional ids only in
  `scene.json`.
- **revision** (`SceneMotionRevision`, `StyleRevision`; the read publishes a `Structure`): an immutable published value;
  **revision key** (`RevisionKey`): what a revision was made from, for adoption; **generation:** a counter per kind of
  work that drops stale results.
- **watermark:** the exclusive end of a revision's settled frames (frames before it are final); playback never passes it.
- **run:** an interval of frames during which an image or primitive exists.
- **resolved config** (`ResolvedConfig`): the user's config (`UserConfig`) with derived values filled in, never stored.

