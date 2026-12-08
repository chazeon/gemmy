# Step 6 round 12B

## Fragment compile and deletions

Read and geometry edits use the same motion fragment compiler. A seekable read sends indexed input and a gzip read sends frames from its keeper. A one-lane read compiles the whole accepted range as one fragment. The independent reference compiler stays in test support. Engine changes in this worktree are limited to deleting PairTrace and removing its references from the stream and seed.

| Deleted production file | Lines at cc6449c4 |
| --- | ---: |
| `web/src/build/engine/pair-trace.ts` | 225 |
| `web/src/build/motion/edit-positions.ts` | 80 |
| `web/src/build/motion/bounded-replay.ts` | 92 |
| `web/src/build/motion/run-replacement.ts` | 108 |
| `web/src/app/tab/ordered-run.ts` | 104 |
| **Total** | **609** |

The serial driver branches, worker visibility replay, ordered-prefix and preview delivery, and the ordered delta, replace, restyle and preview reply types were removed. The detached engine helper `trace-reach.ts` remains because the engine ownership restriction lists the files 12B can remove. The worker's fragment header now supplies the page's periodic kinds, window, rules and bond reach.

## Scheduling and delivery

Fixed fragments can enter the queue as soon as their indexed input and absolute image flags are available. The scheduler uses the checkout's reach calculation and an eight-pre-roll fragment width. It divides the final remainder among the available lanes at EOF. Parse and compile share a worker pool. Parse capacity stays available to the reader while a fragment runs. Each compile lane transfers its packed columns over its own MessageChannel port to the page. The coordinator sees readiness, grants and acknowledgments while the packed range takes the lane-to-page port.

A geometry edit begins with a one-frame fragment at the displayed frame. Its other fragments follow in the same queue. When the head moves, the pending range containing the requested frame goes next, then the first range after it. Aborted waves cannot install late replies. Both the coordinator's delivery grant and the page's revision check cover a superseded edit. The player bar reads sorted disjoint exact blocks. A playback gap or a seek into one sends the frame through the motion client. The Playwright test delays a real lane's first publication, checks the request to the real motion worker, releases it, and checks that playback reaches the requested frame.

## Edit classes and frame reuse

Eyes change the page masks. Paint re-resolves styles from the fact segments included with each fragment and restyles the held records in the same store. The page rebuilds drawable slot variants from the new look. Paint and eyes send zero compile requests. A paint edit that lands during geometry compilation also applies to incoming ranges. Candidate, tuning, and assembly edits run new fragment compiles. They keep the old revision visible at frames until the new revision covers them.

The page sends copies of the lossless native frames it holds within the fragment's input interval. It retains those frames in a bounded cache alongside the packed drawing frames, with a 32 MiB cap and room reserved for the packed window and every 16th frame. The coordinator builds indexed inputs only for missing spans. Cache frames retain the original fractions and absolute image flags. Geometric decisions use those lossless cache frames and file-backed cache misses.

## 12A handoff

`prepareFragmentHistory` in `web/src/build/motion/compile-pool.ts` is the integration point for indexed pre-roll decode and search fan-out. This branch feeds decoded batches to the current interval stream. The 12A branch adds `prepareRangeCandidates` and lets `compileIndexedRange` consume both raw and searched rows. Integration needs to dispatch the lead-in slices to parse lanes, collect them in frame order, and use the 12A range-aware stream. The lane also needs access to clipped unstyled facts so the page can keep painting its records without a compile. Current measurements include the baseline engine's assembly over pre-roll and its existing range and fact extraction costs.

## Verification and size

The integration test uses Node worker threads, the production coordinator and lanes, and PageRun. It compares the read, an eye toggle, a paint edit and a geometry edit against independent sampled scenes. Reply transport uses the real lane ports. The focused Playwright run passed three tests with Chrome and SwiftShader outside the sandbox. It covered the two exact-block tests and gzip playback. The browser exited in setup when launched inside the sandbox.

Production TypeScript is down from **58,295** to **57,249** lines. The ceiling now matches the checkout. The reduction of **1,046** is short of the 3,000-line budget. `run-driver.ts` is 259 lines and `trajectory-run.ts` is 316 lines.

