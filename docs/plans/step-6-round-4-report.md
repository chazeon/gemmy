# Step 6 round 4

## Visibility

The page applies eye changes to the layout in the control event. The next draw masks or unmasks the records the layout still holds. An active solid keeps its triangle and edge regions through a toggle, so showing it again only writes its visibility flags. The worker's exact replay still resolves covered bonds, pulled ligands, completion and placement. The Visible objects switches continue to set the visibility of their whole mesh groups directly.

The edit-replay harness checks a polyhedron hide before the worker receives the edit, both during and after the read. It also checks that an immediate show restores the same owners and solid regions, that covered bonds return with the exact replacement, and that the atom-element visibility change also used by Show center atom takes effect before replay. The final publications in these cases equal the edited `compileRun` oracle. A Chrome test holds the worker opening and verifies that an element eye also hides and shows the static head already on screen.

Headless Chrome measured the real tab edit and the first canvas draw that reflected it, at frame 40 of the 8,192 × 4,001 synthetic dump from `scripts/gen_bench_dump.py`. The visibility run used an Al–O window of 0.40–2.30 Å to produce visible solids. The show followed the first hidden draw. The benchmark counted animation callbacks and checked the solid slots and config and style revisions at the draw.

| When | Hide | Show |
| --- | ---: | ---: |
| During the read, run 1 | 1 animation frame, 31.8 ms | 1 animation frame, 13.4 ms |
| During the read, run 2 | 1 animation frame, 21.1 ms | 1 animation frame, 17.9 ms |
| After the read | 1 animation frame, 20.9 ms | 1 animation frame, 17.9 ms |

A normal read publication could land during the measurement. Both visibility changes reused the same layout and drew before any publication for the edit revision. The after-read run needed a longer load wait with this solid-producing config. The edit timing still starts with the control action.

Files touched under `web/src/view/draw-data` were `slot-mask.ts`, `slot-visibility.ts`, `slot-update.ts`, and `committed-sample.ts`. Those changes cover the visibility mask and its use by the GPU pass, CPU placement, and committed document.

## Geometry edits

The worker sends an exact edited prefix once it covers the frame the page was showing. It then streams additional exact deltas while completing the replacement. The page can still draw from the accepted run if the user seeks outside the prefix. Tests compare each preview with the corresponding edited oracle prefix and the final publication with the full oracle. The existing old-or-new publication checks remain in place.

These are single headless Chrome measurements after the same large synthetic read. The geometry benchmark used the round 3 config and changes. The window edit narrowed the Al–O maximum from 2.30 Å to 2.25 Å. The tuning edit increased debounce by one frame. Times run from the tab edit to the canvas draw at the held frame, then to the full replacement on the canvas.

| Edit | Held frame | First edited draw | Full replacement |
| --- | ---: | ---: | ---: |
| Window | 40 | 292 ms | 3.495 s |
| Debounce | 40 | 205 ms | 3.395 s |
| Window | 3,986 | 3.453 s | 3.515 s |
| Debounce | 3,986 | 3.363 s | 3.435 s |

Replay still starts at frame 1. It clears the 300 ms target at frame 40 in these measurements. The late-frame target remains open.

## Playback investigation

- **Pooled read.** The harness from `01d83330` now runs through `workerPool` and `FakeParseWorker` with three and four lanes, two batch sizes, and verified out-of-order completion. It tests both independently normalized and ordered-normalization replies, checks every native frame against the file for atom positions, absolute image flags and lattice, and drives the slot draw and position binding at 1× through frame 426 while the read is still open. It exposed LAMMPS ID words that still pointed into the decoder's reusable scratch buffer. Later parses could overwrite those IDs before a queued decoded reply was consumed, causing an ID mismatch and a truncated read in the fake pool. A real Web Worker clones the reply at the message boundary. Decoded ID columns now own their bytes in both paths. The pooled playback cases pass with both windowed and keep-all drawing stores.
- **Texture reuse.** A replacement layout with a different centroid table and the same centroid count could reuse stale centroid texels for the same frames. The cache now uses the centroid table's identity and count. The placement tests use the textures and uniforms actually bound by `bindFrames`. They cover replacement and restyle layouts, and compare CPU and GPU-placement inputs through solid-buffer recycling and a backward seek. Recycling reused its region with the correct corner references. Ordinary octahedral vertices reference atom texels, so the centroid failure does not explain the reported whole-lattice jump.

The required Vitest, TypeScript, Biome and Python suites passed. Five targeted Chrome trajectory tests and all three Chrome CPU-reference placement tests also passed.

## Open work

- Exact restart from the shown frame or a preceding compiler keyframe is still open. Held machine state, topology epochs and placement can depend on history before a fixed lead-in. The current preview only accelerates frames whose edited prefix becomes final early. Resident gzip edits retain the existing whole-replay path.
- The owner’s A/B jump was not reproduced or explained by these tests. The data path and placement regressions above were reproduced independently of that recording.
- Full `compileRun` equality on the 8,192 × 4,001 dump was not established. The small edit fixtures pass the oracle. Re-running the 8,192 × 200 comparison reproduced the first `bondReach[0]` difference before and after both edits. The stream reports 1.260 Å and the oracle reports 1.316 Å for the longest debounce-filled O–H gap. [Round 3 report](step-6-round-3-report.md)
