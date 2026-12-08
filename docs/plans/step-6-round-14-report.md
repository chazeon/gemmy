# Step 6 round 14

The normal synthetic read now decodes each input frame once and searches it once per config revision. The parse workers hand searched rows to the compile workers. Compile workers consume rows in order, run the history and record stages, and publish exact pieces as their watermarks advance. The page's drawing packets use the same decode. Candidate and tuning edits both search once per frame. The edits use the page's lossless native frames when held and replay indexed spans when they miss. A test counts the frames submitted to fastatoms across a read and a tuning edit, including frames shared by two fragments. [Shared-row regression](../../web/test/motion/compile-pool.test.ts)

A fragment pulls one input batch at a time while the parse pool continues independently. Each ordinary body has one owner. Neighboring fragments share rows for their lead-in and lookahead. A consumer copies a row while it remains available to a neighbor. Its last consumer can transfer the row's bulk columns. The one-frame edit can sit between two short neighboring ranges, so its overlap can still require a third consumer. The wrapped-reader fallback may still decode a batch again if independent normalization cannot carry across a cell change. Non-seekable gzip retains its existing decoded replay storage.

## Delivery and the displayed frame

The coordinator grants up to two received-but-uninstalled pieces with a combined charge of 112 MiB. The charge uses the actual transferred column capacities and allowances for cloned records, paint payloads, and variable-size faces. A piece above the byte budget can travel by itself. The slow-page test holds pieces in their producing lanes, delays installation acknowledgments, and verifies that the head installs first and that both credit limits hold. The worker keeps compiling while a grant waits and takes its next fragment after that fragment's last acknowledgment. The read's R38.4 hold still waits for the page's frame installation. [Slow-page regression](../../web/test/motion/range-delivery.test.ts)

An edit queues the shown frame's slices ahead of ordinary search work and compiles that frame alone on its own lane. The coordinator reserves the first piece's exclusive credit before dispatch. The lane sends it directly to the page. The rest of the edit dispatches after that piece installs. The focused installer yields between bounded tasks without waiting for a display refresh after each task. Drawing records and paint facts share matching payload objects in the outgoing piece.

The resident probe uses the first 513 frames and edits frame 101. All 168 input frames are available without file replay. The start of the file clips the lead to 100 frames and leaves 67 frames of lookahead. Timings use a real PageRun range installer and a Node animation-frame substitute.

| Phase (ms) | Keep centered off | Keep centered on |
|---|---:|---:|
| Setup to first parse slice | 40 | 42 |
| Parallel candidate fan-out | 124 | 136 |
| Row handoff and lane dispatch | 49 | 32 |
| Compile lane through first send | 385 | 270 |
| Direct transport including clone | 89 | 80 |
| **Exact piece at port** | 687 | 561 |
| Page installation | 96 | 85 |
| **Shown frame installed** | 783 | 646 |

Round 13 reported 647 / 572 ms for installation. Direct transport now takes 89 / 80 ms. Reserving the credit removed the ready-to-grant round trip. The remaining message clone and transport are still substantial. The full focused-lane timing includes 322 / 216 ms of history, 86 / 60 ms of final frame stepping and 22 / 20 ms of packing. History can continue through the final flush after the lane has sent the exact piece, so these counters describe the full lane rather than breaking down the first send. The measured history costs are 1.92 / 1.29 ms per input frame. The unclipped serial floors for P + L are **499 / 504 ms**. The clipped resident floors are 322 / 216 ms. The resident process peaked at 5.22 / 4.33 GiB across read and edit.

## Fragment model

A body is `max(8P, ceil(N / lanes))` frames wide, with a clipped tail. At W = 64 and debounce 3, P is 193 with Keep centered off and 325 with it on. L is 67 in both modes. On the 4,001-frame synthetic, those widths give bodies of 1,544, 1,544 and 913 frames with centering off, and 2,600 and 1,401 with it on. An edit can split at the shown frame and therefore get extra bodies. After installing that frame, the remaining lanes can start stepping while their next slices decode and search.

Fit the parse delivery cadence d from the first and last drawing packets. Fit h from history lane time divided by input rows, and b from final steps and publication extraction divided by body frames. The fragment's work clocks in at about the arrival of its first chunk. Its finish is the later of its last required row's arrival and its starting time plus the serial history, body and extraction costs. The model caps the first fragment's lead and the last fragment's lookahead at the file ends. It omits direct transport and dependence between lanes competing for memory and cores.

