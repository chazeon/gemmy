# Step 6 round 9, stream B

## Baseline profile

The baseline was `1135e5a0`, using headless Chrome 158 on macOS arm64, a 1280 × 800 viewport, and the unminified production viewer build. The dump came from `scripts/gen_bench_dump.py` with its default 4,001 frames and 8,192 atoms (2,048 Al, 4,096 O and 2,048 H). The config used Al–O hulls from 0.4 to 2.1505 Å with covered bonds hidden and bond maxima H–O 1.1155 Å, H–Al 1.748 Å and O–Al 2.1505 Å. The edit moved the hull maximum to 2.05 Å at frame 3,986.

The `run-replaced` message callback took **4,864 ms** from entry through the page install. The longest animation-frame gap during the edit was **5,816 ms**. The callback timer excludes deserializing the worker message and the subsequent rendered frame. Chrome's 1 ms CPU samples attribute the following time to functions reached by the replacement. Inclusive rows overlap.

| Function or path | Inclusive sampled time |
|---|---:|
| `layoutOfRun` | 4,358 ms |
| `growFrom` | 4,075 ms |
| `writeSolids` | 2,821 ms |
| `writeBonds` | 568 ms |
| `RunStore.replace` under the layout construction | about 200 ms |
| `writeTopologies` | 186 ms |

The hottest leaf groups were segment traversal and decoding (about 910 ms under the sampled `PackedSegments` name and 798 ms under `at`) and the body of `writeSolids` (842 ms). The profile sampled about 395 ms in garbage collection across the edit. The solid writer searched the same topology history for each solid segment. Both the page replacement and the layout construction rebuilt stores.

The archived release-1 measurements attribute the worker-side gains to batched `readAll` with a six-worker pool (41.7 s → 3.3 s on the large dump), a separate bake worker (roughly 30 → 200 delivered frames/s), and batched, named-pair `neighborListBatch` (28.0 s → 3.9 s on the 234 MB dump). The Chrome profile above measures the page after that worker work has happened. [Motion log](../archive/motion-log.md) · [Data model audit](data-model-audit.md)

## Changes

1. Exact ranges install by revision in animation-frame slices. A range becomes eligible after its points, topologies, records and slot references are all installed. The store joins equal, touching fragments by key while preserving distinct payloads and dash-length anchors. The play head picks the newest complete revision at the requested frame or the nearest drawable exact frame when the requested one is absent. Interpolation stops at a revision boundary. The worker acknowledgment advances over the contiguous installed prefix.
2. Drawing coordinates and time steps are accepted by absolute index independently of geometry, including out-of-order packets. The page uses the existing 16-bit coordinate format, 256 MiB threshold, 64-frame window radius and prefetch policy. Any resident exact revision can use the same coordinates.
3. Rule, style, coverage, element and center-atom toggles update the range layout's masks. The existing center checkbox sets the element or label visibility, so it follows the same route. Rule indices remain tied to the publication's config and rule IDs. Atom-segment provenance uses the same `bringers` placement and fields as stream A's atom segments. Coverage uses visible hulls. Element eyes also hide endpoint bonds. The legacy motion protocol retains its original routing until its messages are retired.
4. Visibility refreshes use the relevant range's owners and, for a stationary eye change, the current active owners. Solid history lookup starts at the first possible overlap. The slot tables and solid writer are split along the same lines as the earlier page-install branch. Exact trajectory edits stop subscribing to the unused static head compile. A failed read can still request the static frame on demand. A full exact revision releases older layouts once it covers the whole settled read. Rejected partial revisions restore the previous coverage and discard queued slices.

## Comparison

| Action | Round 8 baseline | First range build | Range build with visibility and static-head changes |
|---|---:|---:|---:|
| Read through exact settle | 517 ms | 500 ms | 667 ms |
| Polyhedron maximum-distance edit | 5,816 ms | 433 ms | 617 ms |
| Polyhedron eye hide | 1,150 ms | 183 ms | 33 ms |
| Polyhedron eye show | 5,716 ms | 150 ms | 33 ms |

