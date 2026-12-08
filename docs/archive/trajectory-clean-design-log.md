# Trajectory clean design: status, build plan and dated notes

Moved verbatim from `docs/plans/trajectory-clean-design.md` (release 2, step 3): the original title, status note and
opening paragraph, then sections 8 to 10 and every note after them. The live design is `docs/plans/trajectory-clean-design.md`.

# gemmy trajectory viewer: the clean design (top down)
> Status (owner, 2026-11-29): accepted with the recommended defaults in §10 (1: Python mirrors the TS machines now,
> the fastatoms C++ port later; 2: emit a frame when it completes; 3: exact dump row width; 4: step by loaded frames,
> seek and clock by the hold limit; 5: drop MAX_WORKERS, keep 4 MB batches pending a second-machine table; 6: signals
> as the one store; 7: the head is the scanner's first push; 8: measure the in-band pairs first; 9: chemfiles topology
> later; 10: Hypothesis, about 200 examples in check.sh; 11: port when stable; 12: FrameRef union with G0). Tracks A–C
> start first. Findings are triaged: real bugs on realistic inputs only, no malformed-file hardening.


Read-only design. I read CLAUDE.md, motion.md (§10–11), reader-contract.md (R1..R37 and R-a..R-o), ui.md, audit4/5-rules.md with the triage, the tails of codex-motion-3/4/5, patchwork-review.md, and the code you listed at tip 2c5b781c. `readability-review.md` is empty (0 bytes). `docs/plans/upstream.md` does not exist in this worktree, so the chemfiles and vesin notes below come from your brief plus motion.md §11. I ran nothing. Anything I could not check is marked "verify".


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
