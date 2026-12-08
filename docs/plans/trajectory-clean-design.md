# gemmy trajectory viewer: the clean design

The layers from bytes to pixels, the frame grammar, the read pipeline, the bake and motion, playback and UI state, and the
test strategy. The status note, the current-code-versus-design table, the build plan, the open decisions and the dated
design notes (Tracks A to H, window and color model builds) are in `docs/archive/trajectory-clean-design-log.md`.
A reference to §8, §9, §10 or a Track points into that log. Where each file lives: `web/src/trajectory/README.md`,
`web/src/scan/README.md`.

## 0. What the five audits were really about

Counting the Codex findings in audits 3–5, three patterns cover almost all of them:

1. **Dependence on where the bytes are cut.** The same file gave different frames or cells depending on how it was split: the XDATCAR wrong cell, the bare-CR progressive read, the "XDATCAR chosen after `1\n`" case, and the format sniff on a partial head. This comes from byte scanners that answer NEED_MORE and are restarted from the frame start.
2. **Several copies of one rule.** The grammar is written about six times in TS and four times in Python, so the copies disagree (patchwork-review 1, 3, 4).
3. **Pushed state.** The selection highlight, the card, the readout and the shown frame are updated from five paths (patchwork-review 2).

The design removes each pattern structurally, so a fix cannot be missing from one path.

- A line-driven machine that holds its state between pushes removes pattern 1.
- One machine per format, used by every path, removes pattern 2.
- One derived `Shown` snapshot and one presenter remove pattern 3.

A differential and split-invariance fuzzer replaces "find it with an audit".

---

## 1. Layers, from bytes to pixels

```
 L0 bytes      File/Blob ─► ByteSource (gzip, BOM, size, slice)                 no state
 L1 scan       bytes ─► FrameScanner ─► FrameSpan[]  (the grammar, once)        scan state = cursor (resumable)
 L2 source     FrameSource = scanner(+index) + decoder     ◄── chemfiles slots in here (§4)
 L3 coordinate RawFrame[] in file order ─► R16 check, id order, R17 unwrap       previous frame + frame-1 identity
 L4 store      FrameStore (page): Float32 frames, timesteps, arrival log        THE owner of frame storage
 L5 bake       pass 1 (PairSearch, per batch, in the pool) + pass 2 (runs)      Baked, kept by the session
 L6 compile    wholeRunScene(firstFrame, store, baked) -> scene, alive           pure
 L7 motion     MotionFrame: positions/matrices for (scene, k, alpha)            pure
 L8 playback   PlaybackModel (t, playing, speed) + Supply (from L4) -> limit    the only user-driven motion state
 L9 present    Shown snapshot -> meshes + highlight + card + readout            one sink, one gate state
```

### Contracts

**L0, `web/src/bytes/source.ts`**
```ts
interface ByteSource {
  readonly size: number;
  readonly seekable: boolean;                       // false for gzip
  slice(from: number, to: number): Promise<Uint8Array>;   // seekable only
  stream(from?: number): AsyncIterable<Uint8Array>;       // decompressed for gzip
}
openSource(file: Blob): Promise<ByteSource>
```
- Gzip is found by the magic bytes (R5).
- A truncated gzip throws the same "gzip data could not be read" on every path. This replaces `readGzipHead` swallowing the error, `fileText`, `fileChunks` and `gunzip.ts`.
- One BOM rule: the first push skips it, and offsets stay file offsets.
- The only state is none.

**L1, `web/src/scan/` (§2)**
```ts
type Row = "lammps-dump" | "extxyz" | "xdatcar";
interface FrameRef {            // a COMPLETE frame; cut frames are never emitted
  number: number;               // from 1, cut ones counted
  start: number; end: number;   // file offsets, [start,end), a line boundary
  timestep: number | null;      // dump TIMESTEP value, else null (R18)
  header: ByteRange | null;     // xdatcar: the header that governs this frame (R-g). null otherwise
}
interface ScanCursor { offset: number; frames: number; row: Row | null; state: unknown }  // plain data
interface FrameScanner {
  push(bytes: Uint8Array, final: boolean): FrameRef[];   // throws FrameError at the deciding line
  readonly cursor: ScanCursor;                           // resumable: createScanner(name, cursor)
  readonly end: { frames: number; droppedTail: boolean } | null;  // set by the final push
}
createScanner(name: string, from?: ScanCursor): FrameScanner
frameText(bytes: Uint8Array, ref: FrameRef, headerBytes: Uint8Array | null): string   // canonical text
```
- Invariants:
  - The refs of any split sequence equal the refs of one whole push.
  - After a throw, the scanner is closed.
  - `final` is true only on the last push.
