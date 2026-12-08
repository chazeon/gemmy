# Phase 1 contract: the structure / trajectory (draft)

The contract commit of transition phase 1 (`docs/plans/data-model-transition.md` §2, 1a), written out before code. It
has two parts: the model types phase 1 adds to `web/src/model/` and `gemmy/model/`
(`docs/plans/data-model-interfaces.md` §1.2-1.3), and the reader-contract rules it changes or adds. Each amended rule
text below replaces the rule in `docs/plans/reader-contract.md` in the commit that makes the readers keep it (1b, 1c or
1d, named per rule), together with its `tests/fixtures/reader-contract` cases, so the contract never describes a reader
that does not exist. The geometry fixtures (`tests/fixtures/geometry/`, 0d) are phase 1's acceptance cases.

## 1. Model types (1a)

Land as real code with their Python twins and the twin test, read by nothing yet:
- `model/atoms.ts`: `AtomTable`, `ResidueRecord`, `Name`, `nameKey` (interfaces §1.2).
- `model/frames.ts`: `Cell`, `CellKind`, `FramePositions` (`fractions`, `imageFlags`), `Frame`, `unwrappedPosition`.
- `model/trajectory.ts`: `ReadNote`, `ReadFailure`, and `TypeMap`, `TypeCensus`, `TypePreset` moved from `structure/types.ts` and `ui/type-presets.ts` (their
  call sites updated in the same commit).
- Python: `gemmy/model/atoms.py`, `frames.py`, `trajectory.py` (frozen dataclasses; frames hold read-only numpy arrays,
  outer process only).

`InputConvention` and `NormalizationChoices` (config) land with them: `input.convention` is a new config key
(`"wrapped"` or `"unwrapped"`, for formats that cannot say), accepted by both schemas in 1a.

## 2. Rules changed or added

### R0 What a read gives (replaces the contract's opening paragraph; 1c)

Reading a structure or trajectory file gives an **atom table** and **frames** (end state §1.1). The atom table has, per
atom: `atom` (the canonical index: the row's place in frame 1, in file order; nothing is sorted), `source_id` (the file's own id as written, a name compared as text, or none), `label` (the style key), `element`, `residue` (or none) and the
LAMMPS `type` (or none). Each frame has its cell (lattice rows and origin), the file's pbc, its timestep (or none), and
per atom a fraction of the cell from its origin plus image flags. A structure is a trajectory of one frame.

### R2 Image flags are applied (changed; 1c; behavior change 2)

A data file's image flags (the three integers after an atom's coordinates) and a dump's `ix iy iz` columns are applied
on the periodic axes: an atom's exact position is its written position plus its flags times the cell. The read keeps
them as image flags beside the wrapped fraction (R0), so nothing is lost and nothing is folded.
Reason: flags are what the simulation knows about where an atom has been; ignoring them made a diffusing atom jump back
across the cell, and the compile then had to guess the image. The end state measures every shift on unwrapped positions
(§3.3), so the read must keep them exact.

### R3 Coordinate columns, per frame (changed; 1c)

For each frame, every complete triplet is read, and the position is taken from the first of: `xu yu zu`, `xsu ysu zsu`
(unwrapped, exact), then `x y z` with `ix iy iz`, `xs ys zs` with `ix iy iz` (wrapped with flags, exact), then `x y z`,
`xs ys zs` (wrapped: unwrapped by R17). Unscaled comes before scaled within each kind; scaled columns are fractions
already measured from the origin. Frames may differ in their columns and origins, and each frame uses its own; a change
of columns starts a new batch (end state §1.2).
Reason: exact forms carry the trajectory's real path; a wrapped form must be reconstructed, and reconstruction has the
half-cell limit (R17). The order is fixed so every reader picks the same triplet from a file that has several.

### R16 Same atoms in every frame (changed; 1c)

Every frame has the same number of atoms, with the same ids when frame 1 has them (each id unique within a frame), and,
where the format stores them per frame, the same names and types. Every frame's rows are placed by their ids against frame 1's (one lookup each, never a sort),
so a dump whose rows are shuffled between frames still lines up. A file without ids promises that its row order is the
identity. A frame that differs is an error naming that frame and what differs (the count, a duplicate or missing id,
the first atom whose name or type changed); the frames before it are kept (R-b). Periodic axes are no longer compared:
the resolved axes are one triple for the run (R25, end state §3.1).
An id is a name, not a number (owner, 2026-12-02): an integer, a word or a UUID, kept as the text the file writes and
compared as text, never parsed. So `7` and `007` are different ids, and no id is too large (the old 2^53 limit is gone).

### R17 Unwrapped positions (changed; 1c)

