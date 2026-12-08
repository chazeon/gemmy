# The run engine against R47: review and one proposal (lead, 2026-12-05)

The owner asked for every part of the engine design to be checked against R47 (the compile is a data stream of
differences, with keyframes) before more code is written. This is that check, plus one proposal.

## What runs today, per stage

The v6 run (`web/src/build/engine/run.ts`) goes through these stages, all in the motion worker. The times are per frame
at 4,998 atoms, from the 4c.P1 profile.

| Stage | Shape of its output | Cost per frame | Against R47 |
|---|---|---:|---|
| Search (`run-candidates.ts`) | candidate pairs per frame | 24 ms | full search every frame; v5 used a skin list (2.4 ms) |
| Machines (`run-machines.ts`, `machines/`) | bond and link **runs** | 25 ms | already intervals; string-keyed maps rebuilt per frame |
| Epochs (`run-epochs.ts`) | hull occurrences, **runs** | 15.5 ms | already intervals |
| Image runs (`run-images.ts`) | atom image **runs** | 4 ms | already intervals |
| Per-frame facts (`run-facts.ts`) | one full `FrameFacts` per frame | 24 ms | **breaks R47** |
| Per-frame assembly (`assemble-frame.ts`) | one whole document per frame | 246 ms | **breaks R47** |
| Merge (`run-assemble.ts`) | documents diffed into segments | 58 ms | **breaks R47** |

The stream builds every frame's document once, and then the settle searches every frame and builds every document a
second time (R34.3). The settle also holds every document in memory at once.

The finding: the first four stages already produce intervals, which is the data stream R47 asks for. The engine then
throws that shape away. It expands the intervals back into one whole document per frame and diffs the documents to
find the intervals again. Those last three rows are 83 percent of the time and all of the memory.

## How v5 was fast

At 1e6c6f70, v5 worked like this:
1. Frame 1 was compiled in full, once.
2. Pass 1 found candidate pairs with a skin list and per-kind cutoffs, in the parse workers, into a compact trace.
3. Pass 2 turned the trace into each pair's alive runs, in typed arrays.
4. `motion-topology.ts` built the whole-run scene **directly from those runs**: "the frame 1 scene plus the bonds and
   polyhedra that form later … with the frames each primitive is alive on."

No per-frame document existed. A retune reran pass 2 over the trace, with no new search. The whole interval assembly
took about 1,500 lines.

## The proposal: interval assembly

Keep v6's keys, records, wire and the stages that already give intervals. Replace the last three rows with an interval
assembler, in the shape of v5's `motion-topology`.

1. **Frame 1 is the keyframe compile.** The static compile (`compileStructureFrame`) runs once, on frame 1, and seeds
   the record set. Later keyframes are optional checkpoints (point 5).
2. **Records come from intersecting intervals, not from frames.** Each record's segments are built directly from the
   stage runs:
   - an atom image: its image run, minus the frames it is far;
   - a bond: its machine run, intersected with both ends being drawn (a pulled end counts, with the one-hop rule);
   - a polyhedron: its hull occurrence;
   - a cluster: the intersection of its member bonds' runs;
   - an arrow: its atom's drawn runs, minus the frames a hull covers its center.

   This is v5's `intersectRuns`, applied to v6's keys.
3. **Geometry is checked only on events.** Some choices depend on positions: the completion winner, an adaptive hull's
   faces, a ring's flatness, the window cuts under centering. They are evaluated on frames where one of their input
   intervals starts or ends, or where the skin list reports that a distance crossed the relevant boundary. Other frames
   cost nothing.
4. **One pass serves the stream and the settle.** The stream appends to one trace (candidates and pair observations).
   The settle and every retune rerun the machines over that trace, as v5's `retune` did, with no second search. A paint
   edit only restyles, as it does now.