| Fit and prediction | Keep centered off | Keep centered on |
|---|---:|---:|
| Parse delivery d (ms/frame) | 1.38 | 1.37 |
| History h (ms/input row) | 2.76 | 1.60 |
| Final steps and extraction b (ms/body frame) | 4.29 | 0.88 |
| Predicted read tail (s) | 8.30 | 2.16 |
| Measured read tail (s) | 17.46 | 6.14 |

The minimum width leaves two or three compile lanes doing serial history and assembly on this workload. The fit predicts a tail well above 1.5 s even without transport. The remaining gap includes publication cloning and scheduling. The edit’s indexed decode and search alone account for about 3.6 / 3.4 s under ideal division across 11 parse slots, before body work.

## Node measurements

The before measurements use round 13 at `64532120`. Both revisions use Node 26.14.0 on macOS arm64, 11 available parse slots, and the same 8,192-atom × 4,001-frame synthetic dump from scripts/gen_bench_dump.py. The config uses h = 0.05, debounce = 3 and W = 64. Whole molecules is off. The H–O, H–Al and O–Al bond maxima are 1.1155, 1.748 and 2.1505 Å. Locked Al–O hulls use 0.40–2.1505 Å with coverage. The edit narrows the hull maximum by 0.05 Å at frame 3,987, which misses the native cache. The read clock includes creation of the shareable Node Blob. The full-wave benchmark acknowledges real lane messages at port receipt. Round 14 posts each drawing batch after the fused decode-and-search job returns, so its last drawing-packet time includes that batch’s search. A separate probe installs them in PageRun. [Pooled benchmark](../../web/bench/pooled-run-bench.ts) · [Producer benchmark](../../web/bench/producer-bench.ts)

| Milestone | Round 13 off | Round 13 on | Round 14 off, three trials | Round 14 on, three trials |
|---|---:|---:|---|---|
| First decoded frame (s) | 1.680 | 1.626 | 1.459, 1.471, 1.489 · **1.471** | 1.513, 1.642, 1.492 · **1.513** |
| Last decoded frame (s) | 4.795 | 4.700 | 6.605, 7.007, 7.077 · **7.007** | 6.995, 7.331, 6.841 · **6.995** |
| Exact run settled (s) | 21.877 | 18.136 | 23.977, 24.786, 24.539 · **24.539** | 13.685, 13.475, 12.929 · **13.475** |
| Last decode to exact (s) | 17.062 | 13.436 | 17.372, 17.779, 17.463 · **17.463** | 6.690, 6.144, 6.088 · **6.144** |
| Edited shown frame at port (s) | 1.240 | 1.247 | 1.120, 1.234, 1.188 · **1.188** | 1.292, 1.278, 1.247 · **1.278** |
| Whole geometry edit (s) | 18.366 | 15.827 | 22.533, 23.437, 23.195 · **23.195** | 11.757, 11.391, 11.022 · **11.391** |
| Coordinator publication clone (s) | 0.026 | 0.029 | 0.026, 0.030, 0.030 · **0.030** | 0.031, 0.029, 0.029 · **0.029** |

The producer-only probe times pushes and the final flush on one lane. It includes the search and excludes file decode and publication.

| Stage (ms per frame) | Keep centered off, three trials | Keep centered on, three trials |
|---|---|---|
| Total | 5.42, 5.33, 5.40 · **5.40** | 3.01, 3.00, 2.98 · **3.00** |
| Search | 2.16, 2.17, 2.16 · **2.16** | 1.73, 1.72, 1.72 · **1.72** |
| Final frame step | 1.22, 1.19, 1.23 · **1.22** | 0.17, 0.16, 0.17 · **0.17** |

The release-1 desktop result on the real dump was 5.7–5.9 s to read and 11.4–11.6 s to exact. The synthetic tail target was 1.5 s and the whole-edit target was 3 s. Round 14 measured **17.46 / 6.14 s** and **23.195 / 11.391 s**, respectively.

Elapsed lane-seconds, using the median of each stage over three trials. Indexed input includes time waiting for each decoder batch. History sums verified machine, partition, translation, image, placement and epoch work. The final frame step includes extracting stage changes, warm-up and record assembly. Range extraction is the packed records and paint facts. The compile-search timer after the change measures row handling and does not invoke the detector.