- The scanner holds at most the unfinished line plus 8 lookahead lines.
- `frameText` is the canonical hand-off: LF breaks, blank rows dropped after the header lines, the header always included. It is one function per format, and Python has the same one.
- Because the canonical text always includes the governing header, a fixed-cell XDATCAR batch is a valid variable-cell file when concatenated. That ends the `prefix`, `firstFrame` and `sharedHeader` juggling in five places (audit 5 #1).

**L2, `web/src/trajectory/frame-source.ts`**
```ts
interface FrameSource {
  open(): Promise<{ first: Structure }>;                     // frame 1 as the compile reads it
  index(stop: Stop): AsyncIterable<FrameRef[]>;               // refs as found, in file order
  decode(batch: Batch): Promise<RawFrame[]>;
}
interface Batch    { firstFrame: number; refs: FrameRef[]; payload: { file: Blob; from: number; to: number } | { bytes: Uint8Array } }
interface RawFrame { number: number; lattice: Float64Array /*9*/; scaled: Float64Array /*3N, id order*/; ids: Float64Array | null;
                     identity: Identity; timestep: number | null; pbc: Bool3 }
```
- `TextFrameSource` is the scanner plus fastatoms `readAll`. It is the only implementation now. A plain file's payload is a Blob range (read inside the worker). A gzip file's payload is the retained bytes (transferred).
- `decode` returns per-frame identity and ids, so L3 can name the frame that differs without re-reading. See §4.
- A `Stop` token (§4) is the only cancellation channel.

**L3, `web/src/trajectory/coordinator.ts`**
- Input: `RawFrame[]` in file order. Output: `TrajectoryFrame[]` (Float64, unwrapped).
- It owns frame 1's identity and ids (R16), the previous raw and unwrapped frame (R17), and the id permutation.
- It applies the checks per frame from arrays alone. The error text for "first atom whose element or key changed" is built only on the error path, from the frame's atomic numbers and labels against frame 1's `Structure`.
- It is the existing `batch-frames.ts` plus the check half of `TrajectoryStream`, and the stream's byte store goes away.

**L4, `web/src/trajectory/store.ts` (page side)**
```ts
interface FrameStore {
  frames: PageFrame[] | window;          // Float32, less base; windowing (§11.10) is behind get(k)
  get(k: number): PageFrame; readonly loaded: number;
  timestep(k: number): number | null;    // timesteps live here, not in playback
  arrivals: readonly { at: number; count: number }[];   // the log the hold-back derives from
  count: { exact: number | null; estimate: number };    // the index message, or estimateFrameCount
  reading: boolean; base: Float64Array;
}
```

**L5–L7** keep their current contracts: `BakeRules`, `BakedPairs`, `AliveTable`, `MotionMap`, `MotionFrame` (§5).

**L8–L9** are in §6.

### State ownership

| State | Owner | Derived or pushed |
|---|---|---|
| bytes | the `File` | none |
| scan position | `ScanCursor` inside the read job | internal |
| frame index (offsets) | the read job; the page gets only the count | count is pushed once (`index` message) |
| frames, timesteps, loaded, arrival log | `FrameStore` | `loadedFrames`, `frameCount`, `timesteps` in playback are derived from it, never set |
| head `t`, playing, speed | `PlaybackModel` | user events only; the clock advances `t` |
| hold limit | none | `limit = f(store, now)`, a computed value |
| selection | `selection` signal (target or null) | user events only |
| bake result | `session.baked` + version | pushed once per bake or retune |
| scene on show | none | `sceneOnShow = baked ? wholeRunScene(...) : firstFrame`, memoized on (firstFrame, baked version, config version) |
| shown frame k, alpha | none | derived from `t` and the store |
| readout frame, card, highlight | none | derived from `Shown` in the presenter |

The shown frame, readout, highlight and card are never set by an event handler. A bake, a recompile, a seek and a selection change all change an input of `Shown`, and the presenter redraws from the new `Shown`. This is the structural fix for the stale highlight after a bake while paused (patchwork-review 2), for the `shownHead` signal, and for `isShowingWhilePlaying`.

---

## 2. The frame grammar

### Shared rules (one implementation: `scan/lines.ts`, `scan/classify.ts`, `scan/log.ts`)

- **Line rule.**
  - A line ends at LF, CRLF or a lone CR.
  - A CR that is the last available byte waits for the next byte unless `final`.
  - The unterminated last line counts only at `final`.
  - A line's offset is its first byte, and a frame's `end` is the byte after its last line's terminator.
  - No `splitlines`, anywhere (Python too).
- **Blank** means only spaces and tabs. A blank line is never a row.
- **Fields** are separated by space and tab. Text is decoded only for the few lines that need it (headers, counts).
- **The driver** feeds lines to the format's machine. A machine may declare `lookahead = L` lines (0 for extxyz and dump, 7 for XDATCAR). The driver defers the line until L more lines exist or `final`. This replaces every NEED_MORE: a machine never restarts, and state stays between pushes. The state object is the cursor.
- **The row-skip fast path.** When every remaining declared row is in the buffer, a machine may consume k rows at once (a byte loop checking field widths) instead of one line at a time. It is a path inside the same state, not a second scanner. The split-invariance test drives both paths (small splits force the line path, whole pushes force the skip). Add it only if measurement says the line path is too slow (§9 step A5).
- **Cut policy** is `FrameLog`, the only place the policy exists:
  - A frame is opened, then completed, or left cut.
  - Opening a frame while the previous one is open and not complete throws `${name}: frame N is cut short, but only the last frame may be`.
  - At `final`, an open frame that is not complete is dropped, and `end.droppedTail` is set. The page shows the note "kept N frames".
  - A file with no complete frame throws `${name} has no complete frame: ...`.
  - Emission: a complete frame is emitted when it completes (not when the next one starts). A later error invalidates the whole read, and the page already discards everything on error.
- **Errors** are raised at the line that decides them. This follows from line-driven machines, so R-l costs nothing and needs no rule. Messages are `FrameError(frame N, text)`. Wording is the contract's (R-a, R4, R15, R-d, R-c).
- **Format by content** is the first state of the same driver (`scan/sniff.ts`), reading lines until it decides. There is no size limit and no separate head decoder. It uses the first non-blank line, wherever it is.
  1. A line starting `ITEM:` (after trim) is a dump.
  2. `matchHeader` at line 0 returns yes or prefix: an XDATCAR (a header at line 0, else at the first content line).
  3. A count line followed by a comment line, and not a scale number with three lattice rows: extxyz.
  4. Anything else is not a multi-frame row (the single-frame readers take it).
- `matchHeader` is tri-state: `yes`, `no` or `prefix`. `prefix` means the lines run out inside a valid header. `prefix` defers unless `final`, and at `final` it is a cut tail (R-i). The tri-state is used by sniffing and by XDATCAR framing alike.

### Machine: extended XYZ (`scan/extxyz.ts`)

Let `n` be the declared count, `C` the columns (sum of the Properties widths, default 4), `f` a row's field count. The `Properties=` key is matched at the start of the comment or after whitespace.

| State | Line | Action |
|---|---|---|
| COUNT | blank | stay |
| COUNT | count line (digits alone) | open frame (start = this line), `n` = value, go to COMMENT |
| COUNT | other | error `frame N should start with an atom count` (also surplus rows, R15) |
| COMMENT | any line, blank included | read `C`. If `n = 0`, complete. Else go to ROWS(0) |
| ROWS(i), i<n | blank | skip |
| ROWS(i) | bare integer and `f < C` | R-f': the frame ends before this line, cut. Reprocess the line in COUNT (cut-middle error) |
| ROWS(i) | row and the previous row was short | error `frame N has a row with K fields, but its comment line names C columns` (R-a) |
| ROWS(i) | row, `f ≥ C` | `i+1`. At `n`, complete |
| ROWS(i) | row, `f < C` | remember "short". At `i+1 = n` the frame is cut, go to TAILCUT |
| TAILCUT | blank | skip |
| TAILCUT | any other | the next frame starts: a count line gives the cut-middle error, anything else the atom-count error |
| EOF | in COMMENT, ROWS or TAILCUT | cut tail |

Species is not framing (R-m). It is checked when the selected frame is parsed.

### Machine: LAMMPS dump (`scan/dump.ts`)

`dumpHeader(line)` is one function: trim, `ITEM:`, a block name matched on token boundaries with any whitespace, then its columns. A frame has `{step?, count?, boxLines, atomsBegun, rows}`.

- **Opening.**
  - A frame opens at `UNITS`, `TIME` or `TIMESTEP` after the previous frame's ATOMS rows have begun (R-d, R-j).
  - A `TIMESTEP` when the current frame already has a step, or its ATOMS have begun, opens a new frame (R-d'). The new frame starts at the first of the TIME and UNITS blocks immediately before it (the machine keeps `leadStart`). The old frame, if not complete, is the cut-middle error.
  - `TIME` or `UNITS` before the current frame's ATOMS have begun belongs to the current frame.
  - Other `ITEM:` blocks (EXTRA and so on) belong to the frame before them. Their body lines are skipped.
- **TIMESTEP body.**
  - The next non-blank line must be an integer. An `ITEM:` line first, or a non-number, gives `frame N has an ITEM: TIMESTEP block with no number`. EOF is a cut.
- **NUMBER OF ATOMS body.**
  - The next non-blank line is the count (a non-negative integer, 0 allowed).
- **BOX BOUNDS.**
  - Exactly 3 body lines. An `ITEM:` line after fewer than 3 gives `frame N has a BOX BOUNDS block with K lines, but it needs 3` (R-d). EOF inside the box is a cut. Extra body lines are skipped, with no check.
- **ATOMS.**
  - Columns `C = args.length`.
  - Each non-blank body line is a row, and its width must equal `C` exactly (R4).
  - A row of the wrong width is a cut row when it is the last of the `n`, and an error otherwise (R-a, `frame N has a row with K fields, but its ITEM: ATOMS names C columns`).
  - A row after the `n`th gives `frame N has more atom rows than its ITEM: NUMBER OF ATOMS declares`.
  - `n = 0` with an empty block is a complete frame.
- **Complete** means: step with a number, count, box of 3 lines, and `n` full-width rows. Block order does not matter. A frame with no TIMESTEP is incomplete (R-j).
- **EOF** inside an open frame is a cut tail.

### Machine: XDATCAR (`scan/xdatcar.ts`)

- **Header signature** at line `h`, by `matchHeader`:
  - the scale line is at `h+1`;
  - three lattice rows are at `h+2..h+4`;
  - for VASP 4, counts are at `h+5` and a configuration line at `h+6`;
  - for VASP 5, species at `h+5`, counts at `h+6` and a configuration line at `h+7`;
  - the title (line `h`) is anything, a blank one included;
  - a configuration line is `Direct|Cartesian configuration=` after optional blanks. A comment that merely starts that way is not a header (R-h).
- **START.** If `matchHeader` matches at line 0, the header starts at line 0 (a blank title is a title, R19a). Otherwise skip blank lines to the first content line and try again.
- **Frame 1** is its header (counts give `n`; the header is remembered as the governing header, R-g), then a CONFIG line, then ROWS.
- **ROWS(i)** takes non-blank lines.
  - A row has at least 3 fields.
  - A short last row means the frame is cut.
  - A short row followed by another row is the R-a error (`each row has C fields`).
  - After `n` rows the frame is complete.
- **AFTER** a complete frame, the next non-blank line is one of three things.
  1. A configuration line: a fixed-cell frame. It is governed by the most recent header (R-g), which is the frame's own header if the previous frame had one.
  2. `matchHeader = yes`: a frame with its own header. It becomes the governing header.
  3. `matchHeader = prefix`: defer. At `final` this is a cut tail, not a surplus row (R-i).
  - Otherwise it is an error: `frame N has more atom rows than its counts line gives (C)`.
- A header while ROWS is incomplete is the cut-middle error. A configuration line while ROWS is incomplete is also the cut-middle error.
- A frame's `FrameRef.header` is its governing header's byte range. `start` is the frame's own header start, or the configuration line for a fixed-cell frame.

### Deliberately out of scope

This follows the triage: real bugs on realistic inputs only.

- R-k: a 4-line box, `1.0` as an atom count, a second ATOMS block. Unknown or extra lines are skipped, and fastatoms rejects what it rejects.
- R-n: sniff limits. The sniff reads until it decides, which is free, but there is no rule or test for 70,000 blank lines.
- R-o: `myProperties=`, vertical tabs, and Unicode whitespace.
- Hardening against adversarial files: random byte flips are not in the fuzz domain.
- Python/TS agreement on the exact wording of errors for malformed files outside the contract fixtures. The fuzzer compares error class and frame number, not text.
- ids above 2^53 (the existing R16 limit).
- Formats other than the five (R14 stays as is).

---

## 3. One implementation or two (Python)

Options, with their costs:

| Option | Cost | Verdict |
|---|---|---|
| A. Python shells out to node and the TS scanner | Node becomes a runtime dependency of `gemmy compile` (today only tests and the viewer build need it), plus a subprocess protocol. | Reject. |
| B. A "narrower job" for Python (last frame only) | The grammar is the same either way: extxyz has no marker, so even finding the last frame needs the forward machine. Only the outputs get narrower. | Not a real saving, but it is the right framing for what Python needs: `last_complete_frame(bytes) -> (frame bytes, header bytes)` plus the note. |
| C. The grammar as data (table), generated or interpreted in both | The machines have lookahead and counters, so the table needs a DSL, and each language needs an interpreter. That is two implementations again, plus a build step. | Reject. |
| D. Two hand-written machines, one spec, one corpus, one fuzzer | About 300 Python lines (replacing about 660 today) plus the fuzz harness (§7). Each grammar change is two edits, and the fuzzer fails CI when they disagree. | **Recommend now.** |
| E. One C++ implementation inside fastatoms, bound to wasm and Python | About 400 lines of C++ with an incremental API, a wasm rebuild, a Python binding, and cross-repo release timing. It also removes Python's twin and fits the chemfiles/vesin direction. | **Recommend as the destination**, after D has frozen the grammar. |

Why D first and E second: the grammar has changed in every audit round, and C++ cycles are slower. D and the fixtures plus fuzzer become E's acceptance suite, so the port is mechanical.

D's concrete shape: `src/gemmy/readers/scan/` mirrors `web/src/scan/` file for file (`lines`, `classify`, `log`, `sniff`, `extxyz`, `dump`, `xdatcar`, `driver`, `frame_text`), so a diff reads side by side. Python reads the whole file as bytes and pushes once with `final=True`. Its public job is `last_complete_frame(data, name) -> FrameText` (canonical text) for ASE, the fastatoms binding and `record.py`. The old `extxyz.last_frame`, `xdatcar.last_frame_as_poscar`, `lammps_dump._is_complete` and `formats.format_by_content` are deleted.

---

## 4. The read pipeline

### One path

Today the stream path (`TrajectoryStream`, with its own byte store and compaction), the pooled path (`readPooled` + `frame-index.ts` + exact fallback) and the head path (`frame-head.ts`, `trajectory-format.ts`, `formatOfHead`) are three implementations. The design has one: `read-job.ts`.

```
open:   ByteSource -> scanner (first push = the head; frame 1 = first FrameRef) -> Structure (readStructure on frameText) -> page compiles frame 1
run:    scanner.push(slices) -> FrameRef[] -> BatchCutter (>= BATCH_BYTES of frames) -> Batch
        Batch -> executor.run (pool workers | inline) -> RawFrame[] -> coordinator (in order) -> BatchPoster: bake sink + Float32 page frames
end:    scanner.end -> done(note) -> bake.finish
```

- **Plain file.** Slices come from `source.slice`. Payload is a Blob range, so the worker reads its own bytes and the main thread never holds them.
- **Gzip.** Slices come from `source.stream`. The cutter retains the bytes since the last cut and ships them as `{bytes}`. Gzip frames cannot be re-read, so the window feature (§11.10) keeps them all, as today.
- **The head.** The page's first look at a dropped file is the first push of the same scanner. Small files are the whole file. A large first frame just continues pushing, up to the existing cap, because a resumable scanner never rescans. That replaces `headKind`, `frameStartsIn`, `rowOfContent`-on-text, the doubling head reads and `readGzipHead`.
  - "Single versus trajectory": the sniff says it is a multi-frame row and the scanner has emitted one frame and either seen a second start or reached `final`. A single frame is read whole, as today.
- **The index** is the refs the scanner emits. `FrameScan` and `frameStarts` disappear. The exact count message is "scanner reached final with N frames".
- **Success path never re-reads.**
  - `decode` returns per-frame identity and ids, and the coordinator checks frame by frame, naming the culprit.
  - Only the error path may re-decode, to give fastatoms' parse error a frame number: if `readAll` throws, the worker decodes that batch frame by frame, once.
  - This removes `readText`, `pooledFrames`, `exact fallback` and the rescan of already-framed spans (audit 5 #6).
- **Order of errors.** A scanner error stops scanning at once (no more slices are read). Batches already launched hold earlier frames and are drained in order, so an earlier decode error still wins. At most about 2 × lanes batches are in flight, so this is cheap, and it follows "the first error in the file".
- **Stop at once.** One `Stop` token per read.
  - `job.fail(error)` records only the first error, then cancels the slice reader and any gzip stream, terminates the pool and the bake worker, and posts one `error` message.
  - Every stage calls `stop.check()` between awaits.
  - This is the only `try/catch` of the read pipeline. Worker `onmessage` wrappers catch to post their error reply, which is a boundary where an error becomes a message; the coordinator rethrows into the job. The bake worker's failure stays non-fatal (`bake-failed`), a deliberate degrade.
  - `parse-batch.ts`'s catch becomes the worker's one boundary.
- **Resumable cursor, where it fits.**
  1. The head read hands its scanner to the worker as a cursor, so the worker does not rescan the head.
  2. Slices of any size need no frame-start rescan (the audit's "superlinear" finding).
  3. A growing file (a LAMMPS run still writing) can resume at `cursor.offset`. This is a future "follow" mode, not built now, but the contract allows it for free.
- **Adaptive, not Mac-tuned.** I would drop `MAX_WORKERS = 6` (pool.ts) and use `hardwareConcurrency − 1`, bounded by batches and by the in-flight window.
  - Memory is bounded by `window × BATCH_BYTES` with `window = 2 × lanes`.
  - Keep `BATCH_BYTES = 4 MB` as a memory/latency unit, not a speed tuning. motion.md's table shows 4 to 32 MB flat within noise. Re-run that table on a second machine before trusting it.
  - The hold-back buffer is already measured at run time.

### chemfiles later

chemfiles (via your `chemfiles.js` fork) slots in at L2 as a second `FrameSource`, `ChemfilesFrameSource`. Everything above `RawFrame` is unchanged.

- **Index.** Binary formats (dcd, xtc, trr, netcdf and so on) have chemfiles' own `nsteps` and `read_step(i)`. `index()` yields `FrameRef`s whose `start` field is the frame number (refs for non-text sources carry a step instead of byte offsets: make `FrameRef` a union of `{kind:"bytes",...}` and `{kind:"step", number}`). The scanner is not used.
- **Decode.** `read_step(i)` gives positions, a cell as lengths and angles (converted to lattice rows here), and no ids.
- **Cut tail.** The rule "a cut last frame is dropped with a note" must be re-checked against chemfiles' behavior on a truncated file (verify). If chemfiles errors, the source catches that one case.
- **Large files.** If the fork can mount a File without copying (an Emscripten WORKERFS mount would; verify), each decode worker mounts the File read-only. Otherwise the file is copied into MEMFS, which breaks the 1 GB case.
- **Topology.** A binary trajectory has no atom species. It needs a topology file (PDB/PSF), and the UI has no way to take a second file yet. That is a product decision (§10).
- **Wasm size.** Load the chemfiles bundle only in the decode worker, and only when a binary format is dropped.
- **Text formats.** chemfiles can read the three text formats, so on valid whole files it is a third oracle for the differential fuzzer. Where its cut policy differs, compare only whole files.

---

## 5. Bake and motion

- **Pass 1** is `PairSearch`, one contract in `structure/pair-search.ts`:
  ```ts
  interface PairSearch { searchBatch(input: { kinds, pbc, pairs: KindCutoff[], positions, cells, skin }): BatchCandidates }
  ```
  - Today's `neighborPairsBatch` (fastatoms `neighborListBatch`) is the only implementation. `motion-compile/candidates.ts` stays the pure part: wrap, then put pairs back into the unwrapped frame.
  - **vesin slots in underneath.** If fastatoms' batch call is reimplemented on vesin, nothing above changes. If the fastatoms wrapper cannot keep per-kind cutoffs and the skin, those two move into TS: one vesin call per distinct cutoff group, filtered by kind afterwards. Decide after vesin's batch API is checked (verify). The 54% of unused pairs in the 1.1 GB dump numbers (motion.md §11.8) is the reason to keep per-kind cutoffs inside the search if it is possible.
- **Pass 2** (`connectivity.ts`: hysteresis, debounce, runs) is pure and stays. Retune re-runs it.
- **Whole run versus pairs to bake.** Split the two concepts (patchwork-review 6). `wholeRunScene(firstFrame, store, baked)` is a pure function of the frames and a `Baked` that may be empty. `sceneOnShow` is derived (§1). An atoms-only trajectory builds its whole-run scene in the page with an empty `Baked`, with no worker round trip. This removes the `bakeRules`-returns-rules-to-trigger-a-message trick and the empty-candidates special case (the 817dc8d6 → 3c254418 → 8c67da81 chain).
- **Transfer lists.** One `transferList(...arrays)` that de-duplicates buffers, used by every `postMessage` site. node does not transfer, so tests could not see a repeated buffer. A browser test asserts no repeated buffer.
- **Rebake mode.** Replace the `index: boolean` on `OpenRequest` and the `wholeFile` boolean on `BatchPoster` with `mode: "read" | "rebake"`.
- **Candidate memory** (the known 3.36 GB limit). Measure first: on the 1.1 GB dump, count the pairs that ever sit inside the band `[r_on, r_on·(1 + MAX_TUNED_HYSTERESIS)]`. The design to test is to keep a per-frame distance trace only for pairs that enter the band at least once. All other pairs are either always inside `r_on` or never inside the band, and cost one flag each, so retune stays exact. Do not build it before the count exists.
- **Images, wander, polyhedra.** `motion-compile/motion-*.ts` keep their logic. Share three helpers: `box.ts` (`insideBoxWithin`), `breakDistanceOf`, and `shift.ts` (`negateShift`, `shiftAt`), per patchwork-review 8 (the box epsilon differs between lattice, wander and images today).

---

## 6. Playback and UI state

**One store: `@preact/signals-core`, which is already a dependency** (shown-frame.ts, picking.ts, the player bar's `useSignal`). Replace the hand-written `subscribe/getSnapshot` store in `playback.ts` with signals and `computed`. This is "library over hand-rolled", and it makes derivation the default.

```ts
// playback/model.ts (pure functions + one signal each)
const user    = signal({ t: 0, playing: false, speed: 1 });          // the only user-driven state
const supply  = computed<Supply>(...)                                // {loaded, count, exact, reading, arrivals} from the FrameStore
const limit   = computed(() => holdLimit(supply.value, clock.value)) // the hold-back (arrival-measured buffer)
const head    = computed(() => ({ k: floor(t), alpha: frac(t) }))
```
- `hasTrajectory`, `reachableFrame`, `atEnd(dir)` and `headFrame` are exported once, and the bar and the keyboard use them (patchwork-review 7). `keyboard.ts`'s `frameCount <= 1` and the bar's `atStepEnd` go.
- **The seek rule.** `seek(t)` clamps to `[0, limit]`. A seek or drag to the loaded end lands two batches short of it and stays there as frames arrive (§11.14). `advance` and `settle` use the same `clampForward(next, limit)` (the head never moves back on a range change, and never faster than the speed). `step` is bounded by loaded frames, not by the hold limit: an explicit user step may land on any loaded frame. This is a deliberate rule, and it is stated in the code and tested.
- **Hold-back** is the arrival log in the store plus one pure `holdLimit(supply, now)`. It already needs no constant tuned to a machine: the buffer is `BUFFER_BATCHES = 2` measured batches, with a floor of 2 frames.
- **The presenter is the one sink** (`ui/presenter.ts`, replacing `shown-frame.ts`, `readout-gate.ts`'s state, `shownHead`, the `stopped` branch of `syncMotion`, and `isShowingWhilePlaying`).
  ```ts
  interface Shown { scene: SceneOnShow; sceneVersion: number; k: number; alpha: number; selection: Target | null }
  present(shown: Shown, now: number): void
  ```
  `present` is called once per frame tick and does, from that one snapshot:
  1. if `(sceneVersion, k, alpha)` changed: write positions (`scenePositions` + `MotionFrame.update`), `applyMotion`, copy the highlight;
  2. compute the readout frame with `gateFrame(prevGate, k + 1, playing, now)` (the only stateful bit, 160 ms while playing, immediate when paused);
  3. if `(readout frame, sceneVersion, selection)` changed: describe the card at the drawn positions;
  4. `requestRender`.
- **Readout and card come from one source.** Both read `Shown` and the same gate. The frame number and the card change on the same tick. The highlight follows every tick and is not throttled (as today).
- **A bake or recompile while paused** changes `sceneVersion`, so step 1 and step 3 run. There is no `attach` that forgets to publish. `select(null)`, `load()` and `select(again)` in `onBake` disappear, because selection is a value that survives a scene change (resolved by the target's id).
- `loaded.motion` and `LoadedMotion.shownFrame/shownAlpha` stay as the presenter's own "last drawn" record, not read elsewhere.

---

## 7. Test strategy

1. **Fixtures are the spec's examples.** The 91 files in `tests/fixtures/reader-contract` plus the `U-A4-/U-A5-` cases get one format: `name.in` bytes and `name.expect.json`, either `{frames:[{number, timestep, canonical}], droppedTail}` or `{error:{frame, text}}`. Both languages' scanners run them in both directions (TS in node, Python in-process). Expected values stay hand-worked, as now. A fixture is added for each rule, and for each bug the fuzzer finds.

2. **Metamorphic properties in the scanner** (node, fast; these alone would have caught most of audits 3–5):
   - For every fixture and every fuzz case, the refs of **every two-part split**, and of a **one-byte-at-a-time push**, equal the refs of one push. This exercises the cursor and the fast path.
   - `FrameScanner` restarted from `cursor` at any offset gives the same remaining refs.
   - The count of refs equals the count fastatoms `readAll` reads on valid files.
   - Batch decode at any batch size equals decode in one batch, on unwrapped arrays. The page's Float32 frames stay within 1e-4 Å of the worker's (the existing bound).

3. **Differential fuzzer: the main divergence finder.**
   - Hypothesis (Python, a dev dependency) generates valid trajectories per format: random cell, atoms, columns, LF/CRLF/CR mixes, a BOM, blank lines where allowed, repeated or fixed XDATCAR headers, TIME/UNITS/EXTRA blocks in dumps, Direct/Cartesian.
   - The mutations are the realistic ones: truncate at a random byte (a run being written), a cut frame followed by a good frame, drop a row, append blank lines or padding, gzip. There are no random byte flips.
   - The Python scanner runs in-process. The same bytes go to a long-lived node process (`web/test/scan-cli.ts`, JSONL over stdin) that runs the TS scanner at a random split.
   - It compares `(number, complete, timestep, start, end, canonical text)` per frame, or `(error class, frame number)`.
   - Later, chemfiles is a third oracle on whole valid text files.
   - Hypothesis shrinks failures. A shrunk case becomes a fixture, then the fix. Budget: about 200 examples in `check.sh`, thousands in `--slow`.

4. **Node versus browser.**
   - Node covers everything pure: scanner, coordinator, decode with fastatoms wasm, bake, compile, the playback model, the presenter (with a fake sink and fake clock), the simulated arrival schedules.
   - Headless Chrome (`--browser`) covers only what needs a real browser: Workers and the pool, `File` and `Blob.slice`, `DecompressionStream`, buffer transfer (no repeated buffer), picking and highlight pixel agreement after a bake while paused (the case `web/e2e/followview.spec.ts` misses), drop and the first-frame time.
   - Throughput numbers belong to a bench script, not to assertions.

5. **A skipped suite is a failure.** `conftest.py` gets `GEMMY_STRICT=1` (set by `check.sh` and CI). With it, the `node`, `fastatoms` and `chrome` fixtures call `pytest.fail` instead of `pytest.skip`. The only allowed skip is `bpy` without `--blender`. `check.sh` already runs `npm ci`, so a missing node can never be legitimate there. A parametrization guard asserts `len(cases) == len(fixture files)`, so an empty parametrization cannot pass quietly. The audits repeatedly noted "the Python fastatoms binding was unavailable", and under strict mode that is a red run.

---