5. **Frames are offsets, with keyframes.** Detailed in the next section.
6. **The page installs differences only.** A delta appends new slots and extends open ones. It does not rebuild piece
   descriptions or revisit old slots. Today the page install costs 32.9 s at 53k atoms, against 8.6 s for v5; it gets
   its own measurement.
7. **The full per-frame compile becomes the test oracle only.** `run-facts.ts` and the per-frame `draftFacts` loop
   leave the production path. A differential test compares the interval run with the full per-frame compile at every
   prefix.

## Frames as offsets, and keyframes

**Memory today.**
- The page keeps every decoded frame, at 24 bytes per atom per frame (`RunStore.frames`: Float32 fractions plus Int32
  image flags).
- The worker keeps a Float64 copy of every frame (`frameSourceOf`).
- The settle keeps a whole document per frame on top of that.

At 10,000 atoms, the frames alone come to 240 KB a frame, so 10,000 frames make 2.4 GB on the page before anything
else. That cannot load.

**Who needs a frame, and when.**
- **The compile reads each frame once, in order.** After a frame's events are found, the compile drops it, as v5's
  `Baker.push` did ("the frames are read here and not kept"). Its geometry checks read positions only on event frames,
  in the same pass.
- **The page needs positions for the frames it draws:** the play head's frame and the next one, for the smooth
  in-between. Records come from the segments, which already answer for any frame.

**Offsets.** The scanner already records each frame's byte range (`FrameRef`: start, end, governing header), and a
plain file is read as Blob ranges (`FrameSource.seekable`, `batchOf`). So the page keeps every frame's ref, not every
frame:
- When the whole run fits a memory budget, all decoded frames stay, as today. The budget is a named constant, sized
  from atoms × frames × 24 bytes.
- Above the budget, the page keeps a window of decoded frames around the play head. Playback prefetches the next
  batch ahead of the head. A seek decodes the batch at the target from its byte range. Nothing rescans the file.

**Keyframes.** A frame's own bytes are not enough to place it. The unwrap (R17, `unwrapStep`,
`normalize/normalize.ts:170`) carries each atom's whole-cell image count from the previous frame, so frame k's
unwrapped positions depend on every frame before it. That carried state is what a keyframe holds. Every K frames, the
read stores:
- the frame's ref;
- its image flags (Int32, 12 bytes per atom);
- the unwrap's carried state.

To decode frame j, the read decodes forward from the nearest keyframe at or before j, at most K − 1 frames. At
10,000 atoms with K = 64, keyframes cost 120 KB per 64 frames, about 2 KB a frame, against 240 KB a frame for holding
everything. Formats that store image flags in the file, such as LAMMPS dumps with `ix iy iz`, still use the same
keyframes, because the unwrap is molecule-aware.

The compile keeps keyframes of its own: every K frames, the stage state (machine states and open runs, in typed
arrays). A retune or assembly edit then re-reads the frames from their offsets and replays the stages. It keeps no
per-frame trace, which for a dense run would be as large as the frames. A paint edit touches no frames at all. When
the run fits the budget, the trace stays in memory and a retune replays it, as v5's `retune` did.

**Gzip files cannot seek.** A browser's `DecompressionStream` cannot restart in the middle of a stream. A gzip run
that fits the budget keeps its frames, as today. Above the budget, a seek re-streams the file from the start. Random
access into gzip, by storing the inflater's 32 KB window at each keyframe the way zlib's `zran` does, needs an inflater
gemmy controls. That is a later step and goes on the upstream list.

## What was designed before and lost (lead, from the archive)

The bounded-memory design existed before phase 4. It was dropped when the phase-4 end state was written, and
`data-model-audit.md` P1.4 flagged the loss. It comes back here.

- **`docs/archive/motion-log.md` §11.5 (2026-11-28):**
  - Small runs keep every frame as Float32, under a 256 MB budget.
  - Large runs keep a window of ±64 frames around the play head.
  - The coordinator keeps the frame index (byte offsets) and the **image events**: for each atom, the frames where its
    unwrap image changes, which are few.
  - A far frame is re-parsed from its byte range and unwrapped from the image events. It needs no forward decode.
  - gzip keeps every frame in the coordinator.
