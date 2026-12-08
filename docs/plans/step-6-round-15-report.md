# Step 6 round 15

The build installs the late edited frame in the Node page harness. The full revision still misses the 3 s edit target. The Mac Chrome runs crossed the 8 GB free-memory floor before installing a whole run, and the 28-core prefix already exceeded the release-1 renderer RSS. The real-file desktop targets remain open.

## Reproduction

The browser runner builds the test viewer, uses Chromium's native file input with a type-only sidecar, and sets `navigator.hardwareConcurrency` before viewer startup. The sidecar maps 1 to Al, 2 to O and 3 to H. The viewer detects its own rules. The clock starts on the input change, marks read end at the final installed drawing packet, and marks whole-run exact when the page reports settlement after installing the ranges. The edit lowers the first detected polyhedron rule's upper bound by 0.05 Å. It records both the first draw of frame 3,986 under the edit and the installation of the whole revision. The prefix draws and edits its last frame. Gap measurements use consecutive animation callbacks. Renderer RSS is the sum of this Chrome's renderer descendants, sampled every 200 ms. Only one Chrome is launched at a time. The Mac stops below 8 GB of free physical pages. [Browser bench](../../scripts/bench_run_browser.sh)

```bash
scripts/bench_run_browser.sh 1000 28 1
GEMMY_CHROME=chromium scripts/bench_run_browser.sh 4001 28 3
GEMMY_CHROME=chromium scripts/bench_run_browser.sh 4001 12 3
scripts/bench_run_node.sh 4001 28 3
scripts/bench_run_node.sh 4001 12 3
BENCH_OWNERS=1 scripts/bench_run_node.sh 4001 12 1
```

The optional fourth argument supplies an already generated dump, so runs can alternate on an identical file. The Chrome runner defaults to a 600 s deadline and accepts `BENCH_TIMEOUT_MS`. On the desktop the lead can run the browser command with the real dump as that argument. To reproduce against round 14, apply the benchmark-only commit `07f64d39` to `248ac078` and use the same dump, Chrome flags and concurrency. The Node runner uses Node worker threads, real delivery ports and the production `PageRun` installer. Its clock includes making the shareable Node Blob. Its results cover Node process memory and page installation, before any renderer work or GPU uploads. [Node bench](../../scripts/bench_run_node.sh)

## Settle and edit

The round-14 27-lane Node prefix completed both paths, but 14.28 s elapsed between the 2.50 s last decode and the 16.78 s installed settlement. The whole edit took 21.59 s. Ordinary pieces advanced the range installer only once per display refresh, even while it had more work and the page's delivery credits were occupied. Bounded timer slices reduced that same prefix trial to 5.52 s to installed settlement and 5.39 s for the whole edit, with the shown frame installed at 1.30 s. The display refresh continued to draw during installation. The credited focused piece still uses prompt tasks.

The full 11-lane Node trial before page paint compaction installed the initial run in 21.85 s, 13.49 s after the last decode. It installed the edited frame in 1.59 s, then hit V8's approximately 4 GiB main-isolate heap limit partway through installing the new revision. This reproduced a failure to finish a full edit in the page installer. The cause of the desktop's 600 s wall cap remains undiagnosed. The page held both revisions while the replacement was incomplete. The old page store kept each piece's paint records and geometry payloads in addition to the installed geometry. The page now keeps the independent fact spans, joins equal adjacent facts, and uses the installed geometry to reconstruct inputs to a later paint edit. The full 11-lane ownership probe after this change completed the edit in 33.71 s. This diagnostic samples the owners before starting the edit clock. The repeated timing runs omit that diagnostic.

Compile lanes now retire after their last installed piece and close their page ports. Each lane holds at most one unpublished piece. Segment columns cover only spans meeting that piece, and the producer advances a per-record cursor past prior spans. Indexed edits search each decoder batch before accumulating the searched rows. During the read the worker sends native cache candidates near the requested frame instead of cloning every batch's native coordinates for the page. Late cache misses still replay the file.