Exact frames (R3's unwrapped or flagged triplets) are anchors and are never moved. A run of wrapped frames is unwrapped
from the frame before it, as today: frame 1 as read when it is wrapped, and each later wrapped frame from the previous
frame's unwrapped coordinates, one molecule at a time (the molecule walk is unchanged). When a wrapped frame follows an
anchor, it is unwrapped from the anchor. A frame whose bonded pair's vector jumps by about a cell from the previous frame
is named in a `half-cell` note: the reconstruction may be wrong there; the read goes on.
The walk links frame 1's pairs by the default element windows and by the config's bond rules (the `rule-only-bond`
fixture), so placement's molecules (E§3.4) are never torn by the unwrap; on wrapped input a structural bond-rule edit is
therefore a normalization edit. Across a cell change (an NPT step, a LAMMPS tilt flip) a wrapped step is taken through
Cartesian in the new frame's cell, never as a minimum image of the scaled coordinates (the `box-flip` fixture).
Python reads one frame (R24) and unwraps nothing.

### R27 No cell (changed; 1c)

Decided (owner, 2026-12-01): the atoms keep the file's coordinates, and the box starts below them. The made-up box (the
atoms' extent with `NO_CELL_MARGIN` = 2 Å on every side, as today) has its corner, the atoms' minimum minus the margin
(negative for atoms near zero), recorded as the frame's cell origin, as R1 records a dump's `xlo ylo zlo`. Nothing is
moved. Positions are fractions from that origin, as for every file. Every later
frame uses frame 1's box (the cell kind is fixed by frame 1, R29), and an atom that walks out of it has a fraction
outside [0, 1] on that open axis, never wrapped.
Reason: today's "moved so the box starts at zero" is not a separate choice. The read's record had no origin, so every
file's positions were measured from its origin and the origin dropped (a dump with `xlo = -5` loses it the same way).
The frame now keeps its origin; whether shown coordinates add it back is one decision for every file, made in phase 4
(the output transform, transition §6a).

### R28 Far atoms stay (new; 1d; behavior changes 1 and 3)

Every atom of the file is in the atom table, however far it is. The neighbor search excludes atoms beyond its numerical
reach (end state §3.8) by a mask; refs, label files and displacement files name atoms by their canonical index (R0),
which never skips one. An atom that becomes far only on a later frame is excluded on that frame with a `far-atom` note;
the frame is kept.

### R29 The cell kind is fixed by frame 1 (new; 1c)

A run whose frame 1 has a cell keeps a cell on every frame: a later frame with none is an error naming it. A run whose
frame 1 has none uses frame 1's made-up box throughout (R27); a cell that appears on a later frame is ignored, with a
`cell-ignored` note.

### R30 Formats that cannot say whether they are wrapped (new; 1c)

An extended XYZ gives positions without saying whether they are wrapped. It is read as wrapped (R17), unless the config's
`input.convention` is `"unwrapped"`, in which case its positions are taken as unwrapped (exact anchors).

## 3. Behavior changes this phase names (transition §8)

- 1: refs name the canonical atom (R28, 1d).
- 2: unwrapped input and image flags are taken as given (R2, R3, 1c).
- 3: a late far atom is excluded with a note (R28, 1d).


## 4. Open for the owner

None for phase 1. Whether shown coordinates add the cell origin back (every file, not only cell-less ones) is decided
with phase 4's output transform.

## 5. The decoders (1b)

What today's backends give, measured on 2026-12-01 at release-2 `669e5da1`, decides the adapter contract:
- **fastatoms** (`readAll`, wasm and the Python binding) chooses one coordinate triplet itself (`x y z` first, as today's
  R3), exposes `ix iy iz` as an `image` array, orders the rows by ascending id, and gives ids as Float64 (exact only below
  2^53). It does not expose the other triplets of a row.
- **chemfiles** (PDB, GRO, TPR, XTC, TRR, DCD) gives Cartesian positions per step, the cell, and from the topology the
  names, elements and residues, in file order, with no ids beyond PDB serials and no flags.
- **ASE** (the Python fallback) gives one frame; its LAMMPS reading is gemmy's own (`readers/lammps_dump.py`).

### 5.1 The triplet is chosen before decoding, by the reading rules

Decoding every triplet would cost a second parse, and fastatoms keeps only one. So R3's precedence is applied to the batch
header, not to decoded values: `chooseTriplet(columns)` (in the normalizer's module, the one home of the reading rules)
picks the triplet and whether flags come with it, and the fastatoms adapter hides the other triplets by renaming their
names in the batch's `ITEM: ATOMS` header (rows untouched, so the cost is one line per frame). The batch header carries the
choice. A decoder still makes no policy choice: it reads what the header leaves.

`BatchHeader` (interfaces §2.1) therefore holds `triplet: CoordinateTriplet` (the chosen one) instead of every triplet
present, and `DecodedFrames.coords` is one array in that triplet's convention. Interfaces §2.1 is amended to match.

### 5.2 Ids as text

Superseded (owner, 2026-12-02): ids are the text the file writes (§2 R16), so there is no exact-integer form and no 2^53
case. A dump's ids are read from its text by column; fastatoms never sees the id column (it is hidden as `_id`, §6.1).
An extended XYZ's id column is taken as fastatoms gives it, as text. PDB serials are the text of columns 7-11 as written
(hybrid-36 kept as text).

### 5.3 What each adapter fills

| `DecodedFrames` field | fastatoms (text formats) | chemfiles (binary, PDB, GRO) | ASE (Python, one frame) |
|---|---|---|---|
| cell, origin, pbc per frame | yes (R1 origin from the dump's bounds) | yes (no cell: R27's box) | yes |
| `coords` in the chosen triplet | yes | Cartesian, wrapping unspecified | yes |
| `imageFlags` | when the chosen triplet takes flags | never | from `lammps_dump.py` when present |
| `ids` | the text as written (§5.2), file order | PDB serials as `sourceId`, file order | exact (Python ints) |
| `names` / `elements` per frame | labels per frame; elements from an element column | topology's, frame 1 only (binary steps carry none) | as read |
| `types`, `typeLabels`, `massComments` | dump and data types; type labels and Masses comments from the data-file rules | none | types; Masses comments (`lammps_data.py`) |
| `residues`, `residueOf` | none | yes | none |
| `occupancies` | CIF (R12) | none | CIF (R12) |
| `timesteps` | dump TIMESTEP | step times when the format has them | dump TIMESTEP |

A field an adapter cannot fill is null; the normalizer's rule for a null field is the same for every backend (no flags:
reconstruct; no ids: file order is the identity, R16).

Binary trajectories and multi-model PDB or GRO do not say whether they are wrapped: they are read as R30 says for an
extended XYZ (wrapped, unless `input.convention` says unwrapped).

### 5.4 Prefix and failure

`readAll` throws on the first frame it refuses. The adapter then decodes the batch's frames one at a time up to the
failing one, as today's reader does to name the frame, and returns the frames before it with the failure (`count`,
`failure`). A binary step that fails ends the batch the same way.