- **§11.10 (2026-11-29)** pinned the window contract: run generations, the seek request and reply, and what the
  coordinator keeps. It was never built; no `kind: "window"` message exists in any code commit.
- **16-bit coordinates** were named in §11.3's 1.1 GB measurement as the alternative to the window ("memory … needs the
  frame window (§3) or 16-bit coordinates"). Float32 was chosen instead, and 16-bit was never built.

What changes in this proposal because of it:
1. **Image events replace the full read checkpoints.** Frame j's unwrapped position is its wrapped fraction from its
   own bytes plus its image count. The image events give that count for any j by a search per atom, so any frame
   decodes alone, with no forward replay. The checkpoint table stays as the seek index of byte offsets. A full
   normalized checkpoint is kept only where events cannot rebuild the state (to be shown by step 3's test).
2. **The page holds drawing frames in 16 bits.** A fraction of the cell in 16 bits is 1/65,536 of the cell: 0.0003 Å in
   a 20 Å cell, far below what is visible. Image counts come from the events. That is 6 bytes per atom per frame
   instead of 24. The compile never reads these: it works from the file's own precision in the worker, so no cutoff
   decision changes.
3. **The window and the budget are as in §11.10:** ±64 frames, re-parsed by byte range, with gzip held in the worker.
   §11.10's request, reply and generation rules are the contract for step 6.

## Lessons from video encoding (owner: "all the lessons learned from a video encoding problem")

A trajectory viewer has the same problem as a video codec: a long sequence of mostly similar frames, played,
scrubbed and seeked under a memory budget. The engine takes the codec's answers.

| Video | gemmy | What it decides |
|---|---|---|
| Encode once, decode cheaply many times | The worker compiles (encodes). The page only applies the stream and pushes offsets to the GPU (decodes). | No compile work on the page per frame. The page install must cost in proportion to the differences (point 6). |
| I-frame (keyframe) | Frame 1, and a full checkpoint every K frames | Seeking and edits start from the nearest keyframe. |
| P-frame (difference from the previous frame) | The records that start or end at a frame | Every other frame is only its differences. |
| Motion vectors | Atom positions, as offsets from the frames | Moving atoms are not compiled. |
| Residual near zero on a still scene | A frame with no events | It costs only the event check. |
| Scene cut: the encoder inserts an I-frame | A frame where many records change at once (an edit that changes the window, a burst of bond changes) | When a frame's differences exceed a share of the live records, store a keyframe instead. Keyframes are adaptive, not only every K frames. |
| GOP length and closed GOP | K, and keyframes that need nothing before them | K is chosen from the memory budget and the seek cost (decode at most K − 1 frames). A keyframe holds everything needed to continue: the unwrap's carried state, the machine states, the open runs. |
| Seek index (MP4 `stss` sync-sample table, Matroska cues) | A keyframe table: frame number, byte offset, offset of the stored state | A seek is a binary search in the table, then a forward decode. Nothing rescans the file. |
| Decoded picture buffer, prefetch | A window of decoded frames around the play head; the next batch prefetched while playing | Memory stays bounded however long the file is. |
| Scrubbing shows the nearest keyframe while the slider moves | During a drag, draw the nearest decoded frame; on release, settle exactly (R36) | Scrubbing never waits on a forward decode. |
| Encoder lookahead, B-frame reordering delay | Debounce and hysteresis need m frames ahead before a bond change is final | The stream publishes provisionally and settles behind by at most m frames (R27, R34). |
| Two-pass encoding | The first pass streams provisional output; the settle is the second pass, with history | The second pass replays the first pass's trace or its keyframes. It never searches again. |
| Rate control under a bit budget | Memory control under a byte budget | One named budget decides between holding all frames and keeping a window. |
| Error resilience: resync at the next keyframe | A read that fails keeps every complete frame (R45) | A damaged frame costs that frame, not the run. |
| Fragmented MP4: playable while still downloading | The page plays the accepted prefix while the read streams | Already true (R27). Keyframes make each fragment seekable. |
| Quantization | 16-bit fractions of the cell for the page's drawing frames | This release: 6 bytes per atom per frame, 0.0003 Å in a 20 Å cell. The compile keeps full precision. |

Two parts of the design change because of this table:
- **Keyframes are adaptive.** A burst of changes stores a keyframe, instead of a long difference that a seek would
  have to replay.
- **The keyframe table is the seek index.** Frame number, byte offset and the stored state's offset live in one
  table, as `stss` and cues do in video files. A seek is a binary search in that table.

## Why it is fast

Per frame, the work left is search with a skin list, the machines in typed arrays, the image runs, and the epochs. The
profile measured the skin search at 2.4 ms, the machines at 25 ms (string maps, before typed arrays) and the image
runs at 4 ms. The epochs, at 15.5 ms, run only on link changes once hulls are checked on events. The total comes to
about 10 ms a frame at 5,000 atoms, against v5's roughly 13 ms (1.53 s minus the 1.0 s first frame, over 40 frames).
Assembly then costs in proportion to the segments, about 46,000 for the whole run of that file, instead of 41,000
records per frame.

Memory holds the frames (or their offsets), the trace and the segments, never a document per frame.

Large files scale the same way: the per-frame cost is the neighbor check, and everything else follows the number of
events. At 10,000 atoms that comes to tens of milliseconds a frame, not 1 s.

The numbers above are estimates from the profile. The acceptance is R44 and R46: every file no slower than v5, measured
against 1e6c6f70, with both timing tests back at full size.

## What it costs

- **New:** the interval assembler, plus an event list for the geometry choices. v5's version was about 1,500 lines;
  v6 adds clusters, arrows, far atoms and centering on top of that.
- **Out of production:** the per-frame path (`run-facts.ts` frame facts, the `draftFacts` loop, `mergeFrames`). It
  stays as the oracle.
- **Unchanged:** the wire, the keys, the scene file, the page's slot layout, the machines' rules and the static
  compile.
- **Superseded:** the P2c design revisions 1 and 2. They tried to make the per-frame path incremental, case by case;
  this proposal removes the per-frame path instead.

## Codex review (2026-12-05): HOLD as written, GO on the interval architecture

The review, kept as written. Its record table is the interval rule book for step 4. Its section 4 is the step plan.
The lead decides two open points now:
- A read checkpoint is post-frame and stores the normalized frame in full: fractions, flags, lattice and origin, 24 bytes per atom. That makes it exact by construction.
- R45 is already done, on branch `worktree-agent-aea30a28efae5b4c0`, so step 3 adds only seekable replay.

The decisions held for step 6 are the checkpoint cadence, the joint memory budget, trace retention versus re-read, oversized gzip, and the protocol changes for offset replay.

**HOLD the proposal as written. GO on the interval architecture.** R47 permits per-frame event detection. Stable pair intervals alone cannot tell you when the oracle changes a record. Seed frame 1 through the run’s placement and history rules, using the same record producers as the replay.

### 1. Interval rules against the oracle

All intervals are half-open. Apply simultaneous events together and keep a point live until its last contributor leaves.

| Record | Rule, mismatch, and event that fixes it |
|---|---|
| **Atom image** | **Incomplete.** Start with selected placement runs, including ref shells. Union sites contributed by initial bonds, clusters, drawn hulls, completion and arrow shells. Keep points for hidden or covered sites, suppress their spheres. A selected A can pull B in even when B has no placement run. Emit contributor changes, plus window, Cartesian-limit, far, copy and selection transitions. A centering shift can move a stationary atom across a cut. |
| **Bond** | **Partial.** Intersect each rule’s machine run with non-far endpoints and both initially shown images for strict selection or `complete: none`. A pulling rule needs either initially shown end and contributes the other, one hop. Add completion winners. Closing bonds intersect eligible machine runs with both **finally drawn** images and add no sites. Apply bond coverage and style visibility. If A–B stops pulling B and B loses its last contributor, a stable B–C closing bond ends. Emit that loss and coverage changes even when B–C’s machine stays on. |
| **Polyhedron** | **Partial.** Intersect occurrence with eligible center-image runs, including `image_centers`, highlight fallback and hull style visibility. A drawn hull contributes center, ligands and each ligand’s nearest eligible completion partner per rule, with Float64 distances and oracle tie order. Two partners can swap rank inside unchanged cutoffs. Emit winner changes. Stable ligands can also go from collinear to drawable or change adaptive faces. Detect geometry changes there, lock the first drawable faces in a settled locked epoch, and preserve history-off topology payloads. |
| **Cluster/ring** | **No.** Use the cluster rule’s graph to derive finite components or shortest cycles, then size, geometry, centroid-image placement and strict selection. A new chord can remove a square from the shortest cycles while all four sides survive. A ring can pucker with its graph unchanged. Emit adjacency, flatness, face and centroid-window changes. |
| **Arrow** | **Partial.** Intersect vector eligibility with the pre-closing drawn set or ordered displacement/highlight shell groups. Shells also contribute points. Apply visibility and center coverage when `include_hidden` is false. A shell corner can cross the plane where its vector becomes inward, changing tail to tip. Emit group, eligibility and anchor-sign changes. |
| **Unit cell / display box** | **Omitted.** Sample the unit cell from lattice data and carry origin and translation in the header. Sample the display box from the window and lattice, using visible sphere extrema on uncut axes. A cell can shear or an extreme sphere can move with every record key unchanged. Use sample inputs for these changes, including R36 interpolation, with no topology writes. |

### 2. Speed

**10 ms is a target. Parity is unproven.** At 5k, the measured 2.4 ms v5 skin pass plus 4 ms v6 images leaves 3.6 ms for machines previously measured at 25 ms, plus geometry and publication. The history-off hull pass alone measured 15.5 ms. A skin list reduces search rebuilds. Moving geometry still requires predicate checks, and dense gas still visits many pairs. Cell deformation, fragment churn, large image windows, and replay after trace eviction can erase the gains. v5’s packed trace also allocates distances across distinct-pair rows and frame blocks.

The single-run browser profile already has v6 first draw at 2.06 s versus v5 **settled** at 1.53 s for 5k. Full gas has roughly 4.6 ms per remaining frame after v5 first draw, and the 53k case logged 32.9 s in page long tasks versus 8.6 s. Measure first draw, decode, worker, transfer, install and settle on every R44 case. R46 allows zero gap.

### 3. Checkpoints

Use a **post-frame** read checkpoint. Store the normalized fractions, flags, lattice and origin, or prove that re-decoding the checkpoint’s bytes plus stored carry reconstructs that exact state. `carriedInto` uses previous unwrapped coordinates and both cells and origins. A full position checkpoint costs 24 bytes/atom before metadata, twice the flags-only estimate. Share the frame-1 `NormalizeContext`, including canonical IDs, convention, periodic axes, made-up cell and the unwrap forest. Keep each XDATCAR ref’s governing header and split replay batches at header changes. Binary uses step refs. LAMMPS wrapped triplets with image flags are exact anchors in `isExact`; subsequent wrapped frames still need the forest.

Compile checkpoints also need the skin reference, active machines and adjacency, pending debounce gaps/runs and EOF handling, fragment/image state, centering carry, hull epochs, and live contributions with open fact segments and publication order. Debounce can revise earlier boundaries. Keep unresolved input and stage cursors, or replay from before that window. Edit replay starts at the nearest **compatible** checkpoint. A global tuning change can invalidate downstream state from frame 1. Candidate distances alone cannot replay changed hulls, completion or placement.

### 4. Green commits

**1. GO — Oracle tests.** In `web/test/engine`, compare `applyDelta` and `RunStore` at every history-off prefix and settled output against history-on `compileRun`. Cover the table’s counterexamples, fact splits and paint, ordering, materials, warnings, headers and sampled output.

**2. GO — Search and machines.** In candidates, machines and motion search, port batched v5 skin search and numeric pair IDs while preserving v6 reach, far masks, unwrapped shifts and Float32 cutoff semantics. Test deformation and cutoff equality against existing stages. Keep callers on the current path until cutover.

**3. GO — Read replay and R45.** In scanner, normalizer and trajectory reader, retain complete refs before failure, drain the playable prefix, and prove seekable replay equals sequential normalization across header and cell changes. Steps 1–3 can run concurrently on disjoint files.

**4. GO — Inactive interval producers.** After 1, implement the table in new engine modules with incident indexes. Test checkpoints by comparing resumed output with uninterrupted output. Emit ordered fact and payload writes, including extensions that close within a batch, with owner and topology writes together.

**5. GO — Page install.** After delta fixtures from 4, on disjoint view files, append slots only for new variants and extend existing ranges in place. Preserve dash counts from joined segment starts, gap-filled reach and R36’s `k`/`k+1` sampling.

**6. HOLD — Cutover and release.** Wire one producer pipeline into stream and settle, keep paint search-free, and remove production frame drafts. Restore 400×1200 and `LARGE_CELLS=22` in the timing tests. Open decisions are the checkpoint cadence and joint memory budget, observation retention versus reread on large settles, seekable backing for oversized gzip, and the internal protocol changes needed for offset replay under R27. Require prefix parity and every full-size timing gate before release.
## Seekable gzip: where the inflate runs (measured 2026-12-05)

The owner asked whether copying out of wasm could make a wasm inflate slower than today's path. A benchmark answered it
(desktop i7-14700K pinned to four cores, node v26.8.2, Emscripten 7.0.1 with its zlib port at `-O3`, gzip -6 synthetic
files: a 1,029 MB LAMMPS dump of 3,700 frames and a 1,100 MB extended XYZ of 8,500 frames; median of 3; full tables in
the session notes, `gzip-seek-bench.md`). MB/s of plain output:

| Path | dump | extxyz |
|---|---|---|
| native `DecompressionStream` | 307 | 289 |
| wasm zlib, nothing copied | 427 | 404 |
| wasm zlib, copied out per 4 MB | 410 | 391 |
| wasm zran index pass, a window every 4 MB | 412 | 392 |
| fflate (pure JS) | 182 | 157 |
| end to end with the TS scanner: native | 314 | 290 |
| end to end: wasm, copied out | 236 | 236 |

- **The copy out of wasm is small:** 3–4%, about 95 ms per GB. A bare memcpy out of wasm memory runs at 24 GB/s.
- **Wasm zlib is faster than node's native inflate**, 1.39×. Chrome's native inflate is not measured.
- **The end-to-end gap is threading, not the copy.** Native inflates on its own threads while the scanner runs, so
  the scan is hidden. The wasm inflate and the scan ran in series on one thread. The inflate belongs in a worker.
- **The index pass costs about 3%** over a plain inflate. A window every 4 MB is 8.3 MB of raw windows per GB of plain
  text; every 1 MB is 33 MB.
- **A restart is the inflate rate alone:** 2.2 ms for the next 1 MB, 8.6 ms for 4 MB, bit-exact at 100 random points.
- **fflate is 2.3–2.6× slower** than wasm zlib and cannot restart.
- **The old finding that fastatoms' wasm scanner was slow because of the copy is wrong.** The boundary is at most 3–4%
  of its time; the cause is inside the scanner, not profiled.

Not measured: Chrome, the Blob fetch behind a restart, compressed windows, multi-member gzip, a worker overlap.

So a small zlib wasm of gemmy's own, in the read worker, beside the TS scanner, costs nothing measurable over today and
makes gzip seekable. It needs no zlib in fastatoms.

## Step 5: the GPU places what moves (measured 2026-12-05)

Commit cf5ae3c0. Desktop, a trajectory playing at speed 0.25 (`web/e2e/draw-bench.spec.ts`, `GEMMY_BENCH=<atoms>`).
Draw is the time placing a frame; task is the whole page task per drawn frame; upload is what WebGL sends per frame.

| atoms | version | draw ms | render ms | task ms | upload |
|---|---|---|---|---|---|
| 20,480 | v5 | 27.1 | 7.0 | 36.0 | 21.9 MB |
| 20,480 | before step 5 | 131.5 | 1.2 | 164.8 | 15.0 MB |
| 20,480 | step 5 | 0.08 | 0.15 | 8.4 | 87 KB |
| 53,240 | v5 | 72.1 | 24.1 | 106.0 | 60.4 MB |
| 53,240 | before step 5 | 332.4 | 5.8 | 495.8 | 37.8 MB |
| 53,240 | step 5 | 0.18 | 0.19 | 50.3 | 598 KB |

With no selection, the task is 5.3 ms at 20k and 1.7 ms at 53k (v5: 35.7 and 92.5). The rest of the task time is the
card of the selection the page opens with: each drawn frame samples the whole run (`committedDocument()` through
`sampleRun`). **Owed in step 6:** the card samples only the selected entity.

Screenshots against the CPU path, within one pixel: 0, 1 and 0 differing pixels of about 120,000–132,000 covered, for a
static scene, a paused trajectory and a frame mid-interpolation. Hard edges and outward faces are decided in the
shader from the placed corners, so a fold costs the CPU nothing. The CPU path stays for picks, the SVG trace and the
reference.

## Owed in step 6: no swap at the end of a read

Until step 6, a read shows the history-off run while loading and swaps in the settled run at the end of the file, so the
picture can change then: images near the window faces (no band while loading), bonds that flicker (no hysteresis or
debounce while loading), and hull faces (rebuilt per frame while loading, locked after). Two browser tests now wait
for the read's end before comparing (fb3a5563, 37ff7357) because they sampled across that swap. Under R50 the stream
is the settled run, so nothing changes at the end of an ordinary read. Step 6 removes both waits and adds a test that
the drawn records of every final frame are unchanged when the read ends.

## Codex's speed review of step 4b (2026-12-05)

The owner asked for Codex's view on where speed is left. The full review is the session note `speed-codex.md`. For the
walk to beat v5's 2.65 s after a 445 ms first frame, each later frame gets 7.4 ms for the worker, decode, transfer and
page together; search and machines take 1.7 of it. Budget: step ≤ 3 ms, stages ≤ 1.7 ms, drain ≤ 0.4 ms.

1. **Split hull invalidation from bond invalidation** (5–7 ms on the walk). Every bond flip marks every hull with
   either end as a ligand, and re-evaluates its ligands, completion partners and faces. Only completion-enabled
   ligand/rule pairs need a bond subscription; faces are computed once per occurrence.
2. **Apply boundary changes directly** (5–7 ms). One pull start costs 15–17 map operations plus descriptors, tuples
   and keys per instance, then a sort and a deep payload compare at commit. Dirty id queues, typed contributor counts
   that propagate only zero crossings, ranks at registration, interned facts and variants.
3. **Bound stage history** (1–2 ms): debounce scans past runs; keep only unresolved candidates.
4. **Memory.** The bench keeps every normalized frame itself; measure in interval mode before blaming the engine.
   The worker keeps per-frame cell metadata, past image runs and snapshots, seen edges, and each record's raw payloads
   beside its joined spans.
5. **Frame 1** (100–250 ms at 5k): the opening searches and steps frame 1 twice and sorts a membership graph.
6. **The page** (step 6): pieces rebuilt on close, faces stringified, every solid variant expanded into GPU buffers.

Sent to step 4b with R51.
