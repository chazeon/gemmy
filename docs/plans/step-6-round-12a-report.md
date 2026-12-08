# Step 6 round 12A

## Static parity

The parity helper checks winding and builds the existing hull-facet form before sorting scene collections by their content keys. Scene v6 point, topology and material references already name keys. The order of topology-local points and their face indices is preserved. All 104 TS/Python parity cases passed, including three large cases run separately. No residual compile divergence or golden change was required.

## Restart reach

Let `w = W − 1` and `d = max(0, m − 1)`, where `m` is the configured debounce. `P` and `L` are the maximum sums of the backward and forward columns along enabled paths. The table is in [restart-reach.ts](../../web/src/build/engine/restart-reach.ts).

| Stage | Backward | Forward | Inputs |
| --- | ---: | ---: | --- |
| Candidate search and far mask | 0 | 0 | Indexed frame |
| Pair machines | `w + 2d` | `2d` | Candidate search |
| Link machines | `w + 2d` | `2d` | Candidate search |
| Fragment partition | `w + d` | `d` | Pair transitions. The link bank shares their publication watermark. |
| Keep centered | `w` | 0 | Partition, far mask |
| Image placement | `w + 2d` | `2d` | Partition, centering, far mask |
| Locked hull anchor | `w` | `w` | Link transitions. Adaptive hulls add zero block reach. |
| Dash anchor | `w` | 0 | Images, pair transitions and hulls that affect drawing |
| Warning facts | 0 | 0 | Far mask, pairs and images. Earliest claims join across fragments. |

For the round 11 synthetic config at `W = 64`, `m = 3`, `L = 67` in all four rows.

| Keep centered | Paint can reuse anchors for solid bonds | P |
| --- | --- | ---: |
| Off | Yes, current default | 193 |
| On | Yes, current default | 325 |
| Off | Solid-only run with `paintAnchors: false` | 130 |
| On | Solid-only run with `paintAnchors: false` | 262 |

The default keeps solid-bond anchor lengths so a solid-to-dashed or solid-to-dotted paint edit can reuse the records. `paintAnchors: false` omits those lengths in a solid-only range, and a config with styled dashes still uses the dash path. The shorter mode requires a caller that can supply the anchors if a subsequent paint edit introduces dashes. The current page/worker integration stays on the paint-compatible default.

The tests check the following dependencies and publication boundaries. [Restart cases](../../web/test/engine/run-restart-reach.test.ts) · [Full-run and randomized restarts](../../web/test/engine/run-restart.test.ts)

| Fixture | What fails one frame short |
| --- | --- |
| Standalone pair and standalone image at W = 7 | The zero-shift bond or atom is missing at `P − 1 = 5` |
| Pair or image into a dash block at W = 7 | The first length falls to 0.8 Å at `P − 1 = 11` |
| Locked hull from a link hold at W = 7 | The full run's hull differs at `P − 1 = 11` |
| Locked hull coverage into a dash block at W = 7 | Missing the first link decision changes the dash anchor from 1.2 Å to 1.8 Å at `P − 1 = 17` |
| Locked-hull forward reach at W = 7 | Six future frames settle the first exact hull. Five leave the range unsettled. |
| Partition into centering and image placement at W = 7 | A flickering bridge changes the reference fragment or its drawn image when the first decision cannot be recovered |
| Centering into images into dashes, round 11 regression | The original chain needs `3w` in this fixture. One frame less changes the anchor from 0.9 Å to 0.3 Å. The configured planner reaches at least that far. |
| Independently searched slices | The indexed compile and inline compile agree on the packed delta, including translation and a dash anchor at the exact boundary |

The suite also tests reach reductions with centering, dash anchors and locked hulls turned off. It does not establish a separate sharp lower bound for every edge of the table, or for the configured maximum under nonzero debounce.

## Engine API for 12B