### 5.5 How 1b and 1c land: one track per language, one switch

An adapter has no consumer until the normalizer exists, and a converter from `DecodedFrames` back to today's
`BatchFrame` would be a compatibility layer (CLAUDE.md). So 1b and 1c are built together per language, side by side with
today's path and inactive, then switched in one commit per language:
1. `structure/read-types.ts` (the private types), `chooseTriplet`, and the cutter splitting at a header change (TS).
2. The fastatoms adapter and the chemfiles adapter (two tracks, disjoint files).
3. The TS normalizer (1c) over both adapters, held to the reader-contract and the geometry fixtures (`read` sections).
4. The switch commit: the coordinator reads through adapter and normalizer; today's batch reader, its identity
   comparison and the unwrap in the coordinator are deleted; the amended rules R0, R2, R3, R16, R17, R27, R29, R30 replace
   their old text in `reader-contract.md` with their fixtures. Behavior change 2 lands here.
5. The Python track (ASE and fastatoms-binding adapters plus the one-frame normalizer), switched the same way.
6. The head handoff and the paused read (`PausedRead`), on the TS side.
7. 1d (full atom indices everywhere) after both switches.

### 5.6 What the adapters found (2026-12-01, the fastatoms and chemfiles adapters, inactive)

- **Origin:** neither backend gives one. fastatoms subtracts R1's origin from the positions (its Cartesian and fractional
  positions are measured from the origin); the adapter computes the origin from a dump's BOX BOUNDS with R1's formula, and
  from a general triclinic box's origin row. chemfiles gives none: zero.
- **Ids:** fastatoms orders rows by exact id (a Float64 tie at 2^53 still sorts correctly), but its Float64 output merges
  ids at or above 2^53, so those come from the text (§5.2). chemfiles does not expose PDB serials; the adapter parses
  columns 7-11.
- **Timesteps:** TRR gives exact steps; XTC only when the file sets `simulation_step`; DCD, PDB and GRO give none.
- **The decoder interface** changed to a decoder made once per read (`createDecoder(setup)`), returning one result per
  header run, with `decodeWhole` for files read whole (interfaces §2.1). A batch carries its payload's file offset and a
  governing header from outside its span.
