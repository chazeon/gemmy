# gemmy trajectory viewer: the clean design (top down)
> Status (owner, 2026-11-29): accepted with the recommended defaults in §10 (1: Python mirrors the TS machines now,
> the fastatoms C++ port later; 2: emit a frame when it completes; 3: exact dump row width; 4: step by loaded frames,
> seek and clock by the hold limit; 5: drop MAX_WORKERS, keep 4 MB batches pending a second-machine table; 6: signals
> as the one store; 7: the head is the scanner's first push; 8: measure the in-band pairs first; 9: chemfiles topology
> later; 10: Hypothesis, about 200 examples in check.sh; 11: port when stable; 12: FrameRef union with G0). Tracks A–C
> start first. Findings are triaged: real bugs on realistic inputs only, no malformed-file hardening.


Read-only design. I read CLAUDE.md, motion.md (§10–11), reader-contract.md (R1..R37 and R-a..R-o), ui.md, audit4/5-rules.md with the triage, the tails of codex-motion-3/4/5, patchwork-review.md, and the code you listed at tip 2c5b781c. `readability-review.md` is empty (0 bytes). `docs/plans/upstream.md` does not exist in this worktree, so the chemfiles and vesin notes below come from your brief plus motion.md §11. I ran nothing. Anything I could not check is marked "verify".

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
 L6 compile    wholeRunScene(frameZero, store, baked) -> scene, alive           pure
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
| scene on show | none | `sceneOnShow = baked ? wholeRunScene(...) : frameZero`, memoized on (frameZero, baked version, config version) |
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

This follows the 2026-11-29 triage: real bugs on realistic inputs only.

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
open:   ByteSource -> scanner (first push = the head; frame 1 = first FrameRef) -> Structure (readStructure on frameText) -> page compiles frame 0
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
  - Today's `neighborPairsBatch` (fastatoms `neighborListBatch`) is the only implementation. `compile/candidates.ts` stays the pure part: wrap, then put pairs back into the unwrapped frame.
  - **vesin slots in underneath.** If fastatoms' batch call is reimplemented on vesin, nothing above changes. If the fastatoms wrapper cannot keep per-kind cutoffs and the skin, those two move into TS: one vesin call per distinct cutoff group, filtered by kind afterwards. Decide after vesin's batch API is checked (verify). The 54% of unused pairs in the 1.1 GB dump numbers (motion.md §11.8) is the reason to keep per-kind cutoffs inside the search if it is possible.
