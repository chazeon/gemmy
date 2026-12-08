# Read

The read turns a trajectory file into model frames in the viewer: which stage runs where, how the scanner finds frames in the
bytes, how the bytes are cut and decoded, and how each frame is normalized. The one-page map of the code is
[architecture](../architecture.md). The scanner's full grammar is in [the scanner spec](../../web/src/read/scan/README.md),
which this page does not repeat. Single-structure reads are in [Single reads](#single-structure-reads).

This page covers text trajectories (LAMMPS dump, extended XYZ, XDATCAR). Binary trajectories (XTC, TRR, DCD) use the
same read through `BinaryFrameSource`, with frames counted by the reader and decoded by chemfiles; [Batches and the byte path](#byte-path) notes where
they differ.

## Stages and threads

A read has six stages. Each runs in one of three places: the page, the motion worker, or a parse worker that the motion
worker starts.

| Stage | What it does | Runs in | Code |
|---|---|---|---|
| open | Finds frame 1, uses the page's decoded text frame 1 or decodes binary frame 1, normalizes it, and builds the context every later frame is held to | motion worker | [`build/trajectory/frame-source.ts`](../../web/src/build/trajectory/frame-source.ts) (`open`), [`build/trajectory/read-job.ts`](../../web/src/build/trajectory/read-job.ts) (`openHead`) |
| scan | Pushes the file's bytes through the scanner and gets `FrameRef`s back, in file order | motion worker | [`read/scan/driver.ts`](../../web/src/read/scan/driver.ts) |
| cut | Groups refs into batches of about 4 MB, ramped from a small first batch | motion worker | `read-job.ts` (`add`, `cut`), `batch-size.ts` |
| decode | Reads a batch's bytes with fastatoms (`readAll`) into flat arrays | parse worker, or the motion worker when there is none | [`read/structure/decode/`](../../web/src/read/structure/decode) |
| normalize | Places ids, fixes positions and unwraps each frame, batch by batch | parse worker (a whole batch), then the read (the carry) | [`read/structure/normalize/`](../../web/src/read/structure/normalize), [`read/structure/normalize/normalize.ts`](../../web/src/read/structure/normalize/normalize.ts) (the batch entries) |
| publish | Delivers ordered native frames to the run driver, which sends packed drawing frames to the page and feeds the run compile | motion worker | `read-job.ts` (`applyNative`), [`build/motion/run-driver.ts`](../../web/src/build/motion/run-driver.ts) (`frames`) |

```mermaid
flowchart TD
  page["Page (app/tab/trajectory-load.ts, view/scene/motion-client.ts)"]
  file[("File: Blob, or a gzip stream")]
  subgraph motion ["Motion worker (build/motion/entry.ts)"]
    src["TextFrameSource or BinaryFrameSource"]
    scan["Scanner: read/scan/driver.ts pushes bytes"]
    cut["TrajectoryRead cuts batches (add, cut)"]
    head["Frame 1: decode (binary) and normalizeHead"]
    apply["applyOldest: carryNativeBatch or normalizeDecodedNative, then applyNative"]
    run["RunRead and RunDriver (build/motion/run-read.ts, run-driver.ts)"]
  end
  subgraph parse ["Parse workers (build/motion/pool.ts), or inline in the motion worker"]
    decode["batchBytesOf, decode (structure/decode)"]
    norm["normalizeIndependentNative and drawingFractions (build/motion/parse-batch.ts)"]
  end

  page -- "open" --> src
  file --> src
  src --> scan
  scan -- "FrameRef runs" --> cut
  src --> head
  cut -- "ParseRequest" --> decode
  decode --> norm
  norm -- "NativeReply or ParsedBatch" --> apply
  apply -- "NativeBatch" --> run
  run -- "run-frames-decoded, run-range" --> page
```

The page sends the read's `open` message ([`view/scene/motion-client.ts`](../../web/src/view/scene/motion-client.ts)). The motion worker does the rest: it opens the file,
scans it, and runs the pipeline. The parse workers are children of the motion worker (`pool.ts` starts them with `new Worker`), so a read
never touches the page's thread for decoding. The page shows its first frame from its own head read ([Single reads](#single-structure-reads)), and the
pipeline runs only for the frames the page plays.

## Worker budgets

On a page that can open trajectories, [the motion client](../../web/src/view/scene/motion-client.ts) starts the
coordinator and, when the core allowance permits, the first parser in parallel at page load. The first read takes
ownership of those workers.

The initial lane counts come from [the worker budget](../../web/src/build/motion/worker-budget.ts). Each pool starts
within its byte allowance and the browser's advertised core count minus one core for the page. The file's batch
count also limits the parse pool. Parsing and assembly have separate allowances so decode and exact compilation can
overlap.

[The lane tuner](../../web/src/build/motion/worker-rate.ts) measures frames produced per second. It tries one extra
lane at a time within the byte limit and keeps the lane only if throughput rises by at least 5%. A trial window
also needs at least 32 frames. Parsing uses 900 ms windows. Once reading ends, parser resources are released and
spare parser capacity can serve indexed search while exact assembly drains. The drain uses 500 ms windows. A
post-read edit sizes its replacement and focus work from the freed budget.

The coordinator bounds its prepared-row cache by bytes and feeds each lane in batches as it needs them. A lane
reserves delivery credit before it packs an exact piece. The page returns the credit after installation or failure.
The row cache and publication reservations bound work waiting between stages independently of the number of workers.

## Scanner state machines

What a machine is. The scanner is a set of machines, one per layout, that step through the file one line at a time.
A machine ([`read/scan/machine.ts`](../../web/src/read/scan/machine.ts)) has a start state, a `lookahead` (how many lines past the current one it needs before it
decides), and `step(state, scan)` (where `scan` holds `{ window, end, log }`), which returns the next state. Its state is plain data, so a scanner can be
stopped and resumed from a cursor. The driver ([`read/scan/driver.ts`](../../web/src/read/scan/driver.ts)) is the only place that knows the order of the phases:
it sniffs the format, then hands the lines to that layout's machine. The machines are `dump.ts`, `extxyz.ts` and
`xdatcar.ts`.

The line rule. [`read/scan/lines.ts`](../../web/src/read/scan/lines.ts) ends a line at LF, CRLF or a lone CR. A CR that is the last byte of a push waits for the
next byte, unless the push is final. The unterminated last line counts only at the final push. Each line is a reused
record in a ring of ten slots, so the scanner makes no object per line and no string at all: keywords, counts and reals
are matched on bytes ([`read/scan/bytes.ts`](../../web/src/read/scan/bytes.ts)).

Phases. The driver starts in `sniff`. It reads the first non-blank line and up to eight lines after it, and names the
layout (`sniff.ts`), or names none. A layout found moves the driver to `row`, with that machine's state. A file with no
multi-frame layout moves it to `none`, and the single-frame readers take the file.

How a frame becomes a `FrameRef`. [`read/scan/log.ts`](../../web/src/read/scan/log.ts) is the one place that opens, completes and cuts frames, for every
machine. A machine calls `begin(start)` when a frame opens and `finish({ end, timestep, header, disposition })` when it completes. An
extended XYZ frame may still grow by its VEC lines, so it is held as pending, and emitted when the next frame begins or
the file ends. A frame is emitted only when complete, as a `FrameRef` `{ number, start, end, timestep, header }` whose
offsets are file offsets: `start` is the first byte of its first line, and `end` is the exclusive byte offset of the last kept line. A qualifying unterminated line may complete the first frame.
A frame cut in the middle of the file is an error. A frame cut at the end of the file is dropped and sets
`ScanEnd.droppedTail`.

Decided on bytes only. The scanner decodes no text. A label, a title or a value is kept as its bytes, and the
frame's `start` and `end` are all a decoder needs to find it again. The refs of any split of the input equal the refs
of one push of the whole input, so the file can arrive in any chunking.

The LAMMPS dump machine. The states are the bodies of the blocks: `SKIP` (between blocks, and the body of TIME, UNITS
and any other block), `TS` (the TIMESTEP body), `NUM` (the NUMBER OF ATOMS body), `BOX` (the three BOUNDS lines) and
`ATOMS` (the rows). `dump.ts` has them as `DumpState`.

```mermaid
stateDiagram-v2
  [*] --> SKIP
  SKIP --> TS : ITEM TIMESTEP
  SKIP --> NUM : ITEM NUMBER OF ATOMS
  SKIP --> BOX : ITEM BOX BOUNDS
  SKIP --> ATOMS : ITEM ATOMS
  TS --> SKIP : integer line (step)
  NUM --> SKIP : integer line (count)
  BOX --> BOX : line 1 or 2 of 3
  BOX --> SKIP : line 3 of 3
  ATOMS --> ATOMS : row with every column
  ATOMS --> TS : ITEM TIMESTEP (next frame)
  ATOMS --> SKIP : other ITEM block
```

The table lists what the diagram leaves out. Error edges are not drawn.

| From | Line | Effect |
|---|---|---|
| an open frame | `ITEM:` line of `NUMBER OF ATOMS`, `BOX BOUNDS` or `ATOMS` already held by this frame | error (a second ITEM of that block) |
| an open frame | `ITEM: ATOMS` before the atom count | error |
| `ATOMS` | row with fewer fields | remembered as `short`; the next row decides it |
| `ATOMS` | row with more fields, or a row after the last declared one | error at once |
| `TS` or `NUM` | any other non-blank line | error (no number) |
| `BOX` | an `ITEM:` line before the third line | error |

`TIMESTEP` opens a frame when no frame is open, a step was already read, or atom rows began. `TIME` and `UNITS` also open a frame when no frame is open or atom rows began. Other blocks may repeat.

A frame is complete when it has its step, its count, all three box lines and its rows. The line that completes it emits it, and an unterminated last line completes only the first frame. The `ATOMS` rows take the row-skip path (`rows`), which consumes plain rows in one byte walk.

Extended XYZ and XDATCAR. Both have few states. Their rules are in the spec; the states are listed here.

| Layout | States | Main transitions |
|---|---|---|
| extended XYZ (`extxyz.ts`) | `COUNT` (waiting for an atom count, or VEC lines after a frame), `COMMENT` (the comment line: its `Properties` gives the columns), `ROWS` (the atom rows), `TAILCUT`, `BADPROPS` (a comment whose `Properties` cannot be read) | count, then comment, then rows; the last row completes the frame, which stays pending for up to three VEC lines before emission |
| XDATCAR (`xdatcar.ts`, lookahead 7) | `START` (a header is decided by `matchHeader` from the lines after it), `HEADER` (the lines of the header), `ROWS` (the atom rows), `AFTER` (between frames), `TAILCUT` | a header starts a frame; its configuration line starts the rows; the last row emits the frame |

## Byte path

Cutting. `TrajectoryRead.add` appends a ref to the batch being cut. The batch is cut when it reaches the size for its
place in the read, or when the governing header changes (`batch-size.ts`). The size grows from one sixteenth of 4 MB to
4 MB, so the first frames reach the page while the rest of the file is still being scanned. A cut builds the batch with
`batchOf`:

- A plain file's batch is a `Blob` range. The parse worker reads that range itself.
- A gzip file has no byte range to read again. Its bytes are copied out of the `Window` (`frame-source.ts`), which is
  then released up to the batch's end. A governing header that lies outside its frame's span was copied when the
  scanner found the frame (`take`), so a later release cannot drop it.

Copying spans. `batch-bytes.ts` (`batchBytesOf`) copies the batch's frame spans into one buffer, in file order. A run of
frames whose spans touch is copied once. Bytes between frames are not copied. A header that lies before the batch's
first span is copied in front (`lead`). Each frame's span is then a range in that buffer, and every edit below works on
that buffer.

Text edits. Before any read, every text batch has its lone CRs changed to LF in place (`loneCrsToLf`). The length
stays the same, so offsets hold. Then:

- LAMMPS dump (`read/structure/decode/dump.ts`, `dump-bytes.ts`). The edits are made after gemmy has read what it needs from the
  same bytes, in this order:
  1. `frameItems` finds every `ITEM:` line once per batch. A frame is its span from one `TIMESTEP` block to the next.
  2. `dumpRunsOf` groups consecutive frames with the same ATOMS columns and atom count into one run.
  3. For each run, gemmy reads the origins (`originIn`, from the BOX BOUNDS block), the ids (`columnIn`, a `TextColumn`:
     word positions in the same bytes, with no string per word) and element evidence (`elementsUnderMap`, before the element column is made neutral in step 5).
  4. `hideAtomsColumns` turns the header names of the columns that fastatoms must not read into upper case. These are the
     triplet's other columns, the image flags of an unwrapped triplet, and `id`. Upper case keeps the length, and the
     hidden names are not names fastatoms knows.
  5. Under a type map, `neutralizeColumn` turns the element column into `X` in every row. The type map decides the
     element.
  6. `readFrames` calls fastatoms' `readAll` on the run's bytes, and `runOf` packs the atoms into flat arrays.
- Extended XYZ and XDATCAR (`read/structure/decode/fastatoms.ts`, `decodeTextBatch`). No edit beyond the lone-CR pass. A VASP 4
  XDATCAR's species are read from the header text of its first frame. The batch goes to `readAll` as it is.

`readFrames` reads the whole batch in one call. If that call throws, it reads the frames one at a time to find the first
that fails. The valid prefix stays, and the failure names that frame. A frame whose atom count differs from the first
frame's also ends the prefix (`fill.ts`).

Binary trajectories. `BinaryFrameSource` counts the frames when it opens and gives each a `StepRef` with an equal
share of the file's bytes. A batch is a range of steps, and the chemfiles decoder reads those steps from the file itself
(`read/structure/decode/chemfiles.ts`). Nothing in this section's byte edits applies to them.

## Normalization

Normalization takes decoded frames and makes model frames: each atom is placed by its id, its position is fixed as
fractions of the cell, and its position is unwrapped so it does not jump across the cell between frames. The code is in
[`read/structure/normalize/`](../../web/src/read/structure/normalize), and the composing function is `normalize.ts`.

Frame 1 builds the context (`normalizeHead`). For text trajectories the page hands its decoded frame 1 to the motion worker; for binary trajectories the motion worker decodes frame 1 alone. Frame 1 fixes what every later frame is held to:

| Part | What it is | Module |
|---|---|---|
| id index | frame 1's ids in file order, as a map from id to atom and as bytes (`IdIndex`) | `ids.ts` |
| atom table | per atom: label, element, residue, type, source id (row k is atom k, nothing is sorted) | `atom-table.ts` |
| cell kind | the file's cell, or a box made up around the atoms when the file has none (`madeUpCell`) | `positions.ts` |
| periodic axes | the config's, else the file's; a made-up box is open on every axis | `normalize.ts` |
| unwrap forest | the molecules of frame 1 from the bond rules, with each atom's parent | [`read/structure/unwrap-forest.ts`](../../web/src/read/structure/unwrap-forest.ts) |

Frame 1 is taken as read, even when it is wrapped. The state after it is `{ last: frame1, lastExact: frame1 }`.

Later frames (`normalizeBatch`). A frame at or before the state's last frame is passed over, so a batch that holds
frame 1 is not normalized twice. Each other frame goes through these steps:

1. Check (`checkFrame`). The atom count must equal frame 1's. The ids are placed (`placeRows`): when the rows are in
   frame 1's order, each id is compared with frame 1's byte for byte and no row is looked up. Otherwise each row is
   looked up once. A name or type that changes for an atom is an error. The cell is kept as the file gives it, or the
   made-up box is kept with a note (R29).
2. Fractions (`movedFractions`). The coordinate triplet gives fractions of the cell (`sourceFractions`), and the rows
   are moved to their atoms. A made-up box shifts the Cartesian positions by the difference of origins.
3. Unwrap (`unwrapFrame`). A frame whose fractions are exact is an anchor (`isExact`): an unwrapped triplet, a wrapped
   one with image flags, or an extended XYZ under the unwrapped convention. An anchor is not moved. Any other frame is
   unwrapped against the frame before it. The previous frame is first carried into this frame's cell (`carriedInto`).
   Then `unwrapStep` moves each molecule, from its root, by whole cells, so each molecule's centre moves by less than half
   a cell. A bond whose vector changes by a quarter cell or more is named in a `half-cell` note.
4. Store (`storedPositions`). On a periodic axis, the fraction is kept in [0, 1), and the whole cells go to an image
   flag. On an open axis the fraction is kept as it is, and the flag is 0.

The parse worker normalizes a whole batch. A parse worker normalizes its batch from the batch's own first frame, as
read, with no state (`normalizeIndependentNative`). The read's unwrap of that same batch differs only by whole cells per atom, the
same for every frame in the batch, because an unwrap step is a minimum image. So the read does not unwrap the batch
again. It finds the cells instead (`carryNativeBatch`): it unwraps the batch's first frame against the frame before it,
takes the difference as whole cells per atom, and adds those cells to every frame's image flags. Exact batches stay anchored and can carry through a cell change. A wrapped batch uses a single whole-cell offset per atom when its cell is constant and matches the preceding frame. Mixed-exactness batches and batches that fail independent normalization take the ordered path (`normalizeDecodedNative`), which names the frame that fails.

Modules.

| Module | Holds |
|---|---|
| `ids.ts` | `idIndexOf`, `placeRows`: the id rule (R16), as text, never parsed |
| `positions.ts` | `cellOf`, `madeUpCell`, `cellRule` (R29), `sourceFractions`, `isExact`, `storedPositions` |
| `unwrap.ts` | `carriedInto`, `unwrapFrame`, `unwrapStep`: the R17 step |
| `atom-table.ts` | `atomTableOf`: labels and elements of frame 1 |
| `normalize.ts` | `normalizeHead`, `normalizeBatch`, `movedFractions`, `checkFrame` |
| [`read/structure/normalize/normalize.ts`](../../web/src/read/structure/normalize/normalize.ts) (the batch entries) | `normalizeIndependentNative` (the worker's), `carryNativeBatch` and `normalizeDecodedNative` (the read's) |

```mermaid
sequenceDiagram
  participant Page
  participant Motion as Motion worker
  participant Parse as Parse worker
  Page->>Motion: open (file, context, head, setup, read, cores, hold)
  Motion->>Motion: open source (text uses page head; binary decodes frame 1) and normalizeHead
  Motion->>Parse: start (decode setup, context)
  loop each batch of refs
    Motion->>Motion: cut batch, batchOf (ramped size)
    Motion->>Parse: parse request (refs and payload)
    Parse->>Parse: batchBytesOf, decode, normalizeIndependentNative, drawingFractions
    Parse-->>Motion: native reply, or parsed batch, or refused
    Motion->>Motion: carryNativeBatch adds whole cells, or normalizeDecodedNative
    Motion-->>Page: run-frames-decoded (DrawingPacket), progress
  end
  Motion-->>Page: done (note)
```

The motion worker applies replies in file order (`applyOldest`). It keeps at most one batch per parse worker plus up to two spare batches shared by the pool, or one batch when the parse runs inline. If a native reply cannot be carried, the read requests its decoded batch with `plain: true`. An already decoded reply goes directly to ordered normalization. A refused reply fails the read.

## Far atoms

A far atom is one whose folded position cannot be searched. Folding wraps an atom into [0, 1) on each periodic axis.
So an atom is far only on an open axis, or when a coordinate is not finite. In [`build/engine/run-candidates.ts`](../../web/src/build/engine/run-candidates.ts),
far-atom detection runs through `PairSearch.far` at `bondCutoff`. In the motion worker, [`build/motion/pair-search.ts`](../../web/src/build/motion/pair-search.ts) (`fastFar`)
fast-paths frames whose coordinates stay within safe bounds and otherwise delegates to `farAmong` in [`read/structure/neighbors.ts`](../../web/src/read/structure/neighbors.ts),
which calls fastatoms' `farAtoms` so the neighbor search never fails the whole batch.

[`build/engine/batch-candidates.ts`](../../web/src/build/engine/batch-candidates.ts) (`candidatesOf`) searches each frame batch for candidate pairs. It leaves far atoms out of each frame's search by giving them an unmatched kind and zeroed search coordinates, and runs the batched search once for each contiguous run of frames with the same far atoms. A far atom therefore has no pair on that frame, so its bonds
end there. The atoms are never renumbered, and they stay in the atom table and in every frame. The data shape for the
mask that the static compile uses is `FarMask` in [`core/model/atoms.ts`](../../web/src/core/model/atoms.ts), described in [the data model](data-model.md); the engine's
run compile reads the candidates ([engine README](../../web/src/build/engine/README.md)).

[`build/engine/run-warnings.ts`](../../web/src/build/engine/run-warnings.ts) (`RunWarnings`) records the engine's warnings for far atoms. Each atom is warned about at its earliest far frame, without failing that frame. Frame 1 has no warning: an atom far on frame 1 is excluded silently. [`build/engine/interval-run.ts`](../../web/src/build/engine/interval-run.ts) sends those warnings to the page in each range delta's `warnings` list.

## Single-structure reads

The page reads a dropped file's head once: `readHead` ([`read/structure/head.ts`](../../web/src/read/structure/head.ts), phase-1
contract §8). It scans the file's first bytes (the head: 4 MB, doubling while no two frames are open, up to a 64 MB first
frame), picks the reader, decodes frame 1 once and normalizes that run. Frame 1 is the page's `Structure`: its atoms, cell,
exact fractions and partly occupied sites, with its ids, its unresolved LAMMPS types and its type census. The page can classify a trajectory as soon as the scanner has opened two frames and emitted at least one complete frame. If the scan reaches EOF before that early decision, it requires two complete frames. The rest of a trajectory is read in the motion worker. A file whose first frame is larger than the
cap is read as one structure, its last complete frame, with a note.

