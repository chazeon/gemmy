# Step 6 round 10

## Merged round 9 baseline

Node 26.14.0 on macOS arm64, 11 worker lanes, merged tip `56d2acb2`. The workload was the default synthetic dump from `scripts/gen_bench_dump.py`, with 8,192 atoms and 4,001 frames. The config used h = 0.05, m = 3, W = 64, Al–O hulls at 0.4–2.1505 Å with coverage, and H–O, H–Al and O–Al bond maxima of 1.1155, 1.748 and 2.1505 Å. The edit reduced the Al–O hull maximum by 0.05 Å at frame 3,987. The clock starts before constructing the shareable Node Blob. It ends at worker publication. This run adds coordinator V8 CPU sampling, lane stage timers and message buffer counts. The harness also exercises the page-bound range clone and transfer.

| Worker publication | Baseline |
| --- | ---: |
| First decoded frame | 1.47 s |
| Last decoded frame | 46.23 s |
| Exact run settled | 51.89 s |
| Edited shown frame exact | 1.93 s |
| Whole edit replacement | 56.67 s |

| Lane stage | Read, total lane seconds | Edit, total lane seconds |
| --- | ---: | ---: |
| Candidate search | 74.85 | 84.29 |
| Machines | 21.65 | 23.98 |
| Partition | 2.20 | 2.53 |
| Translation | <0.01 | <0.01 |
| Image runs | 41.84 | 48.87 |
| Placement | 18.33 | 19.55 |
| Hull epochs | 13.68 | 13.88 |
| Record assembly | 165.75 | 177.85 |
| Exact range extraction | 9.66 | 10.38 |
| Whole compile request | 351.09 | 384.80 |

Opening each request took 12.17 lane seconds during the read and 12.99 during the edit. Part of that work is already counted in the stage rows. Parse lanes spent 25.23 lane seconds decoding and 3.21 normalizing 4,000 frames. The lane times include scheduling and contention, so they do not measure single-lane c. Round 9A measured c at 6.41 ms per frame on the smaller synthetic stage probe. With N = 11, that c implies 2.33 s for 4,001 frames. The merged baseline took 5.66 s from last decode to exact settle, 1.93 s for the shown frame versus the 0.30 s target, and 56.67 s for the whole replacement versus the 11 s release-1 reference. Last decode exceeded the 5.9 s reference. Node does not measure the page's frame gaps.

| Direction and message | Count | Typed-array bytes | Transferred bytes |
| --- | ---: | ---: | ---: |
| Coordinator to lane, parse setup | 11 | 2,511,311 | 0 |
| Coordinator to lane, parse request | 274 | 0 | 0 |
| Coordinator to lane, compile request | 128 | 6,598,042,080 | 0 |
| Lane to coordinator, normalized parse reply | 274 | 840,686,592 | 840,686,592 |
| Lane to coordinator, compiled reply | 128 | 252,787,500 | 252,787,500 |

Byte counts cover distinct buffers in each message and exclude object serialization and shared Blob backing bytes. Of the compile input, 16,507 frames published 4,000 after the opening, and 16,914 published 4,001 during the edit. A full 64-frame request in the middle processed 269 frames on this configuration. Native frames use Float32 fractions and Int32 image flags, and the engine expands them to Float64 positions inside the lane. The buffer totals therefore confirm the coordinator copy while correcting the position representation from the initial diagnosis.

Coordinator leaf samples were 15.58 s in `structuredClone`, 5.87 s in GC, 4.55 s in `sameValue`, 1.74 s in `write`, 1.58 s in `postMessage`, 1.04 s in `walkLine`, 0.90 s in `record`, 0.64 s in `recordHosts` and 0.44 s in `packFractions`. The read's explicit range and drawing publication clone took 9.10 s. Inclusive samples included 15.42 s in `publishRange`, 11.03 s under `apply`, 5.06 s under `replaceBatches`, 1.95 s under `postMessage`, 1.21 s under `packFrames` and 0.53 s under `carryNativeBatch`. These inclusive samples overlap. The `sameValue` and write samples include folding geometry into the coordinator's whole-run store. The read fed `RunBatches.add` under a lane-count limit, and parse requests shared those same worker slots. During the edit, `replaceBatches` gathered native frames before posting each job and waited for every job in a wave before starting another.

The baseline contains 59,990 production TypeScript and TSX lines.

## Indexed compile lanes

The indexed read now passes byte-range jobs and each range's compact image-event slice to compile workers. The workers open their own decoders and keep one compile stream across batches. A compile lane installs frame 1's prepared context once per setup. Parse and compile use independent pools, and the indexed read submits work without waiting for compile results. Replacement jobs are drawn from one queue after the shown-frame job, so each available lane can continue before a slower lane returns. The read path no longer folds ranges into a coordinator store or retains indexed native frames after submitting drawing packets.

The legacy replacement replies still require the coordinator to join edit ranges in this commit. The existing non-seekable gzip path still needs resident frames for replay. The indexed decoder test compares late Blob-range decoding, with live and settled image histories, bit for bit against sequential normalization.

## Locked hull lookahead

Locked hulls now use the first non-collinear frame of the same epoch in the same block. Earlier line frames in that block get the same hull, and an entirely collinear block contributes no hull. The stream delays the exact watermark while an anchor remains unresolved. The oracle checks both the new geometry and the exact watermark of the collinear fixture.

