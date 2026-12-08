# Step 6 round 13

## Merge and visibility

The merge brings the canonical-order parity checks, the dependency reach table and the range-aware interval compiler onto 12B's fragment path. The merge preserves the deletion of PairTrace. The range compiler emits clipped drawing records and supplies the unstyled facts used by page-side paint. All 104 static parity cases passed, including the three slow cases. No golden scenes changed.

Eleven restored tests exercise the drawing layout's next-draw masks and compare visible owners with the independent compile at every frame. They cover the polyhedron eye during and after a read, the restoration of covered centers and six covered bonds, an exact fragment arriving while its hull is hidden, the style coverage checkbox, solid slot identity and GPU flags, the element eye shared by **Show center atom**, styles hidden at opening, and the bond eyes on completing and non-completing rules. The cases that hold the read also hold or release fragment publication independently. The independent reference for the center-eye test applies R56's rule that a hidden element masks its incident bonds. [Visibility regressions](../../web/test/motion/edit-replay.test.ts)

The playback harness binds the exact coverage source when the opening publication arrives. This exercises the same gap request as the page. When the head reaches indexed input beyond the planned fragments, the scheduler can issue a fragment before EOF. The worker also includes the frame-1 translation in the opening publication so the opening pose agrees with the first exact pose under Keep centered. [Playback regressions](../../web/test/motion/player-total.test.ts)

## Pre-roll and lookahead

For each fragment, the coordinator cuts its lead-in and lookahead into slices of up to 64 frames. Each slice takes the page's lossless cached frames where available and indexed input for the missing spans. On the initial read the slice inputs are indexed. The parse pool decodes and searches the slices and sends their candidate columns, unwrapped fractions and lattices. The fragment lane receives the searched slices in frame order, runs the serial history stages and assembles the published interval. The last part of the lead-in can still resolve draw eligibility and an existing dash block's anchor length. That work emits no record segments before the fragment. With 11 lanes, the initial 513-frame-prefix cold probe published the edited frame 499 in 1.17 s at the receiving port. [Pool](../../web/src/build/motion/pool.ts) · [Range engine](../../web/src/build/engine/compile-range.ts)

## Fragment sizing

At W = 64 and debounce = 3 the dependency table gives P = 193 with Keep centered off and 325 with it on. L = 67 in both configs. The read uses the indexed frame count times total file bytes divided by the end offset of its last indexed frame until the scanner knows the total. This keeps a scanner that is ahead of the decoder from producing an undersized estimate.

The model uses an indexed body cost c of 13 ms/frame, rounded from about 6 ms for indexed decode, 5.55 ms for the 12B single-lane producer and the remaining range extraction cost. The model rounds the pooled delivery cadence r to 1 ms/frame. The six trials had a median of about 0.8 ms/frame between the first and last decoder replies. The history estimate is 1.75 ms/frame serial, rounded from 12A's 1.74 ms, plus 8 ms per indexed frame for decode and search divided by the estimated number of slice lanes, capped by the pool size. The per-slice search probe observed roughly 2 ms/frame with fully resident slices. The resulting tail model is about 0.87 s for 260 overlap frames and 1.13 s for 392 at 11 lanes. The model treats concurrent fragments independently, so it omits contention for the shared pool and page installation.

During the scan, the next body starts from the remaining frame count and remaining lanes. To approximate equal finish times under a linear decode cadence, its width uses the first term of a geometric partition with ratio c/(c+r). The scheduler scales r by the fraction of the remainder still waiting for decode. A fragment enters the queue once its lookahead is available. At EOF, the scheduler splits the remainder as evenly as possible across available lanes when the body is large enough to pay for another pre-roll. It reserves enough fragments to use the whole pool when there are at least as many frames as lanes. A one-lane read uses one fragment, and the shown frame gets a one-frame fragment on an edit. [Scheduler](../../web/src/build/motion/run-batches.ts)

All six 4,001-frame reads published 11 fragments. Their widths in file order were 494, 461, 432, 404, 378, 354, 331, 311, 293, 277 and 266. The late edit published frame 3,987 first, then its 14-frame right tail and 11 bodies of 362–363 frames on the left. The extra right-hand fragment comes from keeping the edited frame independently publishable. The largest read fragment was 494 frames, down from 1,576 in 12B.

## Shown-frame latency with native frames

A separate profile installed real lane replies into PageRun in Node. It used the first 513 frames of the synthetic dump and edited frame 101. The page supplied all 168 input frames in both modes. File start clipped the history to 100 frames, with 67 frames of lookahead. The table reports one instrumented run in each mode. Port receipt and completion of the page's range installer were timed separately.

| Phase, ms | Keep centered off | Keep centered on |
| --- | ---: | ---: |
| Edit setup, page copies and scheduling before or between lane phases | 40 | 42 |
| Candidate fan-out including transfers to the coordinator | 216 | 155 |
| Fragment lane history stages and remaining lane work | 387 | 290 |
| Fragment lane body search and assembly for the published frame | 35 | 39 |
| Range and paint-fact extraction | 36 | 35 |
| Publication grant and transport to page receipt | 103 | 96 |
| Exact range received | **816** | **657** |
| Page installation after receipt | 647 | 572 |
| Exact shown frame installed | **1,463** | **1,228** |