- **Pass 2** (`connectivity.ts`: hysteresis, debounce, runs) is pure and stays. Retune re-runs it.
- **Whole run versus pairs to bake.** Split the two concepts (patchwork-review 6). `wholeRunScene(frameZero, store, baked)` is a pure function of the frames and a `Baked` that may be empty. `sceneOnShow` is derived (§1). An atoms-only trajectory builds its whole-run scene in the page with an empty `Baked`, with no worker round trip. This removes the `bakeRules`-returns-rules-to-trigger-a-message trick and the empty-candidates special case (the 817dc8d6 → 3c254418 → 8c67da81 chain).
- **Transfer lists.** One `transferList(...arrays)` that de-duplicates buffers, used by every `postMessage` site. node does not transfer, so tests could not see a repeated buffer. A browser test asserts no repeated buffer.
- **Rebake mode.** Replace the `index: boolean` on `OpenRequest` and the `wholeFile` boolean on `BatchPoster` with `mode: "read" | "rebake"`.
- **Candidate memory** (the known 3.36 GB limit). Measure first: on the 1.1 GB dump, count the pairs that ever sit inside the band `[r_on, r_on·(1 + MAX_TUNED_HYSTERESIS)]`. The design to test is to keep a per-frame distance trace only for pairs that enter the band at least once. All other pairs are either always inside `r_on` or never inside the band, and cost one flag each, so retune stays exact. Do not build it before the count exists.
- **Images, wander, polyhedra.** `compile/motion-*.ts` keep their logic. Share three helpers: `box.ts` (`insideBoxWithin`), `breakDistanceOf`, and `shift.ts` (`negateShift`, `shiftAt`), per patchwork-review 8 (the box epsilon differs between lattice, wander and images today).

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
- **The presenter is the one sink** (`playback/presenter.ts`, replacing `shown-frame.ts`, `readout-gate.ts`'s state, `shownHead`, the `stopped` branch of `syncMotion`, and `isShowingWhilePlaying`).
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
   - Headless Chrome (`--browser`) covers only what needs a real browser: Workers and the pool, `File` and `Blob.slice`, `DecompressionStream`, buffer transfer (no repeated buffer), picking and highlight pixel agreement after a bake while paused (the case `followview.mjs` misses), drop and the first-frame time.
   - Throughput numbers belong to a bench script, not to assertions.

5. **A skipped suite is a failure.** `conftest.py` gets `GEMMY_STRICT=1` (set by `check.sh` and CI). With it, the `node`, `fastatoms` and `chrome` fixtures call `pytest.fail` instead of `pytest.skip`. The only allowed skip is `bpy` without `--blender`. `check.sh` already runs `npm ci`, so a missing node can never be legitimate there. A parametrization guard asserts `len(cases) == len(fixture files)`, so an empty parametrization cannot pass quietly. The audits repeatedly noted "the Python fastatoms binding was unavailable", and under strict mode that is a red run.

---

## 8. Current code versus the design

Line counts are from the files listed in your brief.

| Module | Verdict | Reason |
|---|---|---|
| `structure/framers.ts` (567) | **Rewrite** → `scan/{extxyz,dump,xdatcar}.ts` | Byte scanners that answer NEED_MORE are the root of the split-dependent bugs. The regexes and decisions inside are reused. |
| `structure/grammar.ts` (250) | **Reshape** → `scan/lines.ts`, `classify.ts`, `log.ts`, `sniff.ts` | It already holds the right text rules (`dumpHeader`, `xdatcarHeaderLength`, `rowOfContent`). Split by concept and make `matchHeader` tri-state. |
| `structure/frames.ts` (150) | **Delete** | `framesOfText`, `lastFrameOfText` and `checkCutFrames` become `FrameLog` and `frameText`. |
| `structure/frame-head.ts`, `trajectory-format.ts`, `format-guess.ts` | **Delete** | The head decision is the first push of the scanner. |
| `structure/lammps-dump.ts` | **Delete** `hasCompleteFrame`; keep the element-column logic from parsed columns | Completeness belongs to the machine. |
| `structure/trajectory.ts` (483) | **Rewrite** → `trajectory/coordinator.ts` (~150) | `TrajectoryStream`'s byte store, batching, exact fallback and compaction all go. R16/R17 stay. |
| `structure/batch-frames.ts`, `trajectory-batch.ts` | **Keep, reshape** | The checks are right. Run them per frame, with the error text built only on the error path. |
| `structure/fastatoms.ts` (531) | **Reshape** | Keep the wrappers. Remove `lastCompleteFrame` and the identity regex (`ELEMENT_COLUMN`, `identityOf`). |
| `structure/readers.ts` | **Keep** | The `framer` field becomes a `row` name. |
| `structure/gzip.ts` + `scene/read.ts fileText` + `ui/trajectory-head.ts` readers | **Merge** → `bytes/source.ts` | Four copies of gzip, BOM and truncation handling (patchwork-review 5). |
| `structure/neighbors.ts`, `species-text.ts`, `partial.ts`, `types.ts`, `elements.ts`, `structure.ts`, `lammps-data.ts` | **Keep** | Not framing. |
| `motion/frame-index.ts` (149) | **Delete** | The scanner is the index. |
| `motion/chunks.ts` (121), `pool-read.ts` (202), most of `entry.ts` (115) | **Rewrite** → `trajectory/read-job.ts` + a smaller `entry.ts` | One pipeline, one `Stop`, one catch. |
| `motion/pool.ts`, `pool-protocol.ts`, `parse-worker.ts`, `parse-batch.ts`, `bake*.ts`, `frame-count.ts` | **Keep** | They are close. Drop `MAX_WORKERS`; the payload becomes `Batch`; add `transfer.ts`. |
| `motion/protocol.ts` | **Reshape** | Explicit `mode`. `FramesBatch` carries refs, not a separate `consumed`. |
| `compile/motion*.ts` | **Keep** | Dedupe via `box.ts` and `shift.ts`; split whole-run from pairs. |
| `ui/playback.ts` (313) | **Reshape** | The pure parts (`holdLimit`, `arrivalStats`, `steppedTarget`) stay. The store becomes signals. Setters for loaded and count become derived. |
| `ui/shown-frame.ts` (45), `readout-gate.ts` (55), `shownHead` | **Rewrite** → `playback/presenter.ts` | One sink. `gateFrame` and the digit helpers stay. |
| `ui/trajectory-session.ts` (123) | **Reshape** | State only, as its header says, minus `shownHead`. |
| `ui/trajectory-load.ts`, `trajectory-motion.ts`, `trajectory-bake.ts` | **Reshape / rewrite** | `onFrames`/`showStreaming` become store writes. `attach`/`moveTo`/`publishShown`/`syncMotion` become `present`. `onBake` stores `baked`. |
| `ui/picking.ts` | **Reshape** | Selection is a signal; `followDrawnFrames` goes. |
| `react/player-bar.tsx` | **Keep** | It reads selectors. |
| `src/gemmy/readers/frames.py`, `extxyz.py` (frames part), `xdatcar.py` (frames part), `dump_frames.py`, `lammps_dump.py` `_blocks/_is_complete`, `formats.py format_by_content` | **Rewrite** → `readers/scan/*` | The Python twin of the machines. |
| `species_text.py`, `typemap.py`, `lammps_data.py`, `record.py`, `selection.py`, ASE/fastatoms readers | **Keep** | Not framing. |

**How far the current code is from the design.**

- **Rules and tests: about done.** The contract (R1..R37, R-a..R-o minus the dropped ones) and 91 fixtures are the spec. The `grammar.ts` text rules are the right extraction.
- **Code in the rewrite zone:** reading TS about 1,800 lines, `motion/` read path about 700, Python framing about 660: roughly 3,150 of the 8,800 lines in scope, about a third. About 4,000 lines (bake, pool, compile/motion, fastatoms wrappers) stay almost as they are, and about 1,000 lines of UI are reshaped.
- **Honest summary.** The grammar and the read pipeline are about 60% of the way there as knowledge and 20% as code. The bake and motion layers are about 90% there. The UI state is about 50% there. A new scanner replacing the framers is the one change that removes the largest bug class, and everything else in the plan follows it.

---

## 9. Build plan (tracks on disjoint files)

### Track A: TS scanner (`web/src/scan/`)

- **A0** contract: `scan/types.ts` (`FrameRef`, `ScanCursor`, `FrameScanner`, `FrameError`), the fixture expectation format, and the `scan-cli.ts` stub. *Done when:* `tsc` passes, a README-level comment lists the machine states, and Track B and C can code against it.
- **A1** `lines.ts`, `classify.ts`, `log.ts` and the driver loop with lookahead. *Done when:* unit tests cover CRLF, lone CR (at a split), BOM, and the cut policy on a fake machine.
- **A2, A3, A4** (parallel after A1): `extxyz.ts`, `dump.ts`, `xdatcar.ts`. *Done when:* every contract fixture of that format matches `.expect.json`, and the two-part and one-byte split properties pass.
- **A5** `sniff.ts`, cursor resume, `frame-text.ts`. Benchmark the line path against the current index (605 MB/s on the 1.1 GB dump, 561 MB/s on the 234 MB run). Add the row-skip path only if the scanner would be slower than the pool's consumption (about 330 MB/s on the 1.1 GB dump). *Done when:* the benchmark is recorded in motion.md, and every fixture passes with and without the fast path.

### Track B: Python scanner (`src/gemmy/readers/scan/`), starts after A0

- **B1** mirror `lines`, `classify`, `log`, `driver`. **B2, B3, B4** the three machines. **B5** `last_complete_frame` in `record.py` and the ASE and fastatoms readers; delete the old per-format frame code and `format_by_content`.
- *Done when:* `tests/test_reader_contract.py` passes with no strict xfail except the known id-sort one, `gemmy compile` on the audit-5 probe inputs equals the page, and the old modules are gone.

### Track C: tests and fuzz, starts after A0

- **C0** corpus format and the metamorphic split tests (for TS and Python). **C1** Hypothesis generators and mutations. **C2** `web/test/scan-cli.ts` JSONL driver and the differential test. **C3** strict-skip policy (`GEMMY_STRICT`, fixtures that fail) and the parametrization guard. **C4** the budget in `check.sh` and `--slow`.
- *Done when:* a deliberately broken machine (a one-line change) fails the differential test within the default budget, and `check.sh` with node uninstalled fails instead of skipping.

### Track D: read pipeline, after A5

- **D0** contract types: `FrameSource`, `Batch`, `RawFrame`, `Stop`, protocol `mode`. **D1** `bytes/source.ts` with uniform gzip truncation errors. **D2** `coordinator.ts` from `batch-frames` + the check half of `TrajectoryStream`. **D3** `TextFrameSource.decode` (fastatoms) with per-frame identity. **D4** `read-job.ts` with `Stop` and the single catch; the head read becomes the scanner's first push. **D5** delete `trajectory.ts` stream, `chunks.ts`, `pool-read.ts`, `frame-index.ts`, `frame-head.ts`, `trajectory-format.ts`, `format-guess.ts`, `frames.ts`, `framers.ts`. **D6** `transfer.ts`.
- *Done when:* `test_ts_pool.py`, the stream cases and every fixture give the same frames as before; no frame is decoded twice on a success path (a counter test); a framing error stops slice reads within one slice (the audit-5 padding probe); a truncated gzip fails on every entry; browser suite green; the 234 MB and 1.1 GB timings are not worse than motion.md's table.

### Track E: bake and motion (disjoint: `compile/motion-*`, `motion/bake*`, `structure/pair-search.ts`)

- **E0** `PairSearch` contract. **E1** `box.ts`, `shift.ts`, `breakDistanceOf` dedupe. **E2** split whole-run from pairs, so the page builds `sceneOnShow` with an empty `Baked`. **E3** measure the in-band pair count; only then the candidate compaction. **E4** vesin swap, after the fastatoms release and its batch API are checked.
- *Done when:* E2: an atoms-only trajectory has no bake round trip and the 817dc8d6/3c254418/8c67da81 special cases are gone. E3: the count is recorded and the memory on the 1.1 GB dump is stated. E4: `test_ts_candidates.py` is unchanged and passes.

### Track F: playback and UI state (disjoint: `ui/playback*`, `ui/trajectory-*`, `ui/shown-frame*`, `ui/picking.ts`, `react/player-bar.tsx`)

- **F0** types `Supply`, `Shown`, `selection` signal. **F1** playback model as signals plus pure functions; `seek`/`advance`/`settle` share `clampForward`. **F2** presenter. **F3** delete `shown-frame.ts`, `shownHead`, `isShowingWhilePlaying`, `followDrawnFrames`. **F4** supply derived from `FrameStore` (after D). **F5** bar and keyboard use the exported selectors.
- *Done when:* a browser test pauses at frame 50, selects an atom, receives a bake, and asserts the highlight and the card are at frame 50's positions; the simulated arrival schedules in `test_ts_playback.py` pass unchanged; no code path calls `showFrame` or sets `shownHead`.

### Track G: chemfiles (later, independent)

- **G0** spike with the fork: mount a File, `nsteps`, `read_step`, wasm size, truncated-file behavior. **G1** `ChemfilesFrameSource`. **G2** chemfiles as the third fuzz oracle on text formats.
- *Done when:* a dropped dcd or xtc (with a topology) plays through the same coordinator and bar.

### Track H: scanner in fastatoms (optional, after A and B are stable)

- Port the machines to C++ behind a push/cursor API, bind to wasm and Python, delete both scanners. *Done when:* the fixtures and the fuzzer pass unchanged against the binding.

---

## 10. Open decisions for you

1. **Python grammar.** D now, E later (recommended). Not node (A). Not a generated table (C).
2. **Emission timing.** Emit a frame when it completes, and let a later error discard everything (recommended). The alternative is to emit only after the next frame starts, which delays the last frame and buys nothing.
3. **Dump row width.** Exact equality with the ATOMS columns (what R4 says, and what Python does), where the page takes `≥` today. Recommend exact; check once on a real dump with extra columns.
4. **Step versus hold-back.** `step` bounded by loaded frames, `seek` and the clock by the hold limit. Recommend keeping it, written down and tested.
5. **Constants tuned on this Mac.** Drop `MAX_WORKERS = 6`. Keep `BATCH_BYTES = 4 MB` as a documented memory/latency unit, after re-running the batch-size table on a second machine. Say if you want it derived instead.
6. **Signals as the one store.** Replace the hand-written store in `playback.ts` with `@preact/signals-core` computed values (recommended; already a dependency).
7. **Head-versus-trajectory decision.** Make it the scanner's first push (recommended), which removes `frame-head.ts` and the doubling head reads.
8. **Candidate compaction.** Measure the in-band pair count first; do not design before it.
9. **chemfiles topology.** Binary trajectories need a topology file and a second-file UI. Product decision, needed before G1 is useful.
10. **Fuzz dependency and budget.** Hypothesis as a dev dependency (recommended); about 200 examples in `check.sh`.
11. **Port to fastatoms (Track H).** When D has gone one release cycle without a fuzzer failure (recommended trigger).
12. **FrameRef for non-text sources.** A union `{bytes}` or `{step}` (recommended, added with G0, not before).

### Critical Files for Implementation
- web/src/structure/framers.ts
- web/src/structure/grammar.ts
- web/src/motion/pool-read.ts
- web/src/ui/trajectory-motion.ts
- src/gemmy/readers/frames.py
## Track H note from fastatoms (2026-11-29, design only)

- **API sketch:** `fastatoms::io::scan::Scanner(name, opts, const Cursor*)` with
  `push(string_view, final, vector<FrameRef>&, ScanError&)`. FrameRef is {number, span, timestep?, header span?,
  first_line}. The cursor is about 128 bytes of plain data.
- **Wasm:** a reusable heap input buffer, with refs returned as one Float64Array at stride 6.
- **Python:** `push` returns an (m, 6) float64 ndarray, reading the buffer in place.
- **fastatoms frames these formats itself today.** It has four `split_lines` copies, no lone-CR line end, a cut-tail
  policy for dump and XDATCAR only, and more lenient XDATCAR and extxyz rules. One framer is feasible:
  `read_all` = scan → `read_frame(span, header)` per ref, with the three framing loops deleted.
- **Spec changes taken from the note:** S1–S5 in the scanner spec. In short:
  - only a row with fewer fields is a short row;
  - extxyz VEC1–3 lines belong to their frame;
  - one number grammar;
  - the configuration line's exact form.
  - Not taken (malformed-file hardening): line-length and 2^53 caps.
- **Effort:** about 12–15 days. It waits on fastatoms CI and the build script's pinned SHA.

## Track E3 result (2026-11-29): candidate memory

Measured with the bake's own pass 1 on both private runs, all 4,001 frames. Rules were the fallback: O–H r_on 1.2 Å
and Al–O 2.1 Å, MAX_TUNED_HYSTERESIS 0.2. Script: scratch e3/count.ts.

| | Candidate pairs | Ever in band (r_on, 1.2 r_on] | Always inside r_on | Today's per-entry store | Dense per-pair Float32 trace |
|---|---|---|---|---|---|
| 234 MB run (1,746 atoms) | 616 | 611 | 5 | 15.2 MB | 9.9 MB |
| 1.1 GB dump (8,192 atoms) | 18,153 | 17,627 | 526 | **1.77 GB** (63.2 M entries × 28 B) | **291 MB** |

**The band filter is not the lever.** 97% of the pairs enter the band at some frame. The saving comes from replacing
the per-entry store (i, j, shift and distance, kept per frame and pair) with one row per distinct pair (i, j, shift)
and a dense Float32 distance per frame, NaN when the pair is not a candidate on that frame. That cuts the 1.1 GB dump's
store about 6×, and retune stays exact.

**Decision for Track E:** the dense per-pair trace replaces the per-entry store. The candidate compaction step (E3's
design) is dropped.

## Memory on the 1.1 GB dump, measured (2026-11-30)

The owner saw about 3 GB in Chrome for the 1.1 GB dump and dropped frames. Measured at `a90e2471` (headless Chrome on the
Mac, `Runtime.getHeapUsage` per target including ArrayBuffer backing, the sampling heap profiler, and the RSS of
Chrome's processes; scratch `baseline/memory-load.mjs`). The config has an O–H bond rule and an Al–O polyhedron rule.
8,192 atoms, 4,001 frames.

| holder | measured | paper |
|---|---:|---:|
| bake worker: the per-entry candidate store (`Baker.frames`, i, j, shift and a Float64 distance per frame and pair) | **1,688 MiB**, still live 30 s after the bake | 63.2 M entries × 28 B = 1.77 GB |
| page: the frame store (Float32, `trajectory/store.ts`) | 402 MiB | 4,001 × 8,192 × 3 × 4 B = 393 MB |
| read worker, parse workers (11) | transient, freed by the read's end | none kept |
| V8 heaps (page 109 MiB peak, workers smaller) | about 0.15 GiB | |

Chrome's RSS peaked at 3.85 GB at the bake's end, about 1.5 GB above the live 2.1 GiB, and was still 0.6 GB above it
34 s later: freed transient memory (file chunks, parse buffers, the store's growth) that the system had not yet taken
back. The only main-thread stall was 1.49 s when the bake landed and the page rebuilt its scene. GC during playback was
not measured. With no bond or polyhedron rule (no bake), RSS peaked at 2.4 GB. The 234 MB run's store was 374 MiB with
its own config (the E3 estimate of 15.2 MB used the fallback rules).

**Decision:** Track E's dense per-pair trace comes next. It replaces the 1.69 GiB store with about 291 MB. After it,
the transient memory of the read is the next target.

### After the dense trace (2026-11-30, `82231435`)

Same run, same config (one run each):

| | before | dense trace |
|---|---:|---:|
| bake worker, backing memory at +30 s | 1,688 MB | 400 MB |
| Chrome RSS, peak | 3,942 MB | 2,941 MB |
| Chrome RSS, 30 s after the read | 2,879 MB | 718 MB |
| read end | 5.5 s | 6.2 s |
| bonds and polyhedra shown (bake landed) | 16.8 s | 8.3 s |
| longest stall | 1.49 s (scene rebuild on the bake) | 1.51 s (same) |

The trace is above the 291 MB estimate because a closed block keeps the slack of its last growth (up to 1.5×). Left: the
1.5 s scene rebuild when the bake lands, and the read's transient peak.

## Track G design (proposal)

Round 1 spike and design, 2026-11-30. The spike ran in node on the fork's node build (chemfiles.js 257d44e, copied to a scratch directory; the fork was not changed). Its code is scratch, not committed. Vendored files: web/vendor/chemfiles (scripts/vendor_chemfiles.sh).

### G.0 Spike findings

- **Count.** `Trajectory.size` (there is no `nsteps`). Exact at open for dcd and xtc. A 2,000-frame, 10,000-atom xtc opens in 4 ms.
- **Units and cell.** Positions and cell lengths are in Å for dcd and xtc (round trip exact). `cell.matrix` rows are the cell vectors: a along x, b in the xy plane, c with z > 0. That is the `lattice` row layout fastatoms uses. Shape 0 is orthorhombic and 1 triclinic (chemfiles' enum, read off the values).
- **Precision.** dcd is float32. xtc is exact for 9 atoms or fewer (stored uncompressed), and quantized to 0.01 Å (0.001 nm) for more: 1.23456 read back as 1.23000 with 12 atoms. xtc cell values are float32.
- **Cut files.**
  - A cut last frame is dropped silently: `size` counts the complete frames. `readAt(size)` throws `can not read file '…' at index N: there are N frames in this file`.
  - dcd also warns through `setWarningCallback`: `the file header claims 5 frames, but the file size indicate we have 4`. The header count (int32 LE at byte 8) is a usable droppedTail signal. xtc gives no signal.
  - A file cut inside frame 1 (60, 100 and 127 bytes of a 640-byte xtc) reports `size` 1, and `readAt(0)` throws `failed to read 72 bytes … reached end of file`. The count is wrong there, so open must read frame 1 and map that error to "no complete frame".
  - A dcd cut inside its header (0 or 100 bytes) fails at open.
- **Elements.** Not from dcd or xtc: names, types and atomic numbers are empty, and Z is 0. A PDB gives them through `setTopology(path)`. The in-memory route also works (`MemoryReader(bytes, "PDB")`, `frame.topology()`, `setTopology(topology)`). A count mismatch throws `the topology contains 3 atoms, but the frame contains 6 atoms`.
- **Timing**, 10,000 atoms × 2,000 frames, written by chemfiles, read in node:
  - dcd: 240.2 MB, write 0.2 s, open 1 ms, read all 1.42 s (0.71 ms/frame), readAt(last) 0.8 ms.
  - xtc: 71.5 MB, write 15.7 s, open 4 ms, read all 11.4 s (5.7 ms/frame), readAt(last) 5 ms.
  - Random access is cheap for both, so any worker can decode any frame range.
- **BlobReader** exists only in workers and was not run. `MemoryReader` gives the same size and readAt results on the same bytes.
- **Node needs the node build.** The vendored browser `chemfiles.mjs` fails to load in node (its `os.tmpdir` shim). Node tests need `chemfiles.node.mjs` and `chemfiles.js` as well.
- **Formats** in this build: DCD, XTC, TRR, TNG (read only), Amber NetCDF, and the text formats. Magic: xtc starts `00 00 07 CB` (big-endian 1995); dcd starts with int32 84 (LE) and `CORD` at byte 4. TRR's magic is 1993 (not checked).

### G.1 The source and the read job

- `ChemfilesFrameSource` implements FrameSource beside `TextFrameSource`, in a new `trajectory/binary-source.ts`.
- `open()` runs in the motion worker, which is a module worker, so it can own a `BlobReader`. Frame 1 is `readAt(0)`, read into the file's topology structure (§G.3). Its count error becomes "no complete frame".
- `index()` yields all refs at once, with no scanner: `size` is known, so the index message is exact. `end` is `{ frames: size, droppedTail }`.
- **Smallest change to the read job.**
  1. `FrameRef` stays the text type. A new `StepRef = { number, bytes }`, where `bytes` is the batch cutter's weight (text: `end - start`; binary: `file.size / size`). `read-job.ts` `add()` and `cut()` use `bytes`, not `end - start`. That is one line.
  2. `Batch.frames` gains a variant: `{ kind: "steps", file: Blob, from, to }`, with frame numbers in `[from, to)`. `batchBytes`, `frameTextIn` and `refusal`'s byte scan stay text-only, and `parse-batch.ts` branches on `frames.kind`.
  3. `parse-batch.ts` calls a new `decodeSteps` for the binary variant, in `trajectory/binary-decode.ts`. It opens its own `BlobReader` once per file (cached in the worker, closed when the read ends), reads each frame with `readAt`, copies its positions out, and builds `RawFrame`s: `lattice` from the matrix rows, `scaled` from the Cartesian positions by the inverse cell (no wrap), `ids: null`, `timestep: null`, `pbc` all true.
  4. `identity` is frame 1's, sent once per worker in a new `ParseSetup` message (pool-protocol.ts), not in each request.
- The coordinator does not change. `ids: null` is already allowed by `BatchFrame`. The identity check passes by construction, and the count check stays with chemfiles.
- The text path is unchanged. Gzip is not a case for binary (chemfiles does not read gzip here; verify).

Files: `trajectory/frame-source.ts` (Batch union, StepRef), `trajectory/read-job.ts` (weight), `trajectory/binary-source.ts` (new), `trajectory/binary-decode.ts` (new), `motion/parse-batch.ts` (branch), `motion/pool-protocol.ts` (ParseSetup), `motion/parse-worker.ts` (reader cache), `motion/entry.ts` (`openSource` picks the source by magic).

### G.2 Format choice

- Magic first, then the name, in the order `formats.py` uses for text: `bytes/magic.ts` reads the first 8 bytes. Gzip is checked first (as now), then binary magic, then the text sniff. A name never decides a binary file.
- One table, one row per format, in `trajectory/binary-formats.ts`: `{ name, chemfilesFormat, matches(head) }`. Rows: DCD (`DCD`), XTC (`XTC`), TRR (`TRR`, the same reader and tests, one more fixture; its magic to verify). The format is always passed to `BlobReader` explicitly, so chemfiles never guesses from the name.
- Out of round 1: NetCDF (free in the build, but Amber-only and not spiked) and TNG (read only, not asked for). Each is one row later.

### G.3 Topology and the two-file drop

- A binary file has no species. The drop carries a structure file the page already reads (POSCAR, extxyz, CIF, LAMMPS data). It gives the species, the count and frame 1's structure. Frame k's positions and cell replace its positions and cell.
- The pairing uses the existing two-file drop. A binary file is a structure file in `groupFiles` (its row comes from its magic, not from `readerFor`). In `sourcesOf` (`scene/drop.ts`): when exactly one binary file and exactly one other non-sidecar structure file are dropped, the other is the binary file's topology, carried in the existing `sidecars` slot of a `structure` source. Config TOML and JSON stay sidecars. Several structures plus a binary file keep today's behavior, with the binary asking for its topology.
- **Missing topology.** The binary tab shows, in the message line: `trajectory.dcd has no atom names, so it needs its structure: drop the POSCAR, XYZ or CIF of the same atoms with it.` A count mismatch shows `trajectory.dcd has 6 atoms, but POSCAR has 9`.
- Without the row or the pairing, a `.dcd` today gets the format card. The new row replaces that card for binary files.

### G.4 Lazy loading

- The module loads only when a binary file is opened. The motion worker already starts only on a trajectory (`motion-client.ts`). Its `openSource` picks the binary source by magic, so `chemfiles.mjs` is imported by a dynamic `import()` in the worker, and only then.
- Bundling: `build.mjs` copies `web/vendor/chemfiles/chemfiles.mjs` into `src/gemmy/viewer/` as a copied file, not a bundle, so esbuild does not inline 6 MB into `motion.js`. The import uses `new URL("chemfiles.mjs", import.meta.url)` in a non-literal `import()`, which esbuild leaves alone. The worker is a sibling of the copy, served from the same place as `motion.js`. A `gemmy-chemfiles` meta is needed only if the sibling rule fails on a served page.
- A single-file page cannot read a trajectory today (motion.js is a href, not inlined), so nothing changes for it.
- The wheel grows by 6.1 MB (0.83 MB gzip) unless the file is served from a separate source. Open question 2.

### G.5 Units, cell orientation, a cut-short file

- Units are Å on both sides. No conversion.
- Cell: the matrix rows are fastatoms' `lattice` rows (a along x, b in xy, c with z > 0). No re-orientation.
- Precision: dcd is float32; xtc is exact for 9 atoms or fewer and 0.01 Å beyond. Tests use 1e-6 Å for dcd and the 6-atom xtc, and 0.005 Å for a 12-atom xtc.
- Cut tail: `droppedTail` is known for dcd only, from the header count against `size`. For xtc and trr the page cannot tell a cut file from a complete one, so the note says "kept N frames" with no "dropped" claim. Walking the xtc frame headers (natoms and compressed length, a few bytes per frame) would close that; it is a G1 item, not in round 1.
- `timestep` is null (the spike did not check whether chemfiles exposes the dcd step).

### G.6 Tests

- Fixtures in `web/test/fixtures/binary/`, generated once from chemfiles and committed as bytes (each under 1 KB): a 6-atom `orth.dcd` (876 B), `orth.xtc` (640 B), `tri.dcd`/`tri.xtc` (triclinic), a 12-atom `twelve.xtc` (108 B, the quantization case), cut copies (`cut600.xtc`, `cut836.dcd`, `head60.xtc`), and an extxyz topology of the same atoms.
- Node read test (the `tests/test_ts_*.py` pattern: esbuild bundle of a `web/test` entry, run in node) with `MemoryReader` on the node build: size, readAt values, units, matrix, the cut counts and the frame-1 error, dcd droppedTail, `scaled` against a hand inverse.
- Browser test, written and not run on this Mac: a real `BlobReader` in a parse worker through `TrajectoryRead` on the fixture pair, frames equal to the node read within tolerance, no repeated transfer buffer, and the missing-topology message. It is in `--browser` only.

### G.7 Open questions

1. Topology: the dropped structure file (proposed), or chemfiles' PDB route with a PDB row? The contract is that atom i of the file is atom i of the structure; only the count is checked.
2. Ship `chemfiles.mjs` (6.1 MB) in `src/gemmy/viewer/`, so the wheel grows, or serve it from a separate source?
3. Node tests need the node build. Vendor `chemfiles.node.mjs` and `chemfiles.js` as a test-only tree?
4. License: the fork has no LICENSE file; package.json says BSD-3-Clause. Chemfiles upstream may be MPL-2.0 (verify) before any release.
5. xtc's 0.01 Å quantization above 9 atoms: acceptable for viewing?
6. Walk xtc frame headers for droppedTail (G1), or accept "no note" for xtc and trr?
7. Round 1 formats: DCD, XTC, TRR. Is NetCDF or TNG wanted later?
8. Gzipped binary files (`.dcd.gz`): out of scope?
9. A 4 GiB file: the fork's opt-in tests cover it; not verified here.
10. Parse lanes for binary: each worker compiles the 6 MB module. Measure before choosing the lane count.

## Track G decisions (2026-11-30)

The lead's rulings on §G.7. They replace the open questions.

1. **Topology.** A topology file gemmy's page already reads (POSCAR, XYZ/extxyz, CIF, LAMMPS data) gives the elements and the atom order, through gemmy's reader. A PDB or GRO topology is read by chemfiles (MemoryReader on the small file) for names, elements and order. One code path picks between them by format. A missing or mismatched topology gets a clear message that also names PDB and GRO.
2. **Module.** `chemfiles.mjs` (6.1 MB) ships as a separate file next to viewer.js, in the wheel and on the hosted site. It is imported dynamically, only when a binary trajectory is dropped. The 6.1 MB wheel growth is accepted.
3. **Node tests.** The node build that node tests need is vendored under `web/vendor/chemfiles/node/`. It stays out of the wheel and the site.
4. **License.** chemfiles is BSD-3-Clause. The vendor script copies the fork's `chemfiles/LICENSE` into `web/vendor/chemfiles/LICENSE`. SOURCE keeps naming the commit.
5. **xtc precision.** It is the writer's choice. The docs say so in one line: xtc positions are kept to the writer's precision (0.01 Å above nine atoms, in the writer's files).
6. **droppedTail.** Not for xtc now. For dcd, use the warning callback. A file cut inside frame 1 is "no complete frame".
7. **Formats.** DCD, XTC and TRR. NetCDF and TNG are out.
8. **Gzip.** A gzipped binary file is not supported. It gets a clear message, not a decode attempt.
9. **Over 4 GiB.** Trust the fork's tests. No work here.
10. **Lanes.** Binary reads use min(cores - 1, 4) parse workers, to bound memory (each one loads the module).

Round 2 builds §G.1 as written (StepRef, the steps Batch, decodeSteps with a cached BlobReader, ParseSetup), with the text path unchanged.

Each parse worker scans the XTC frame headers itself when it opens its reader. That costs time, not correctness, and the scan is left as it is for now.

## The freeze when the bake lands (2026-11-30)

The owner saw a hitch when bonds and polyhedra appeared on the 1.1 GB dump. A page CPU profile at `3917457c` (150 µs
sampling, scratch `baseline/freeze-profile.mjs`) put the stall at 1,620 ms: 1,371 ms was the wandering-image scan
(`scanWanderImages` → `wanderingShifts`, 8,192 atoms × 4,001 frames, almost always finding only the zero shift), 80 ms
the whole-run scene, about 120 ms three.js scene building (the polyhedron groups built twice), the rest GC. The scan
reads no bake data; it ran then only because `showWholeRun` first asks for its hits.

Fix (`38562ce9`): the scan skips the frames whose only shift is zero with a per-axis window test, frame-major (bench
1.5 s → 0.15 s, output deep-equal including edge cases), and the polyhedron groups are built once. Measured twice in
Chrome: the stall is 392 and 386 ms, and the bake lands at 6.6–7.0 s (was 8.3 s). About 185 ms of what is left is one
function (minified `iNe`, not yet mapped). Next, if it still shows: move the scan into the bake worker, which sees every
frame already, and send its hits with the bake.

## Keep in the box: an option for solvated MD (decided 2026-11-30)

The owner opened cobrotoxin (MDAnalysis test data: a GROMACS PDB with 19,385 atoms, 18,448 of them water, and a 3-frame
XTC in a 52.84 Å box). It showed one gray and spread outward. Two causes: GROMACS leaves the PDB element columns blank
(elements are now guessed from atom names, in the PDB/GRO work), and the viewer unwraps every atom into a continuous
path, then draws periodic images that wander into the box. That suits crystals, where atoms vibrate; diffusing water
drifts out of the box, and with frames far apart the minimum-image unwrap is a guess (the raw XTC moves atoms up to
82 Å between frames as they are wrapped across the box).

**Decision (owner):** an option, not a new default. A motion setting (config and style panel): positions unwrapped
(today, the default) or kept in the box. Kept in the box: each frame, every group is shifted by whole cells so that it
lies in the box. A group is a residue when the topology gives residues (PDB/GRO), else an atom, so molecules stay whole.
Wandering images are off in this mode. A bond or link between groups takes its pair shift corrected by the two groups'
shifts, so no bond is drawn across the box. Built after the PDB/GRO branch merges (it carries the residues).

## The window model (decided 2026-11-30)

The owner found the wrap/box/supercell/images/leaving settings tangled ("disentangle and make it more straight
forward") and chose the window model, written in docs/ui.md ("Style panel: the window model"): the box is a window, and
each frame shows what lies inside it; periodic axes repeat, non-periodic axes cut; bonds and polyhedra still pull in one
hop. One option, Keep molecules whole (residues, else bonded groups, else atoms). Removed: `cells.supercell` (a window
past [0, 1] replaces it), `motion.images` and `motion.leaving` (the window is images on and leaving off), and the
planned `motion.positions` (Keep molecules whole replaces it). Given up: a trajectory that follows atoms continuously
away from the cell.

Steps, after the no-cell branch merges (it carries the per-axis defaults and the made-up box):
1. Contract (its own commit): the config keys; the box in cell fractions; the Python compile and the TS twin; the
   examples and golden files updated deliberately.
2. Trajectories: the window rule per frame (today's images-on/leaving-off paths, with the options gone).
3. Keep molecules whole, static and per frame.
4. The panel, as drawn in docs/ui.md, with the Cell section moved to right after View (View, Cell, Atoms, Bonds,
   Shapes, Motion), and the View toggles Unit cell and Display box in place of Cell box, and the condensed type for
   panel labels and header summaries (docs/ui.md, "Condensed type in the style panel").

## The color model (decided 2026-11-30)

A top-down audit found colors with five owners: scheme tables, element_styles, elements, rule colors, and a
page-only "automatic" set that lives outside undo, export and import. Derived colors were written into the config as
if chosen. Ten bugs followed from it: shapes frozen after any edit, a scheme switch that does nothing after an import,
a global scheme set against per-tab colors, undo restoring colors but not the scheme, stale reset dots, exports
baking derived colors, and the CLI rendering gray where the page used the scheme. The owner adopted the audit's model,
now in docs/ui.md ("Colors: the config holds only choices").

Steps, after element-rules merges, since both touch rules and detection:
1. Contract, in its own commit: a `[scheme]` table (`atoms`, `bonds`); optional rule `color` (absent: follow); the Python resolver
   reading the shared scheme tables. The goldens change in that commit only.
2. One resolver in TS (`styleOf` and `centerColorOf` merged), with Python–TS parity tests. Bonds take a bond color
   scheme (owner): `scheme.bonds = "atoms"` (the default; two half-cylinders in the end atoms' resolved colors) or
   "gray", beside `scheme.atoms`; a rule's own color wins. On the page and in the Blender render (scene bonds then carry
   two materials or a split flag; a scene contract change in the contract commit).
3. Open and detection stop writing colors; the scheme dropdowns write only `[scheme]`.
4. Delete the automatic sets, `recoloredModel` and the color parts of `detectedValues`; reset dots remove the field.
5. The per-tab `[scheme]` table in the config; the one-time "Reset colors to scheme" action.
6. docs and README. The parked scheme-cycling browser test (branch scheme-wip) becomes the regression test.

### The color model, as built (branch color-model, 2026-11-30)

- **Shared tables.** The scheme files moved to `src/gemmy/schemes/` and the radii to `src/gemmy/element_radii.json`
  (the wheel carries them); `color_schemes.py` and `compile/color-schemes.ts` read the same files. Auto's rule
  (VESTA for any periodic axis in the file, else Jmol) is `resolve_scheme` and `schemeOfPbc`.
- **Scene version 4.** A bond colored by its atoms is one primitive: `material_id` is the half at a, `b_material_id` the
  half at b (null when both halves would be one material, or the rule has its own color, or the scheme is gray).
- **One resolver per side.** `resolve_style` / `styleOf`: label, element style, scheme table (color and radius),
  `elements.default`, built-in. `shape_color` / `shapeColorOf` and `Coloring` give a shape its center label's color (a
  ring or cluster: its first atom name; `match = "elements"` names are elements). Motion's new bonds and polyhedra use
  the same `Coloring` (`ResolvedConfig` carries the resolved scheme id).
- **Parity.** `tests/test_ts_compile.py` runs every fixture and small example three times, as written, with
  `scheme = {atoms = jmol, bonds = gray}` and with `{atoms = vesta}`, in both compiles.
- **Findings and decisions of the build** (the lead may overrule): an element the scheme lacks (the dummy X) is the built-in
  gray 0.8, no longer the 0.5 gray the old `default` entry gave (opening writes no colors); a "default" entry no longer
  overrides the scheme's radius for a known element (the layer order is the design's); a ring takes its first atom
  name's color, not the most common label's; a bond rule's Color row shows the material's gray while it follows the
  scheme (by atoms there are two colors); Reset colors to scheme leaves bond rule colors alone (the design names
  `element_styles`, `elements` and the shape rules); `setLabelElement` no longer seeds `element_styles`. The page has no
  config undo yet: the browser test restores the earlier config object, which is what an undo does.

## Window model, steps 3 and 4 built (2026-11-30, branch cell-panel)

Built: Keep molecules whole (`cells.whole_molecules`; static compile in Python and the page, trajectory window scans by the
molecule's center), the panel order, the Cell and Motion sections as drawn, the Unit cell and Display box toggles, the condensed
labels. Choices the design did not fix:
- Residues exist only in the page (PDB, GRO, topology files read by chemfiles; the atom's residue is the index of the residue's
  first atom). Python has no residue reader, so its molecules are the bonded groups.
- A bonded molecule is unwrapped along a spanning tree of the bond graph, so a component that wraps round the cell (a crystal)
  gets a center that depends on the walk. The option is for molecular systems.
- A trajectory tests each atom by its molecule's frame-0 center moved by the molecule's mean displacement (compile/motion-molecules.ts);
  the molecules come from frame 1's bonds and are passed to the session with the scene.
- Scene version 4: `cell` is the unit cell and `display_box` the window. The viewer's abc triad and the readout now use the true
  lattice (before, a window scaled them).
- The traced SVG draws the unit cell only; the page's PNG shows both outlines.
- The long labels ("Display box from", "Keep molecules whole") wrap in the narrow label column; a 140 px value column would fit them.