R60.2's universal W + debounce lead-in does not follow from the existing machine and hull semantics. The restart test puts a valid hull at the first frame of the shown block. That anchor's links depend on a narrow-band decision W−1 frames earlier, and the shown frame is W−1 frames later. At W = 7 and m = 0, the exact restart needs 12 frames. Both the specified 7-frame restart and a restart one frame short fail the suffix comparison. The implementation removes the preceding-block dependency and keeps the composed backward reach for exactness. The forward reach now allows the current block's lookahead.

## Fragment sizing

Live reads start full-size fragments once the indexed prefix can fill the pool, and reserve a fragment's worth of frames for the tail. This lets the count split a short run evenly across the pool without committing its first lane to a long fragment. Once the total is known, the remaining ranges are divided evenly across the unused lanes or into spans of at least eight lead-ins when there is enough work. Edits schedule the shown frame first and divide the remaining spans around it. The out-of-order test still delays the first fragment explicitly and checks both exact delivery and the compatibility stream's ordered delivery.

## Whole-run oracle

`compileRun`, `compileFrame` and the settled interval reference now live under `web/test/support/oracle/`. The comparison suites and their stage spies still import the same implementations. The worker keeps the stage helpers used by the stream.

| Production file moved out of `web/src/build/engine` | Lines |
| --- | ---: |
| `run-stream.ts` | 364 |
| `run-assemble.ts` | 294 |
| `run-fragments.ts` | 148 |
| `intervals.ts` | 90 |
| `interval-stages.ts` | 75 |
| `run-cache.ts` | 72 |
| `run-image-stream.ts` | 71 |

The oracle-only sections of `run.ts`, `interval-run.ts`, `run-facts.ts`, `run-images.ts`, `run-epochs.ts`, `run-graph.ts`, `run-machines.ts` and `run-reach.ts` moved with them.

## Candidate reference cuts

The exact stream no longer computes the whole-run oracle's candidate-class hash. The hash, candidate cache, reuse check and full per-frame search moved to test support, where the existing tests and engine bench still exercise them. The production skin constant became private.

## Pooled publications

The pooled worker now sends exact ranges directly, including on edits. It tracks the read's contiguous coverage with range endpoints and holds no whole-run store. Already packed columns transfer to the page without repacking. Drawing packets carry live progress and consumed bytes. The small `run-edited` reply acknowledges the worker's accepted window generation after edit compilation. `run-installed` still gates the read's later install hold in the test harness.

The original serial driver and the page's ordered reply handlers remain in the tree. The production worker is always given a compile pool and no longer emits their duplicate `run-delta`, `run-replaced`, `run-edit-prefix` or `run-edit-forward` messages.

## Line-count ratchet

The count fell from **59,990 to 57,964** production lines, a reduction of 2,026. The engine fell by 2,254 lines. Motion added 117, trajectory added 101, the tab added 9 and the scene client added 1. The new always test reads the ceiling from `tests/always/page_lines.txt`. A probe with the ceiling one line below the measured count failed as intended.

## Remaining contract work

- R60.3 stage keyframes, the restart comparison at each boundary and per-stage edit invalidation remain open. Geometry edits use a cold indexed restart. Coordinate windows still use the existing byte-offset and image-event replay.
- R59.1 still requires removing the serial driver, serial visibility replay, `PairTrace`, `EditPositions`, `bounded-replay.ts`, `run-replacement.ts` and the page's ordered and preview handlers. The gzip fallback still needs its resident frame keeper because it cannot seek in compressed bytes.
- The line ratchet starts at this tip's count. The 40,000-line target and the wider per-area budgets remain open.

## Final Node measurement

The final run used the same 8,192 × 4,001 synthetic and edit, the stock pooled benchmark, and `BENCH_CLONE=1`. It used 11 compile lanes and up to 11 separate parse lanes. A separate single-lane probe on the full synthetic timed the 4,000 later frames' pushes and the final flush, using 64-frame search batches, page masks and the production interval engine. It measured **c = 26.50 ms/frame**, including 22.09 ms/frame in record assembly. This was a full-run stage measurement. The earlier 6.41 ms/frame number came from the round 9A 256-frame stage probe.

| Milestone | Merged round 9 | Round 10 | R57.3a comparison |
| --- | ---: | ---: | --- |
| First decoded frame | 1.47 s | 1.66 s | Desktop comparison pending |
| Last decoded frame | 46.23 s | 4.92 s | Within the 5.9 s reference ceiling |
| Exact run in | 51.89 s | 29.03 s | 24.12 s after decode, above the 9.64 s estimate from 4,001 × c ÷ N |
| Edited shown frame exact | 1.93 s | 2.86 s | Above 0.30 s |
| Whole edit replacement | 56.67 s | 27.44 s | Above 9.64 s and the 11 s release-1 reference |

The exact run still spends most of its wall time after the last decode. The short-run split cut that wait from 41.48 s in the earlier uneven-fragment run to 24.12 s. The shown-frame edit includes context preparation, indexed decode and compilation of the cold lead-in and lookahead. The synthetic's dash and image dependencies still give it a 197-frame cold lead-in. The worker measurement includes the range delivery clone and transfer. That portion took 4.25 s on the final read, down from 9.10 s in the merged baseline. These timings end at publication. Page installation, frame gaps and the alternating desktop run on the real dump remain for the browser measurement.

The required Vitest, TypeScript, Biome, and Python golden and always checks passed at the final source count.