The history row includes machines, partition, translation, image runs, placement, epochs, pre-roll anchor preparation and lane overhead. The assembly and extraction rows use the interval engine's clock. The installation interval includes Node's animation-frame substitute, the page's work queue and contention with the rest of the edit wave. These are Node page timings. Both configurations remain over 300 ms before installation. The change adds no preview path.

The transfer audit found that a searched row could alias the reusable head lattice. Candidate messages now clone the small lattice column while transferring the bulk columns. A regression asserts that sending the searched rows leaves the head usable. The full-size timing run has no searched slice containing the indexed head. The resident profile's shown fragment takes its head from the page's native copy. [Transfer regression](../../web/test/motion/compile-pool.test.ts)

## Production lines

The merge exposed the trace's distance-row indirection, far-cutoff certification and mutator, and worker visibility replay selection as unused. Those paths are gone. The fragment work also consolidates the duplicate opening header and inline compile setup. The ceiling counts TypeScript and TSX under `web/src`, excluding vendor files.

| Area | Lines |
| --- | ---: |
| `build/engine` | 10,289 |
| `build/motion` | 1,950 |
| `app/tab` | 2,812 |
| `view` | 12,999 |
| Rest | 29,156 |
| **Total and ceiling** | **57,206** |

## Full synthetic measurements

The pooled measurements used Node 26.14.0 on macOS arm64, 11 lanes, the deterministic 8,192-atom × 4,001-frame dump from `scripts/gen_bench_dump.py`, and three sequential trials per configuration. The configuration used h = 0.05, debounce = 3 and W = 64, Al–O locked hulls at 0.40–2.1505 Å with coverage, and H–O, H–Al and O–Al bond maxima of 1.1155, 1.748 and 2.1505 Å. Whole molecules was off. The candidate edit reduced the Al–O hull maximum by 0.05 Å at frame 3,987. That location missed the native page cache in the pooled benchmark. The read clock includes creating the shareable Blob. Exact timings end at page-bound transport receipt with cloning and real lane ports, before layout installation.

| Milestone, seconds | 12B median | Off, trials | Off, median | On, trials | On, median | Bar |
| --- | ---: | --- | ---: | --- | ---: | --- |
| First decoded frame | 1.69 | 1.656, 1.457, 1.465 | 1.465 | 1.680, 1.697, 1.668 | 1.680 | |
| Last decoded frame | 4.74 | 4.596, 4.509, 4.558 | 4.558 | 4.813, 4.751, 4.812 | 4.812 | 5.7–5.9 desktop reference |
| Exact run settled | 35.88 | 21.311, 21.910, 21.535 | 21.535 | 18.687, 18.421, 18.060 | 18.421 | 11.4–11.6 desktop reference |
| Last decode to exact | 31.14 | 16.714, 17.401, 16.977 | **16.977** | 13.874, 13.671, 13.248 | **13.671** | ≤ 1.50 |
| Edited shown frame exact | 2.44 | 1.212, 1.275, 1.223 | **1.223** | 1.237, 1.246, 1.229 | **1.237** | ≤ 0.30 |
| Whole geometry edit | 32.36 | 18.638, 18.018, 17.980 | **18.018** | 15.725, 15.348, 15.353 | **15.353** | ≤ 3.00 |
| Coordinator publication clone | 0.027 | 0.027, 0.031, 0.031 | 0.031 | 0.029, 0.028, 0.033 | 0.029 | |

A separate single-lane run timed the 4,000 later frames in 64-frame batches through the final flush. It includes the candidate search and record assembly and excludes decoding and publication packing, matching the scope of the 12B producer row. These are three fresh processes for each mode on the same full synthetic dump. [Pooled benchmark](../../web/bench/pooled-run-bench.ts) · [Producer benchmark](../../web/bench/producer-bench.ts)

| Single-lane stage, ms/frame | 12B median | Off, trials | Off, median | On, trials | On, median | Bar |
| --- | ---: | --- | ---: | --- | ---: | --- |
| Producer | 5.55 | 5.391, 5.380, 5.388 | 5.388 | 2.967, 2.995, 3.022 | 2.995 | ≤ 3.00 |
| Candidate search | 2.22 | 2.109, 2.125, 2.154 | 2.125 | 1.703, 1.711, 1.729 | 1.711 | |
| Record assembly | 1.30 | 1.207, 1.217, 1.228 | 1.217 | 0.164, 0.167, 0.170 | 0.167 | |

With Keep centered off, the median tail was 45% shorter than 12B and 2.61 s shorter than round 11. The centered producer spent less time in assembly on this fixture despite the longer dependency chain.


## Verification and remaining work

The per-commit gate passed Vitest, TypeScript, Biome, and the Python golden, always and compile suites. The merge also ran the compile suite with the slow cases enabled. The final tests include 3,023 passing Vitest cases and two pre-existing expected failures. The default Python gate passed 298 tests with three slow cases deselected.

The three pooled latency targets remain open. Shared pool contention, repeated indexed decoding of fragment bodies and page installation remain outside the sizing model. The resident probe shows that eliminating file reads from the edited interval still leaves substantial history and installation time. The round added no preview or reduced-history path. The gzip fallback still keeps native frames for files without the seek index. The 256 MB page frame policy is unchanged. Release-1's desktop results are comparison data from the earlier report. This round measured the synthetic input in Node and leaves the desktop and private trajectory measurements to the lead.

The restart tests from 12A remain in place. They cover the demonstrated dependency chains and the indexed slice handoff. A sharp lower bound for every edge with nonzero debounce remains open.