The reader is the first rule that matches, in this order:

1. The explicit `format` answer (a format prompt's answer).
2. The row the scanner's sniff names for a multi-frame layout (`extxyz`, `xdatcar`, `lammps-dump`).
3. A POSCAR layout, by its first five lines (`isPoscarLike`, R5).
4. The format fastatoms guesses from the head's text (`guessFormat`, `fastatoms-readers.ts`).
5. The reader whose file-name rule matches.
6. Each reader in turn: a reader that decodes frame 1 takes the file, else the file is a format prompt.

A whole single-structure file (a POSCAR, a CIF, a LAMMPS data file) is decoded whole (`decodeWhole`); a multi-frame row's
frame 1 is decoded as a batch of one frame. A LAMMPS file with unresolved types and no map is a types prompt: `resume`
with the map decodes frame 1 again, and the file is not read again. `readHead` can retain bytes for its format and types prompts. The tab graph resumes the retained read for a types answer; a format or label-elements answer reruns the tab read.

The worker does not read the head again: the page hands it the head as data (`textHead(request)` in
[`build/motion/entry.ts`](../../web/src/build/motion/entry.ts), phase-1 contract §8, step 6c), so frame 1 is read once and the
page's atoms and the frames line up by construction.

## See also

- [architecture.md](../architecture.md): the layers. The scanner is layer 1, the readers layer 2, and `detect`, `trajectory`, `motion` and `engine` are layer 4.
- [The scanner spec](../../web/src/read/scan/README.md): the grammar, the cut policy, the decisions (rules R-letters, S, T), and the row-skip path.
- [data-model.md](data-model.md): the frame, the atom table, `FarMask`.
- [engine README](../../web/src/build/engine/README.md): what the candidates are used for, and how the run compile consumes the frames this read publishes.
- [presenter.md](presenter.md): the page side of the read.

## References

- [phase-1-contract.md](../plans/phase-1-contract.md): the decode, the normalizer and the read (its sections 6 to 9).
- [reader-contract.md](../plans/reader-contract.md): the rules each reader meets.