## Node measurements

Three runs used Node 26.14.0 on macOS arm64 and 11 worker lanes. The dump was the deterministic 8,192-atom, 4,001-frame output of `scripts/gen_bench_dump.py`. The configuration used h = 0.05, m = 3 and W = 64, Al–O hulls at 0.40–2.1505 Å with coverage, and H–O, H–Al and O–Al maxima of 1.1155, 1.748 and 2.1505 Å. Keep centered and whole molecules were off. The candidate edit narrowed the Al–O hull maximum by 0.05 Å at frame 3,987. The read clock includes constructing the shareable Blob. Exact milestones end at page-bound transport receipt, before layout installation or drawing. The benchmark uses cloning by default and real lane ports. Its late displayed-frame target is cold in the native cache.

| Milestone | Round 11 median | Run 1 | Run 2 | Run 3 | Round 12B median | Bar |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| First decoded frame | 1.43 | 1.69 | 1.69 | 1.69 | 1.69 |  |
| Last decoded frame | 4.71 | 4.97 | 4.66 | 4.74 | 4.74 | 5.7–5.9 desktop reference |
| Exact run settled | 24.30 | 38.58 | 35.37 | 35.88 | 35.88 | 11.4–11.6 desktop reference |
| Last decode to exact | 19.59 | 33.61 | 30.72 | 31.14 | 31.14 | ≤ 1.50 |
| Edited shown frame exact | 2.47 | 2.43 | 2.47 | 2.44 | 2.44 | ≤ 0.30 |
| Whole geometry edit | 22.34 | 31.36 | 32.36 | 32.45 | 32.36 | ≤ 3.00 |
| Coordinator publication clone | 4.20 | 0.027 | 0.026 | 0.030 | 0.027 |  |
| Single-lane producer, ms/frame | 5.62 | 5.41 | 5.55 | 7.01 | 5.55 | ≤ 3.00 |
| Single-lane search, ms/frame | 2.20 | 2.17 | 2.22 | 2.67 | 2.22 |  |
| Single-lane record assembly, ms/frame | 1.27 | 1.24 | 1.30 | 1.76 | 1.30 |  |

Times are seconds except where noted. The single-lane producer times the later 4,000 frames through the final flush and excludes decode and publication packing. Its third trial overlapped the beginning of the final pooled sequence. The coordinator clone row covers its own outgoing messages. Range transfers now take the separate lane-to-page path.

The median tail grew from **19.59 s to 31.14 s**. At the current P = 197 the first two fixed fragments publish 1,576 frames each. The second can start only once its lookahead is indexed. The EOF split fills lanes with smaller fragments, while each of the large fragments still decodes and compiles its full interval on a single lane. The timing is consistent with the longest active fragment and repeated engine work outweighing the savings from shared workers and direct transfer. The dedicated shown-frame lane avoids the contention measured in the first scheduler iteration, where that edit took about 5.6 s. The 1.5 s, 0.3 s and 3 s targets remain open.

For the edit classes, a separate 200-frame, nine-atom seekable fixture used the real coordinator and inline fragment compiler. Three post-read edits per class timed from the page applying the edit through the shown sample and the last edit publication. These timings characterize the code paths on the small fixture.

| Edit | Shown sample median, ms | Complete median, ms | Worker compile |
| --- | ---: | ---: | --- |
| Eye | 0.20 | 0.24 | Zero |
| Paint | 1.76 | 1.80 | Zero |
| Candidate | 6.98 | 6.98 | Fragment wave |
| Tuning | 6.59 | 6.60 | Fragment wave |
| Assembly | 6.57 | 6.57 | Fragment wave |


## Open work

- The web gate passed all 183 Vitest files, TypeScript and Biome. Python reported the same 69 compile-parity failures as the baseline, plus the unused export check for `trace-reach.ts`. Removing PairTrace exposed that existing helper as an orphan. Its removal needs an engine ownership decision. The changes remain in the worktree because the commit gate requires the 69-failure ceiling.
- The 12A pre-roll and search API remains at the named integration point. The three timing targets and the production line budget remain open. The synthetic measurements cover this checkout's engine and do not include a run on the real desktop dump.