## Fragment planning

Bodies use `ceil(estimated frames / lanes)`, with the final body clipped to the read, and no eight-pre-roll minimum. An indexed edit first installs the one-frame focus. Its remaining lanes pull one searched batch at a time and replay their lead-ins first. The search pool stays independent of the consumers, so lanes that are waiting for search cannot occupy every search slot. The focused frame is the additional edit fragment.

The initial wrapped read still carries normalized batches in file order. The scan has byte offsets early, but absolute image flags are only known after the ordered unwrap carries each batch from the preceding one. Compile lanes still receive searched rows through the coordinator. This leaves the read-side scheduling and direct ports in R61.4a and R61.3d incomplete. The measured synthetic uses 193 pre-roll and up to 67 lookahead rows. A full 11-lane plan processes 6,601 history rows, at most twice per file frame. A full 27-lane plan processes 10,717 history rows, up to three times per frame. The 27-lane prefix plan processes 7,293 history rows, with as many as eight consumers of one row. These are history counts. A single decoded and searched row can feed several of those consumers. On the 1,000-frame prefix, 27 lane-width bodies produced considerably more overlap and moved cold state and memory costs into the tail. After removing the minimum and before retiring lanes, one such run peaked at 19.17 GB RSS.

## Measurements

The baseline is the lead’s real-file desktop measurement. The local timing runs use the 8,192 × 4,001 generated synthetic. All six full Node trials completed. Values below show each trial and the median.

| Full synthetic, Node | 12 cores, 11 lanes | 28 cores, 27 lanes |
|---|---:|---:|
| Last drawing packet installed (s) | 8.44, 8.84, 9.09 · **8.84** | 11.74, 11.72, 11.80 · **11.74** |
| Whole read exact, installed (s) | 22.97, 24.27, 24.16 · **24.16** | 31.71, 31.88, 31.56 · **31.71** |
| Last decode to installed exact (s) | 14.53, 15.44, 15.06 · **15.06** | 19.97, 20.15, 19.76 · **19.97** |
| Edited shown frame installed (s) | 1.52, 1.55, 1.60 · **1.55** | 1.77, 1.85, 1.66 · **1.77** |
| Whole edit installed (s) | 32.29, 31.98, 32.90 · **32.29** | 46.14, 45.94, 46.02 · **46.02** |
| Peak Node RSS (GB) | 13.43, 12.96, 13.03 · **13.03** | 21.31, 21.14, 20.70 · **21.14** |

The 27-lane read consumed more restart rows and settled later than the 11-lane read. The new focused edit stayed below 2 s in Node. The full revisions used about 32 s and 46 s. The read-tail and whole-edit goals remain unmet at both concurrencies.

| Real-file baseline from the lead | Release-1 | Round 14 |
|---|---:|---:|
| Read end (s) | 5.77 | 7.26 |
| Whole run exact (s) | 11.4–12.0 | 104.7 |
| Hull eye hide / show (s) | 0.31 / 10.7–10.9 | 0.063 / 0.062 |
| Longest eye-toggle gap (ms) | 114–331 | 42–44 |
| Whole geometry edit (s) | 10.5–10.6 | Reached 600 s wall cap |
| Renderer RSS peak (GB) | 4.6–4.8 | 8.9 |

Chrome inside the default sandbox could not bind its loopback server (`EPERM`). With local launch approval, the 28-core, 1,000-frame prefix reached the last drawing packet in **2.90 s** before the Mac floor stopped Chrome. Its largest observed frame gap was **516.5 ms** and the sampled renderer RSS reached **5.22 GB**. The 12-core full run stopped under the same floor before the last packet; its last available renderer peak sample was **2.96 GB**. Both guarded runs preceded fact compaction and lane retirement. The final full-size repeat was also blocked before launch by the Mac free-memory guard. Full Chrome measurements of settlement, eye toggles and edits remain pending. A 20-frame smoke test on the final 12-core build verified the controls and clocks. It reached read end in 0.87 s and installed the read in 3.39 s, with a longest pre-edit frame gap of 516.6 ms. Eye hide/show took 22.1/18.7 ms, with a 22.1 ms longest eye gap. The edit drew its shown frame after 0.49 s and installed throughout after 2.24 s, with a 66.6 ms maximum edit gap. Peak renderer RSS was 3.45 GB. This smoke test checks the benchmark integration at reduced scale.