1. Build the file-head context with `prepareRange(source, head, options)`. Use the same config, hysteresis and resolved structure for candidate slices and the history lane.
2. Plan the indexed input interval using `compileReach(source, options)` and clip to the file. Use the existing `decodeIndexedBatches` with `absoluteFlags: true` for frames absent from the page's exact native frame cache. Packed 16-bit drawing coordinates cannot substitute for the exact fractions and absolute image flags used by the compiler.
3. Run `prepareRangeCandidates({ source, options }, frames)` on any contiguous slice in a parse lane. Use batches of about 64 for the native skin list. Each returned row has its absolute index, unwrapped geometry and typed candidate columns. Transfer each distinct backing buffer once, or clone shared arrays. Supply slices in file order to `compileIndexedRange` as `batches`. That runner also accepts raw frame batches for inline search and indexed cache misses. `compileRange` accepts the same two row shapes for synchronous callers.

Candidate slices never carry binding IDs from another machine bank. The interval engine processes search, machines, partition, translation, image placement and epochs through the supplied lookahead. It starts segment writes and collects frame metadata at the publication boundary. The portion of pre-roll before the first needed dash block collects only the live stage inputs and the far warnings. If the range starts inside a dash block, the final pre-roll frames of that block resolve draw eligibility and anchor lengths through the geometry cascade. That part still forms pending record values, while painting, segment writes and range extraction stay outside pre-roll. Lookahead has no record cascade. The motion worker protocol needs a candidate-slice job and an ordered input to the fragment lane. Page-cache reuse, search fan-out across the real worker pool and solid-to-dashed paint routing belong to 12B integration.

## Performance

Node 26.14.0 on macOS arm64. The synthetic dump used the first 513 frames of the 8,192-atom workload from `scripts/gen_bench_dump.py`, with the round 11 Al–O hull and H–O, H–Al and O–Al bond cutoffs. Keep centered was off. The probe used the native fastatoms batch search, no private input, and a cold range starting at index 320. With `P = 193` and `L = 67`, a one-frame range consumes 261 frames and a 64-frame range consumes 324.

| Measurement | Median |
| --- | ---: |
| Serial pre-roll, searched rows already supplied | 1.74 ms per input frame |
| Pre-roll including search, with resident decoded frames | 3.54 ms per input frame |
| One-frame exact publication, resident decoded frames | 0.99 s |
| One-frame exact publication, indexed decode | 2.25 s |
| First publication from a 64-frame range, indexed decode | 2.87 s |

The first four medians are from four repetitions. The 64-frame measurement has three repetitions and includes the full range returned by the current API. The history-only clock starts before the history stream opens and includes consuming the searched slices through the pre-roll boundary. The combined clock includes all candidate search work over the same input. The cold indexed clock includes reading those indexed bytes, decoding, search, history, assembly and range extraction. File scan and reusable file-head context setup happen before all fragment clocks. No coordinator clone or parse-lane fan-out is included.

The serial pre-roll spends about 0.43 ms/frame on the machines, 0.68 on image units and runs, 0.31 on image placement, 0.23 on epochs and 0.03 on collecting history changes. The one-lane result is above the 0.3 s budget. The last-decode settlement and whole-edit targets need the integrated worker pool and were left unmeasured here.

### Candidate search

Release-1 and the current engine both use a 1.5 Å skin and native `neighborListBatch`. The folded positions now go directly into the batch buffer. A slice also classifies each distinct atom-name pair once. The pair list, cutoff checks, distance precision and unwrapped shifts are preserved.

| Search path on the 193-frame synthetic slice | ms/frame |
| --- | ---: |
| Round 12A baseline, six alternating comparisons | 1.90 |
| Round 12A updated, same six comparisons | 1.82 |
| Release-1 candidate conversion and skin pass, four repetitions | 1.83 |
| Archived release-1 real-dump reference | about 1.8 |

The paired runs hashed the candidate indices, shifts, Float32 distances and far lists after timing. Each before/after pair had the same digest. The release-1 probe used the tagged candidate implementation with the same vendored search interface and its configured 5% hold reach. The current policy retains a 20% minimum search reserve. It emitted about 2.64 million raw candidate rows where release-1 emitted 2.37 million. Native time was about 1.53 ms/frame now and 1.39 in the release-1 probe. The extra native work persists, while total synthetic candidate time was within 0.01 ms/frame of release-1. The real-dump gap remains unverified.

## Production lines

Counting tracked TypeScript lines under `web/src/build/engine`, including `machines`, the engine went from **10,616 to 10,610 lines**. The existing settled image-run reference and outline helpers with no production callers moved intact to test support. The viewer line ceiling stays in place.