| Stage | Round 13 off | Round 13 on | Round 14 off | Round 14 on |
|---|---:|---:|---:|---:|
| **Read** | | | | |
| Original read decode and normalize | 28.13 | 28.08 | 32.66 | 32.05 |
| Slice decode | 22.60 | 34.03 | 0.00 | 0.00 |
| Slice search | 8.84 | 12.78 | 18.42 | 17.91 |
| Fragment-lane indexed body decode and input waits | 36.06 | 33.49 | — | — |
| Compile search | 14.71 | 13.13 | 0.00 | 0.00 |
| History | 28.17 | 19.33 | 12.49 | 7.02 |
| Final frame step | 18.21 | 3.62 | 9.42 | 1.48 |
| Range extraction | 9.39 | 1.92 | 7.74 | 2.03 |
| Piece credit accounting / direct-send preparation | 0.00 | 0.00 | 0.11 | 0.05 |
| **Edit** | | | | |
| Slice decode | 26.20 | 37.46 | 28.48 | 27.40 |
| Slice search | 9.76 | 14.28 | 11.03 | 10.30 |
| Fragment-lane indexed body decode and input waits | 34.49 | 31.21 | — | — |
| Compile search | 14.66 | 12.24 | 0.00 | 0.00 |
| History | 29.61 | 19.78 | 15.66 | 8.47 |
| Final frame step | 18.22 | 4.11 | 9.94 | 1.53 |
| Range extraction | 8.09 | 1.76 | 7.13 | 2.46 |
| Piece credit accounting / direct-send preparation | 0.00 | 0.00 | 0.13 | 0.08 |

Round 13 searched 2,600 / 3,920 overlap frames in the parse pool and searched the 4,001 body frames in the compile lanes after decoding them there again. That confirms the duplicated work. Round 14 searched 4,000 later frames at read time, plus the head, and searched 4,000 later frames again for the edit, plus the head. Its compile lanes stepped 4,521 / 4,393 read rows including overlap. Keeping the serial overlap once per neighboring lane did not duplicate either decoding or searching. Packing and transferring dozens of windows consumed part of the time saved by eliminating repeated search and decode. Layout installation adds page time.

| Memory, GiB | Round 13 off | Round 13 on | Round 14 off, three trials | Round 14 on, three trials |
|---|---:|---:|---|---|
| Peak process RSS | 14.03 | 8.56 | 11.83, 11.69, 11.72 · **11.72** | 7.47, 7.44, 7.42 · **7.44** |
| Peak main V8 heap | — | — | 0.32, 0.32, 0.38 · **0.32** | 0.27, 0.23, 0.27 · **0.27** |
| Peak sum of worker V8 heaps | — | — | 4.07, 4.08, 4.16 · **4.08** | 1.22, 1.33, 1.18 · **1.22** |

Node worker threads share the process RSS. Worker-only RSS is unavailable in this harness. The worker column uses the sampled sum of V8 heap usage and excludes native and Wasm memory. The full-wave samples measure the transport benchmark. They do not establish a renderer memory bound.

## Production lines

The browser test entry carries the UI probes and the CPU comparison now. The seekable-gzip experiment and the independent skin, append and restart helpers remain with their test and benchmark callers. Static scenes and trajectories use the range store for page records.

| Production area | Round 13 | Round 14 |
|---|---:|---:|
| Engine | 10,289 | 9,475 |
| Motion | 1,950 | 2,272 |
| Trajectory | 1,543 | 1,512 |
| Tab | 2,812 | 2,833 |
| View | 12,999 | 12,862 |
| Other | 27,613 | 27,046 |
| **Total** | **57,206** | **56,000** |

## Remaining work

The synthetic tail and whole-edit targets remain open. The largest charged piece in the measured runs was 88.1 / 44.1 MiB. The slow-page regression verifies the credit accounting. Renderer pauses over 100 ms and renderer RSS on the real desktop dump remain unmeasured. The inline fallback publishes pieces without the multi-worker port's acknowledgment budget. The wrapped-reader fallback and the third-consumer case remain as described above.

The required checks passed. Vitest reported 3,026 passes and two existing expected failures. Python reported 298 passes and three deselections. The dedicated browser test bundle built successfully.