Each fragment time below is the acknowledgment of its last installed piece, measured from opening for the read and from the change for the edit. These are the first complete trials at each concurrency. Ranges are zero-based and half-open.

| Cores | Revision | Fragments in frame order | Installed clocks in the same order (s) |
|---:|---|---|---|
| 12 | Read | 364, 728, 1092, 1456, 1820, 2184, 2548, 2912, 3276, 3640, 4001 | 9.34, 11.65, 12.08, 14.30, 14.72, 17.07, 17.48, 19.82, 20.26, 22.62, 22.97 |
| 12 | Edit | 364, 728, 1092, 1456, 1820, 2184, 2548, 2912, 3276, 3640, 3985, 3986, 4001 | 24.85, 31.02, 32.29, 32.10, 31.31, 30.74, 30.47, 31.57, 30.20, 29.66, 31.84, 1.53, 4.35 |
| 28 | Read | 149, 298, 447, 596, 745, 894, 1043, 1192, 1341, 1490, 1639, 1788, 1937, 2086, 2235, 2384, 2533, 2682, 2831, 2980, 3129, 3278, 3427, 3576, 3725, 3874, 4001 | 14.74, 15.19, 16.11, 16.54, 17.39, 17.77, 18.67, 19.06, 20.02, 20.46, 21.35, 21.80, 22.73, 23.13, 24.00, 24.43, 25.42, 25.83, 26.78, 27.20, 28.12, 28.56, 29.43, 29.83, 30.93, 31.35, 31.71 |
| 28 | Edit | 149, 298, 447, 596, 745, 894, 1043, 1192, 1341, 1490, 1639, 1788, 1937, 2086, 2235, 2384, 2533, 2682, 2831, 2980, 3129, 3278, 3427, 3576, 3725, 3874, 3985, 3986, 4001 | 46.14, 30.14, 37.96, 45.99, 45.73, 45.47, 45.22, 40.73, 42.87, 39.68, 40.99, 40.47, 40.22, 44.94, 44.67, 39.41, 39.93, 44.40, 42.09, 44.14, 42.62, 41.30, 42.35, 43.38, 39.12, 43.13, 21.41, 1.78, 17.99 |

The fragment column gives exclusive ends. Each subsequent range starts at the preceding end. The focused edit is `[3985, 3986)` at both concurrencies.

## Memory ownership

This is a Node ownership probe on the full synthetic, with 11 parse and 11 compile lanes before disposable assemblers. Bytes are allocated backing bytes or delivery charges, according to the row. The Node process RSS contains the page, the coordinator, workers and the shareable file Blob. Its components cannot be mapped directly to Chrome renderer RSS.

| Owner | Last decoded packet installed | Whole run exact installed |
|---|---:|---:|
| Page packed coordinates, including image and cell tables | 250,124,344 B | 250,124,344 B |
| Page lossless native cache | 33,439,680 B | 33,439,680 B |
| Page received pieces awaiting installation, charged bytes | 69,244,824 B | 0 B |
| Page record store | 48,431 records, 67,640 spans | 53,533 records, 1,322,593 spans |
| Page slot layout | 47,650 slots | 50,201 slots |
| Worker searched rows and unpublished pieces | The live byte split is unavailable. | The revision's delivery and row queues were drained. |
| Worker Wasm | Unavailable | 247,005,184 B across 11 initialized lanes |
| Worker V8 heaps and external backing | Unavailable | 3,345,656,840 B used heap and 2,274,964,284 B external across 22 lanes |