- **Left for the normalizer track:** LAMMPS data files (type labels, Masses comments: today's data-file rules) go through
  `decodeWhole` in 1c; CIF gets its triplet from `tripletOfFormat` (fractional, wrapped).
- **To change with the normalizer (1c):** `decode` returns `{runs, failure}` (interfaces §2.1, revised after the
  adapters): today the adapter attaches a failure to the previous run's frames, so a failing first run returns nothing.
  The type-choice type moves to `model/` when the normalizer needs it there.

## 6. The TS normalizer (1c, 2026-12-02)

The rules of §2 in one place, over both adapters, inactive until the switch commit (§5.5 step 4). Home:
`web/src/structure/normalize/`, layer 2, one file per concept. Each file is held to the geometry fixtures' `read`
sections and, where today's reader reads the same file, to a differential test against today's path (same labels,
elements, ids and Cartesian positions), so the switch changes only what §3 names.

### 6.1 Ids: one hashmap (R16)

Identity, in one line (owner, 2026-12-02): whatever the file names an atom by (a row position, an integer, a word, a
UUID) is only a key; one lookup turns it into the internal `AtomId`, an offset into frame 1's rows, and everything after
the read uses that offset. The file's id stays in the atom table for display and for the lookup, nothing else.

Owner, 2026-12-02: atoms are placed by a dictionary, never by a sort per frame. `ids.ts`:
- Nothing is sorted (owner, 2026-12-02). Frame 1's rows, in file order, are the canonical order (R0); frame 1 builds
  `Map<id, AtomId>` from its ids to its rows.
- Every frame places each row by one lookup: `position[row] = map.get(id)`. Gapped ids (a dump of ids 101-200 of 200),
  shuffled rows and ids of any form (integers, words, UUIDs) take this one path; there is no dense-table or sorted-input
  case. Frame 1's rows are its atoms. A later frame first compares its ids with frame 1's in row order: the rows that match
  are placed as they are, and the lookup starts at the first that does not (most files write every frame in one order,
  §7.1). The decoder gives the ids as a `TextColumn` (structure/text-column.ts): where each id is in the batch's UTF-8 bytes,
  not a string per id. The head keeps frame 1's ids as a compact column too (`IdIndex.column`), so the comparison is byte
  for byte, and a string is made only for an id that is looked up or kept (frame 1's).
- A frame whose count differs, whose id is missing from the map, or which repeats an id fails R16, naming the frame and
  the first such id. A file without ids places row k at atom k.
- The key is the decoder's id as text (`string`), read from the dump's text by column. fastatoms keeps the rows in file order
  because the adapter hides the id column from it (renamed `_id`, as the unchosen triplets are); fastatoms' `order: false`
  (merged, 8030c3e) keeps file order too but still parses ids as integers, so the rename stays until fastatoms can keep a
  named column as text (`TODO(text-columns)`, docs/plans/upstream.md).

### 6.2 Positions (R2, R3, R27, R29, R30)

`positions.ts`, per frame of a run:
- Fractions from the triplet: scaled columns are fractions already; Cartesian columns (measured from the origin, as both
  adapters give them, §5.6) are multiplied by the inverse lattice.
- Exactness: an `unwrapped` triplet is exact; a wrapped triplet with image flags is exact after adding the flags on the
  file's periodic axes (R2); `unspecified` (extended XYZ) is exact only under `input.convention = "unwrapped"` (R30);
  everything else is wrapped and goes to the unwrap (6.3).
- No cell (R27): frame 1 with no volume gets the made-up box, `NO_CELL_MARGIN` around its atoms, its corner recorded as
  the cell origin (`made-up-box.ts boxAround`); positions are fractions in it, never moved. Every later frame uses it.
- R29: frame 1 with a cell, a later frame without one: a failure naming it. Frame 1 without one, a later frame with one:
  the cell is ignored, a `cell-ignored` note.
- Stored (`FramePositions`): on a periodic axis of the resolved triple, flag = floor(u) and fraction = u - floor(u); on
  an open axis, fraction = u and flag 0. u is the exact or unwrapped fraction.

### 6.3 Unwrap (R17)

`unwrap.ts`: a wrapped frame is unwrapped from the frame before it (an anchor or an unwrapped frame), molecule by
molecule along the forest, by today's step (`batch-frames.ts unwrapStep`, moved here at the switch). The previous
frame's unwrapped positions are first carried into the current cell through Cartesian: `(origin_prev + u_prev L_prev -
origin_cur) L_cur^-1`, so a tilt flip or an NPT step is never a minimum image of scaled coordinates (`box-flip`).
- The forest links frame 1's pairs by the default element windows and by the config's bond rules (`NormalizationChoices.
  bondRules`; a rule's `a`/`b` match an atom's label or element), so `rule-only-bond` stays whole.
- `half-cell` note: a frame where a forest link's vector steps by 0.25 of a cell or more on a periodic axis (after its
  minimum image) names the frame and the link's atoms; the read goes on. 0.25 is `HALF_CELL_WARNING`.

### 6.4 The atom table (R0, R8-R13)

`atom-table.ts`: frame 1's run gives the `AtomTable` in canonical order: `label` (the adapter's names, which already
carry the type map and species rules), `element` (the element column, else the label's element, else the type map's,
else `X`), `sourceId`, `type`, `residue`/`residues`. Acceptance: for every reader-contract fixture today's reader opens,
labels and elements equal today's `Structure`'s.

### 6.5 normalize.ts and the decoder's return

`normalize.ts`: `normalizationChoices(config)`, `normalizeHead(run, choices, name)` (frame 1's decoded run until the
head handoff of §5.5 step 6 exists), `normalizeBatch(...)` as interfaces §2.1. `decode` returns `{runs, failure}`
(interfaces §2.1, revised). A test runs every geometry fixture's `read` section through decode and normalize.

## 7. The TS switch (§5.5 step 4, 2026-12-02)

The trajectory read goes through decoder and normalizer; what it replaces is deleted in the same commit series.

- **Read path.** A read makes one decoder (`createDecoder`) and reads frame 1's run through `normalizeHead`. Each batch is
  `decode` then `normalizeBatch` with the carried state, in file order. A failure keeps the frames before it (R-b): the
  batch is no longer all or nothing, and the normalizer's text names the frame, so the error path's re-read of a single
  frame (`differenceOf`, `readFrameExact` for naming) goes.
- **Consumers stay until phase 4.** The bake, the store and the motion code read `TrajectoryFrame` (lattice and unwrapped
  Float64 fractions). At the store boundary a `Frame` is projected to it: lattice from the cell, fractions plus image
  flags. That projection is the consumer side's input and is deleted with it in phase 4 (transition §5); it is not a
  converter back into the old read. Frame 1's `Structure` for the compile is still `readStructure`'s (the atom-table
  differential holds the two equal); far atoms are still left out by `kept` until 1d.
- **Parse workers.** Pass 1 (candidates) decodes its batch and runs `normalizeBatch` from a null state (the batch's first
  frame taken as read), which is today's `batchUnwrapped`; the coordinator's whole-cell batch offset is unchanged. The
  head's `NormalizeContext` (atom table, id index, forest, cell kind, axes, convention) is posted to the workers once.
- **Deleted:** `trajectory/coordinator.ts` (`Coordinator`, `batchUnwrapped`), `structure/fastatoms-batch.ts`
  (`readFrameBatch`, `RawFrame`, `BatchFrame`, `BatchIdentity`), `structure/batch-frames.ts` (the identity check, the
  sort, `unwrapStep` moves into `normalize/unwrap.ts`), `trajectory/text-batch.ts decodeBatch`, `binary/steps.ts`'s
  RawFrame path (chemfiles frames come through the chemfiles adapter), and the tests of these, rewritten against the
  normalizer where they test a rule.
- **Rules.** R0, R2, R3, R16, R17, R27, R29, R30 replace their old text in `reader-contract.md`, with their
  `tests/fixtures/reader-contract` cases. Python is switched later (§5.5 step 5): where its reader differs from an amended
  rule until then, a strict xfail names the rule. Behavior change 2 lands here.

### 7.1 The switch landed (2026-12-02): findings and numbers

- Decisions (owner): nothing is sorted (frame 1's file order is the atom order); an id is a name kept as text and
  compared as text; the file's id is only a key, the internal identity is `AtomId` (§6.1). A multi-model PDB's CRYST1
  is the whole file's cell. fastatoms' `order` option merged (8030c3e) but cannot replace the `_id` rename while it parses
  ids as integers (`TODO(text-columns)`, upstream ledger).
- Load of the owner's 1.1 GB dump (8,192 atoms, 4,001 frames), median of 3, headless Chrome on the Mac:

  | | old build (same load) | first switch | 3018302f | in-order rows |
  |---|---|---|---|---|
  | read end | 5.96 s | 13.65-14.78 s | 6.42 s | 5.65 s |
  | bake shown | 8.65 s | 16.37-17.47 s | 9.15 s | 8.27 s |
  | peak RSS | 3.0-3.3 GB | 3.3-3.6 GB | 3.4-3.9 GB | 3.5-3.6 GB |

  Found by stage timing: the parse workers rebuilt every atom's name string per frame (about 27 ms per frame in Chrome),
  and every frame was normalized twice. Now later frames of a type-only dump decode lean, and the parse worker
  normalizes its batch while the read carries only each batch's first frame (whole-cell offset; a batch whose cell
  changed is re-requested plain). Also: the unwrap's carry is one affine map per frame, and a dump's text passes read
  only its ITEM: lines. The last 0.8 s was the ids: every frame looked up each row's id and copied its positions into place
  even when nothing moved (normalize 0.92 ms per frame in node). A frame whose ids are frame 1's in row order is now taken
  as it is (no lookup, no copy; normalize 0.34 ms per frame); the lookup starts at the first row out of order. Then the id
  words themselves (sliced from the text per frame): ids in place as strings gained nothing (V8 slices are cheap). The
  real copy was the text itself, §7.2.
- Open: peak RSS 0.3-0.6 GB higher
  (frames in flight; phase 5's window); the frames before a failure are published but the page still discards them on
  error (a UI follow-up, docs/ui.md); a bond-rule edit rebakes rather than re-reads until phase 3's edit classes; the
  plain re-request is a second path to revisit when phase 4 replaces `TrajectoryFrame`. Next: the Python track (§5.5
  step 5), then the head handoff and `PausedRead`, then 1d.

### 7.2 A dump batch is read as bytes (2026-12-02)

- Found: a dump batch went bytes -> canonical lines (`frameText`) -> a JS string -> string edits (`withoutIds`, the
  element column, `hideTriplets`) -> joined -> fastatoms, whose glue encodes the string back to UTF-8 in its heap. Those
  conversions were about 22% of a batch's decode. fastatoms' C++ only ever reads bytes, and `readAll` takes a
  `Uint8Array` (one copy into its heap, no string).
- Checked on every dump fixture: fastatoms reads the raw bytes the scanner's frames span the same as gemmy's canonical
  text (CRLF, a lone CR, blank lines, trailing blanks, a BOM). On the owner's dump, a raw range reads in 2.57 ms per frame,
  a copy with the header edit in 2.64 ms, today's decode 3.87 ms.
- Decision (owner): fastatoms stays as it is (ASE behavior); gemmy edits bytes. Two things fastatoms cannot take without
  an edit: an `id` column it would parse as integers (word and UUID ids throw), and an element column under a type map
  that leaves a type out (its symbol is read and may throw). `unwrap: true` would pick R3's triplet with no hiding, but it
  adds the image flags on every axis into the positions; R2 adds them on periodic axes only and the decoder hands
  coordinates and flags apart, so the triplets stay hidden and the decoder's output is unchanged.
- The edits are in place on the batch's own copy of its bytes and keep every length, so nothing shifts: a hidden ATOMS
  column (the id, the other triplets, the image flags under an unwrapped triplet) is renamed to its upper case (`id` ->
  `ID`, `xs` -> `XS`, `ix` -> `IX`; distinct, and fastatoms keeps them as columns it does not use); under a type map the
  element column's words become `X` padded with blanks. `TODO(text-columns)`: the id edit goes if fastatoms ever leaves
  `id` alone.
- gemmy's own reads beside fastatoms read the same bytes: the frame and header cuts (`ITEM:` lines), the BOX BOUNDS origin
  (a few bytes decoded), the element and type columns where a frame's names are needed, and the ids as a `TextColumn`.
  Module: `structure/dump-bytes.ts`. Other text formats keep the string path for now.
- Landed: `structure/dump-bytes.ts` (one `ITEM:` scan per batch, `frameItems`; each helper reads the frames' own items)
  and the dump path of `decode/fastatoms.ts` (one copy of the batch's range; lone CRs to LF in place; reads, then the
  in-place edits, then `readAll` on the bytes). The old string decoder and the new one give identical DecodedFrames on
  all 318 decodes of the dump fixtures (53 fixtures; no map, a full map, a partial map; lean and whole). A batch's lean
  decode: 3.81 -> 2.99 ms per frame in node. Load of the owner's dump, median of 3: read end 5.65 -> 5.60 s, bake 8.27 ->
  8.42 s, peak RSS 3.55 -> 2.70 GB (below the old build's 3.0-3.3 GB).
- Finding: the read is not bound by decode CPU (a quarter less decode left read end where it was). The scanner is not it
  either: it reads bytes already, and scans 200 MB of the dump in 212 ms in node (about 1.2 s for the file; fastatoms'
  wasm scanner takes 440 ms). Next lever: stage timing of the read in Chrome (file reads, the window of batches in
  flight, posting to the page).
- Checked for the other text trajectories (2026-12-02): on every extended XYZ and XDATCAR fixture gemmy's scanner and
  decoder accept (68 of 94; the rest are refused before any read), fastatoms reads the raw bytes of the batch (lone CRs
  to LF; a fixed-cell XDATCAR's header, then its configs) the same as the canonical text: positions, cells and labels.
  So those formats need no edit beyond the lone CRs (a blank XDATCAR title included); a VASP 4 header's species are read
  from its comment line as now. Built: every text batch is read from bytes (`batchBytesOf`: one copy of the batch's
  range, a fixed-cell XDATCAR's header first); extended XYZ and XDATCAR go through `decodeTextBatch` (lone CRs to LF,
  `readAll` on the bytes, the failing frame found by reading frames alone from bytes). The decoder before and after gives
  identical DecodedFrames on all 90 decodes of the extended XYZ and XDATCAR fixtures (whole, and cut into batches of two,
  a fixed-cell XDATCAR's later batches under their governing header) and on the 318 dump decodes. Single structures
  (POSCAR, CIF, LAMMPS data) keep the string path.
- The whole frame path is bytes (owner: the scan operates entirely on bytes; a frame is its byte range, with no
  frame-text or frame-bytes module). The scanner decides every line on its bytes (`scan/bytes.ts`); the scan contract
  reports byte ranges only (no canonical text); `readStructure` takes bytes (a multi-frame file's last complete frame is
  its byte range, a fixed-cell XDATCAR frame under its header; a dump's edits and ids through `dump-bytes.ts`); the
  trajectory head and the frame source pass frame 1's bytes. Deleted: `scan/frame-text.ts`, `structure/dump-items.ts`,
  `structure/decode/dump-text.ts`. Text is still made for whole single files (POSCAR, CIF, LAMMPS data: their
  preparation rules are text), the species rules of an extended XYZ or XDATCAR frame (string rules shared with Python),
  and PDB / GRO reads. The single read before and after agrees on 1804 of 1805 reads (every reader-named fixture as
  plain, CRLF, lone CR, BOM and blank-line variants, LAMMPS with page and config maps); the one difference is a fastatoms
  error's line number for a dump with blank lines inside a frame, which now counts those lines, as the batch decoder
  does (accepted: the number is the line in the frame as written).
- Reviews (2026-12-02): a Sonnet readability review and a Codex review of the byte path. Codex reproduced four
  regressions the fixtures missed (a blank line in BOX BOUNDS, `ITEM:ATOMS` with no space, bytes the scanner leaves
  between frames, a leading U+FEFF in an id), fixed with tests in d79158ff; both reviews' structure findings (split
  decoder, one read-or-narrow function, one word scanner, the id index from the byte column) are in the same commit.
- Load on the desktop (2026-12-02; synthetic dump, scripts/gen_bench_dump.py; trees alternated round by round in the check
  queue, pinned to cores 0-11; three or four rounds each). Read end and bake are flat across today's commits (0a889cd8
  6.63 s / 9.14 s; HEAD 6.68 s / 9.18 s; the Mac's 0.75 s gap was its load). Peak RSS rose 3.19 -> 3.50 GB at the
  bytes-only scanner (e65ee11c, read end 6.63 -> 6.70 s there), then about 3.56-3.57 GB after. Not retention: in node the
  scanner holds 4 MB of buffers after 400 MB either way, and scans the whole file as fast (1.17 s). Traced
  (2026-12-02): the extra memory is transient, built during the read and gone at read end (both builds settle at
  2.44 GB; timeline, GEMMY_BENCH_TIMELINE=1); five seconds into the read the page and the motion workers hold the same
  JS heaps and buffers in both builds (page buffers 385 MB, motion workers about 400 MB), and in node the scanner makes no
  garbage either way (2 and 4 scavenges over 400 MB). Capping the parse workers is not a fix: 27 (uncapped, the desktop's
  cores less one) 7.05 s / 3.30 GB, 8 workers 7.42 s / 3.47 GB, 4 workers 9.83 s / 2.93 GB, so the parse is on the
  read's critical path below about 27 workers and memory does not follow the worker count. The peak is the read's pacing:
  frames in flight without backpressure, which is phase 5c's (the frame window and backpressure); nothing to change in
  phase 1.


## 8. The head handoff and the paused read (§5.5 step 6; owner, 2026-12-02)

Found (code reading): frame 1 is decoded four times (the page's `readStructure`; the frame source's `compiled()` again,
only for the ids guard; `read-job` `openHead`; batch 0 again, skipped by `normalizeBatch`), and the file is scanned, and
a gzip file inflated, twice from byte 0. Frame 1 has two rule sets (`readStructure`'s `with*` label rules beside the
decoder and the atom table), kept in step only by `firstOrderMismatch` (count and ids). `Decoder.decodeWhole` has callers
only in tests.

Decided: the handoff is de-duplication only, with no behavior change. The compile folds every site into [0, 1) on
periodic axes (`compile/sites` wrapSites / wrap_sites), so the drawn frame 1 is the same whichever coordinate columns a
file gives (`x`, `xu`, `x` with flags): exact positions matter to motion only, which the normalizer owns.
- Frame 1 is read once, on the page (it scans the head, owns the prompts and the load progress), decoded in the compile
  bundle so viewer.js never imports fastatoms: `structure/head.ts` `readHead(source, name, answers, makeDecoder) ->
  HeadResult | PausedRead`, the decoder injected (amends interfaces §2.1). `HeadResult.first` is a `DecodedRun`
  (`decode` of frame 1's batch for a multi-frame row, `decodeWhole` for a whole single file: POSCAR, CIF, LAMMPS data).
- The compile's Structure is built from that run (atom table, cell, fractions), not by `readStructure`; type prompts come
  from the run, with the card texts kept.
- The handoff to the motion worker is plain data: the decode setup, frame 1's run, the refs so far and the scan cursor
  (`createScanner(name, cursor)` becomes production); a gzip file's worker re-inflates and skips the head (a live stream
  cannot cross threads). The worker normalizes the passed head and starts batch 0 at frame 2.
- `PausedRead` is page-side, owned by the loader until phase 3: it keeps the scanner, the head's bytes and the refs; a
  format answer re-pushes the kept bytes, a type answer decodes frame 1 again with the map; the file is not read again.
- Deleted: `readStructure` and its rules (`structure/fastatoms.ts` keeps `initStructureReader`), `lammps-dump.ts`,
  `normalize/compile-order.ts` and the guard, `ui/trajectory-head.ts` (moved into `head.ts`), the compiler entry's
  `readStructure`. Contract commits: interfaces §2.1 (`readHead`, `HeadHandoff`); `DecodedFrames.partial` (a CIF's partial
  sites with occupants, for the partial note).
- Checks: a head differential (every fixture, its line-ending variants, with and without maps: old `readStructure`
  against the head's Structure, after the compile's fold) shows no difference; tests count reads, pushes and decodes.
- Chemfiles heads (PDB, GRO, TPR, binary) stay worker-produced; a follow-up after the switch.
- Order: after 1d's cutover (§9), which also edits the page's load path.

### 8.1 The head reader built (2026-12-03): findings and decisions

`structure/head.ts` was built beside today's path (step 6a) with a differential over 241 fixtures x LF/CRLF/CR x with and
without maps (1,049 reads compared; frame 1 decoded once in every one). Decisions on what it found:
- The head uses the normalizer, not its own copy of the rules: `normalize.ts` imported `neighbors.ts` (fastatoms) only for
  a default argument, so the default goes and every caller passes its `NeighborSourceMaker`; the head takes one injected
  set of readers (decoder factory, fastatoms' content guess, neighbor source), as it takes the decoder.
- Two accepted differences, behavior changes this step names: (a) a dump whose `x` with flags and `xsu` disagree
  (fixture R3-dump-xsu-over-flagged) draws frame 1 from R3's triplet (`xsu`), as motion already does, so the static frame
  and the trajectory now agree; (b) a file whose frame 2 is broken shows frame 1 instead of refusing (U-R4's CR variants).
- Parity the head must reach before the switch: the content guess (R5-gzip-by-magic), the R13 mass-only and
  masses-disagree type naming and census, the type prompt as a `PausedRead` kind (a type answer decodes frame 1 again with
  the map), the 4 MB head budget and 64 MB first-frame cap, the strict config-map checks, and CIF partial sites.

### 8.2 The switch (6b, 2026-12-03): decisions

- The page reads a dropped file with `readHead` (through the compile bundle's `readHead`, which passes fastatoms' readers).
  `readStructure` and its rules are deleted; `ui/trajectory-head.ts` is deleted (`TrajectoryRequest` moved to
  `trajectory-load.ts`, the head's format guess to `structure/format-guess.ts`, since `head.ts` would pass ~400 lines). The
  byte-size rule for a whole file is `cappedSource` (scene/read.ts); `MEGABYTE` is one constant, in `bytes/source.ts`.
- `head.ts`'s budget doubles while the read has passed it, as the page's former head read did: a first frame past the cap
  that is the whole of a small file is still judged before the file's end (found by the head test, frame-heads.test.ts).
- The worker (`TextFrameSource.compiled`) reads frame 1 through `readHead` on its bytes, as it read it through `readStructure`
  before. The page's data handoff (6c) removes that read; `firstOrderMismatch` and `normalize/compile-order.ts` stay until then.
- The element of a dump atom whose element column is the dummy X takes the element its mass names (R13 step 3). The old
  single read did this in its own describe(); the head's normalizer now does it for every read, including trajectories.
- The head's snapshot (`web/test/fixtures/head-snapshot.json`, 1566 entries) is a digest of `readHead`'s own output for every
  fixture x line ending x map, written from the differential before `readStructure` was deleted (the two named behavior
  changes are in it, and the differential's agreement with the old reader was checked then).
- Test support: `test/support/read.ts`'s `readStructure` keeps the single read's rule (a multi-frame file's last complete
  frame, R4) on top of `readHead`, so the reader contract's expectations are unchanged.
- Not run here: the browser specs (web/e2e). The specs at risk are the format and types cards (`drops.spec.ts`,
  `format.spec.ts`, `pdb.spec.ts`), the load progress (`load-progress.spec.ts`) and the trajectory/binary specs, whose
  frame 1 is now read by `readHead`.

## 9. Full atom indices, far atoms by mask (1d; owner, 2026-12-02; landed)

Every atom of the file stays in the atom table and in every frame; nothing is renumbered, so refs, label files and
displacement files name the file's atom index (R0; behavior change 1). Far atoms are excluded from the neighbor search by
a mask (R28):
- `FarMask { cutoff; atoms: Int32Array }` (sorted canonical ids; model/atoms.ts, Python twin in model/atoms.py), from
  `NeighborSource.far(cutoff)` (structure/neighbors.ts, memoized per cutoff), replacing the kept list.
- The basis is the frame's folded positions: wrapped into [0, 1) on periodic axes (as the compile draws them), exact on
  open axes. So on a periodic axis nothing is far (an atom 10^7 cells out folds into the cell and is drawn); only open
  axes, or a file with no cell, have far atoms. Deterministic across batches (no flags read).
- Zero cutoff: no search, an empty mask, every atom drawn (as today).
- A frame-1 far atom has no site: not drawn, centered, labeled or displaced; a ref, `select.indices` or `shell_of`
  naming it is an error ("atom N is far outside the cell and not drawn"); its table and frame rows stay.
- A later-frame far atom is left out of that frame's pair search only (still drawn at its position, its bonds end
  there), with one `far-atom` note per atom (behavior change 3).
- The panel counts every atom.
- Order: contract (docs, the `far-atoms` and `geometry/far-atom-late` fixtures, strict xfails); late far atoms in the
  bake (TS, independent of the kept list); the cutover in one commit (compile seam, trajectory and motion, ui: three
  file sets); the Python twin; docs. First check: whether fastatoms' `neighborListBatch` refuses or skips a far atom.
- Landed (1d cutover): the kept list, `keptAtoms`, `pickAtoms` and the page's pre-trim are gone; the structure, the frames
  and the parse pool carry every atom. `NeighborSource.neighbors(cutoff)` searches the folded positions of the non-far atoms
  and returns pairs in file indices (cell offsets of the unfolded positions: `S + wrap(i) - wrap(j)`). A frame-1 far atom is
  left out of the bake because it has no site and so no kind; the read's late-far notes skip atoms already far on frame 1
  (`TrajectoryRead.farSeen`) and reach the page in the "done" message (`DoneMessage.notes`), which shows one warning
  (docs/ui.md). Python: `far_mask(atoms, cutoff)` (compile/far_atoms.py), `build_sites` and `build_neighbor_graph` skip the
  masked atoms, `FileAtoms` (selection.py) carries the file's atom count and the mask to the errors. The far note leads the
  compile's warnings in both compilers (`compileStructure`, `compile_structure`); the page adds its own at load.

### 8.3 The handoff (6c, 2026-12-03): decisions

- The page's head hands the worker plain data (`structure/head.ts` `HeadHandoff`, built by `handoffOf`): the decode setup, frame
  1's run (decoded once, on the page), the refs the head found (frame 1 first), the scanner's cursor and `rewind`. The request
  carries it as `TrajectoryRequest.head` and the open message as `OpenRequest.head`; a binary file has none.
- The worker never scans the head or decodes frame 1: `TextFrameSource` resumes the scanner at the cursor (`createScanner(name,
  cursor)`), its first batch is frame 2 (index 1), and frame 1 leads the first batch's frames (the normalized frame, taken once).
  A batch that holds frame 1 (a binary file's) keeps the frame it has. A file of one frame has no batch, so its frame goes out alone.
- A gzip file is inflated from its start; its bytes before the cursor are skipped, and the bytes from `rewind` on are kept in the
  window. `rewind` is the least of the cursor, the open or pending frame's start, the starts of the frames after frame 1 and every
  governing header the head found (`resumePoint` in scan/driver.ts). Before any batch is cut, the stream is read up to the cursor.
- Deleted (no caller): `frameOneAtoms`, `TextFrameSource.compiled`, `firstOrderMismatch`, `normalize/compile-order.ts` (staged
  deletion), the order guard in the read job, and `Head.compile`. `Decoder.decodeWhole` stays: the head decodes whole files with it.
- Found on the way: a head whose chunk held a later frame's error lost frame 1's ref, so the head refused a file whose frame 2 is
  broken (phase-1 contract §8.1 (b) says it shows frame 1). A throwing push is now replayed line by line from the cursor before
  it (`scanLines`), and an error after two frames is the read's, not the head's. The head snapshot changed in 50 entries, all
  from "threw" (frame 2 broken) to the frame-1 digest; whole and 1 KB reads agree everywhere.
- R4 reads frame 1 (reader-contract.md), for the page and for the Python readers (the owner's decision below).
- Checks: `test/trajectory-handoff.test.ts` (per dump, extxyz and gzip dump: the page scans from 0 once, the worker's scanner is
  fed from the cursor to the end, frame 1 is decoded once in all, batch 0 is at index 1, and the posted frames equal
  `test/fixtures/trajectory-frames.json`, written from the read before this change).
- Owner's decision (a), 2026-12-03: one R4 for both readers. A single read of a multi-frame file gives frame 1 in Python too:
  `scan/driver.py` `first_complete_frame` (was `last_complete_frame`), `lammps_dump.first_dump_frame`, `extxyz.first_frame`,
  `xdatcar.first_frame_as_poscar`, and the ASE and fastatoms backends on them. The reader-contract expectations for the
  multi-frame cases are frame 1's, checked against the fastatoms binding and the page. Where frame 1 is itself an error (no
  species column, no atoms), the expectation is that error. A frame-1 title gap (R21) stays an expected failure.