Each range run used the worker test double and installed all 4,001 frames in both geometry revisions. The action boundaries for read and edit are the drop through settle and the edit through full range installation. The range build's eye intervals cover ten animation callbacks after each toggle. The baseline eye intervals include the resulting worker publication and the next draw. The baseline hide and show callbacks spent 824 ms and 4,908 ms in their synchronous handlers, respectively.

The optimized build met the 100 ms goal for both eye directions. Read and maximum-distance edit still exceeded it. During the read, the worst measured long task was 656 ms. The opening profile sampled 181 ms in the static compile and roughly 188 ms in React rendering across the first second, with synchronous first-scene installation and a later opening publication also visible in the profile. The read's longest install slice was 7.8 ms. During the edit, the longest install slice was 464 ms and the profiler sampled 3.49 s under garbage collection across the action. The heap retains incoming range objects and both revisions while the edit catches up. The worker timing double posts the range objects with today's record arrays, so the measured heap and edit gap also reflect the double's delivery and cloning path. The cooperative budget stops admitting more record groups after about 4 ms and cannot interrupt a collection in progress. The first range build also had an outlier, with longest slices of 6.5 ms during read and 434 ms during edit. It sampled 252 ms in the now-removed static compile during the edit.

## Test double and merge

The Vitest double compiles a whole run using today's compiler, clips each collection's records and frame columns to disjoint half-open ranges and delivers those ranges out of order. It supplies 16-bit drawing packets independently. The mask tests compile geometry with the tested eyes open, infer atom bringers from active hulls, completing bonds, the configured display box and selection, then author the requested eyes separately. They compare the drawings with the whole-run sampler and expected record filtering. The browser timing double runs today's real trajectory reader and compiler in the old worker, then converts publications into R58 messages in that worker. It measures page installation and frame pacing under delivery of shuffled exact ranges. The timing double uses the original geometry records and coordinates. Provenance and hidden-at-load cases are covered by the unit double. The planned parallel worker is a separate integration measurement.

R58 still needs these integration details:

- The page buffers any early decoded packets until `run-opened` supplies the exact head and read metadata. It ignores duplicate old geometry messages once it sees the range channel. The existing worker on this branch still uses those older messages and remains covered by its integration tests. Stream A declares its two replies in a separate `RunRangeReply` union, and this branch includes them in the page-facing `RunReply` union. The reply field shapes agree.
- R58's delta lacks a revision header. The page takes periodic axis kinds, the source comment and made-up box from the opening, and reconstructs the edited display window, rule names and bond reach from the page config and the received anchors. Any future nonderivable header changes need a protocol field.
- In exact mode, paint edits request assembly ranges and retain a separate style revision. Stream A's intermediate worker emits whole-run `run-restyled` for its paint class. This routing keeps revision selection atomic while using that draft protocol. Style edits need a range-producing paint path to retain the cheaper worker specialization.
- Window replay uses the worker's generation until a worker completion or decoded packet confirms a new one. A partial exact edit can change the drawing without changing that generation. When removing the dual-protocol completion, keep the window requests valid for the read or preserve a worker generation acknowledgment.
- The default rules have no rules hidden on load, so there is no record or memory increment from enabling hidden-at-load rules in the default configuration. No separate real-worker measurement was made with hidden rules configured.

Vitest, TypeScript, Biome, and the Python golden and always checks were run before each commit. Release-1 parity, stream A throughput, and desktop performance on the real dump remain for the integrated benchmark.

The local harness and raw Chrome CPU profiles are under the ignored `web/test-results/` folder in this worktree. The harness is `round9-profile.mjs`, `round9-before-eyes.mjs` and `round9-after2.mjs`, with `range-worker.ts` and the generated synthetic dump in the same folder.