The packed drawing and native arrays together occupied 283.56 MB. The native budget uses the estimated fractional columns, so it leaves the measured cell and image backing out of that combined estimate. The owned-array numbers cover only part of process RSS. The Node ownership probe peaked at 14.45 GB RSS. The round-14 report's 11.72 GiB figure used transport acknowledgment on receipt rather than page installation for the full wave. The renderer cap requires desktop Chromium measurements. The early Chrome sample of 5.22 GB on the 28-core prefix exceeded the release-1 cap before settlement. The 2.5 GB target and the four-way split among live searched rows, lane pieces, page payloads and native renderer allocations remain unverified on desktop Chromium.

## Scene content at frame 3,986

The reference probe archives `1e6c6f70` inside this worktree's ignored benchmark output and runs the release-1 `Baker`, wandering-image scan and whole-run assembly. It uses the bake's alive table and the old recompile with the hull rule hidden. The current probe obtains frame 3,986 through the production indexed restart and samples the page's installed range through its visibility mask. The file and type-only sidecar are identical. An image below is an atom or center whose displayed reference has a nonzero image suffix. [Content comparison](../../scripts/bench_run_content.sh)

| Synthetic scene | Polyhedra | Image centers | Atoms | Al atoms | Image atoms | Distinct file atoms drawn |
|---|---:|---:|---:|---:|---:|---:|
| Release-1, hulls shown | 2,081 | 33 | 7,176 | 1 | 1,114 | 6,145 |
| Current, hulls shown | 2,601 | 553 | 7,684 | 0 | 1,540 | 6,144 |
| Release-1, hulls hidden | 0 | 0 | 8,876 | 2,284 | 1,063 | 8,187 |
| Current, hulls hidden | 0 | 0 | 9,673 | 2,601 | 1,481 | 8,192 |

- Both runs draw 2,048 hulls on references without an image suffix. All 520 additional hulls are image centers. R53's boundary band and debounced image runs hold copies beyond the old placement window. The detected rule enables `image_centers`. The release-1 bake only grows hulls at centers and ligands available in its frame-one scene and wandering set. R54–R55 determine link state and locked faces on the current frame, so matching interior hull counts can carry different triangulations. [Current placement](../../web/src/build/engine/stream-image-units.ts)
- With hulls shown, there are 508 more atom records on this branch, including 426 additional references with an image suffix. Hull completion and the retained boundary runs account for the extra sites. R56 applies coverage to the hulls on the sampled frame, so their covered Al centers are hidden. The old bake takes its initial atom primitives and initial center suppression from frame one's static scene. One Al primitive remains visible there. [Current coverage mask](../../web/src/view/draw-data/slot-mask.ts)
- With the hull eye off, there are 797 additional atom records, including 418 extra references with an image suffix and 317 more Al primitives. The current result covers all 8,192 file atoms. A reference without an image suffix is not the only way an atom can be drawn, so the 379 extra records without a suffix do not mean 379 additional file atoms. R56 turns coverage and hull-only bringers off without recomputing image runs. The legacy whole-run scene is rebuilt from its head and wandering image inputs. In both implementations the detected Al–O rule is 0.4–2.1505 Å. R56.4 governs the static cutoff when rules are hidden. The default-visible comparison has the same detected cutoff inputs.
- These counts are for the synthetic and the two compile paths above. The lead’s private-file count comparison remains open.

## Remaining work

- Build the wrapped input's absolute image state early enough to feed fragments together, and route searched rows directly from parse lanes to their consumers.
- Get complete Chrome trials at desktop scale, including the eye and edit stalls, renderer ownership and RSS. The Mac's memory stop prevented three trials at each concurrency. The 1.5 s read tail, 3 s full edit, 100 ms maximum gap, release-1 RSS, and 2.5 GB memory target remain open.
- The production TypeScript and TSX ceiling is 56,000 lines. Vitest reported 3,027 passes and two existing expected failures. TypeScript and Biome passed. Pytest reported 298 passes and three deselections.
