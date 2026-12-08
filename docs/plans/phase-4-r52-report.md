# R52 trajectory compile report

The interval producer read and finalized the dense 400-atom walk in **1.184 s** on the Mac, down from **2.601 s** at the worktree’s starting revision. The 4,998- and 198-atom stishovite runs also finished below the supplied v5 desktop times. The walk retained **25.7 MiB of JavaScript heap** at the end, down from **189.4 MiB**. The complete producer and reader still exceed the R51.3 memory estimate.

## Implementation

- Frame 1 seeds one skin list, machine bank, and partition. Membership reads the seed candidates directly at Float64 distances. A skin-list row caches its dense pair binding until a rebuild, and machine transitions carry the originating machine id into assembly.
- Assembly uses numeric ids for images, records, and contributors. Bond instances are addressed from either endpoint through per-machine image slots. Retained placement runs cache their member image ids. Atom, hull, bond, and arrow work follows dirty queues and contributor zero crossings. The Cartesian limit check can skip a frame of per-image tests when one conservative bound certifies all existing images.
- The interval writer orders record batches by key and materials by id. The oracle compares record keys, warning messages, and material ids in canonical order. Wire keys are constructed at publication. The sampled scene retains its existing rule and topology draw order.
- Segment boundaries, variant ids, and the latest joined span live in typed buffers. Repeated segments share payload variants, including constant variants across images. Packed ligand ids back the hull facts and topology points, and translated copies share the occurrence’s packed face table. Paint edits still have access to the original style facts. EOF releases the search, debounce, and assembly detector state.
- Adaptive hulls use a displacement certificate derived from their supporting triangles. A certificate is reused only while the oriented volume bounds and the solid classification hold. Near-degenerate clouds fall back to the geometry rules. Locked hulls use a single classification per build. The benchmark’s stish rules use locked hulls, so the adaptive shortcut is verified by the oracle test with a small ligand movement followed by a face change.

## Timings

macOS arm64, Node 26.14.0, Vitest 5.1.0 for tests. The baseline is worktree HEAD `6e7989e8` before the changes. Both revisions used the updated file-backed `web/bench/engine-bench.ts`, the explicit `stish` rules, h = 0.05, m = 3, batches of 64 after frame 1, and a final drain. The fixtures came from `scripts/make_trajectory.py` and the benchmark’s seeded walk generator. Each measurement ran in its own Node process, one at a time. Values are medians of three runs. Timing excludes the explicit GC checkpoints. Read plus producer includes the head read, framing, decoding, normalization, and delta creation. The supplied desktop v5 numbers include its page install and first draw. A browser or page timing comparison remains for step 6.

| Input | Frame 1 producer, ms before → after | Frame 1 read + producer, ms before → after | Producer, s before → after | Read + producer, s before → after | Supplied v5, s |
| --- | ---: | ---: | ---: | ---: | ---: |
| walk400×300 | 269.2 → 105.0 | 310.3 → 145.3 | 2.486 → 1.073 | 2.601 → 1.184 | 2.65 |
| stish4998×40 | 366.2 → 148.0 | 428.4 → 207.3 | 0.681 → 0.313 | 0.862 → 0.485 | 1.53 |
| stish198×500 | 32.9 → 18.5 | 48.8 → 33.5 | 0.190 → 0.093 | 0.285 → 0.177 | 0.48 |

The three walk read-plus-producer times were 3.833, 2.538, and 2.601 s before, and 1.184, 1.181, and 1.191 s after.

| Stage, ms per later frame | walk before | walk after | 4,998 before | 4,998 after |
| --- | ---: | ---: | ---: | ---: |
| Search | 0.871 | 0.788 | 1.082 | 0.907 |
| Machines | 0.429 | 0.253 | 0.403 | 0.249 |
| Partition | 0.000 | 0.000 | 0.000 | 0.000 |
| Translation | 0.000 | 0.000 | 0.000 | 0.000 |
| Image tests and debounce | 0.073 | 0.047 | 0.676 | 0.661 |
| Placement and Cartesian cuts | 0.119 | 0.008 | 1.606 | 1.367 |
| Epochs | 1.894 | 1.488 | 0.016 | 0.014 |
| Assembly step | 3.937 | 0.382 | 3.921 | 0.708 |
| Delta drain | 0.083 | 0.267 | 0.198 | 0.320 |
| Producer wall time | 7.41 | 3.24 | 7.95 | 4.24 |

Each stage and the wall time were aggregated independently. The drain now includes expanding packed faces and serializing record ids for the consumer. On the walk, placement visited 1,288 dirty units, and epochs built 15,473 locked hulls. The 4,998-atom file still spent 1.37 ms per later frame in placement, where the configured Cartesian cuts frequently require per-image checks.

## Memory

All values are MiB. Heap values are after explicit GC. The middle sample is the first batch boundary past half the file (190, 36, and 255 final frames respectively). The 40-frame fixture has only one batch after opening. RSS peaks include the reader and Node’s allocator.

| Input | Frame 1 heap before → after | Middle heap before → after | End heap before → after | Teardown heap before → after | Peak RSS before → after |
| --- | ---: | ---: | ---: | ---: | ---: |
| walk400×300 | 65.1 → 23.6 | 146.4 → 35.8 | 189.4 → 25.7 | 11.2 → 10.5 | 623.7 → 333.1 |
| stish4998×40 | 124.8 → 50.5 | 132.3 → 55.4 | 132.8 → 24.7 | 10.9 → 10.4 | 444.8 → 319.8 |
| stish198×500 | 14.7 → 11.2 | 17.9 → 12.9 | 19.8 → 12.5 | 11.0 → 10.5 | 193.3 → 132.3 |

| After, MiB | Metric | Frame 1 | Middle | End | Teardown |
| --- | --- | ---: | ---: | ---: | ---: |
| walk | External | 12.6 | 49.8 | 33.5 | 16.4 |
| walk | Array buffers | 7.7 | 41.2 | 12.4 | 1.2 |
| walk | Fastatoms Wasm capacity | 19.6 | 19.6 | 19.6 | 19.6 |
| 4,998 | External | 15.5 | 40.1 | 31.6 | 23.8 |
| 4,998 | Array buffers | 11.7 | 27.0 | 19.8 | 1.1 |
| 4,998 | Fastatoms Wasm capacity | 16.3 | 28.3 | 28.3 | 28.3 |

External and array-buffer totals overlap. The Wasm column is allocated linear memory capacity. In the walk, stage-owned typed capacity at frame 190 was about 1.88 MiB search, 4.71 MiB machines, 0.02 MiB placement, 0.03 MiB buffered frames, and 10.16 MiB assembly including packed faces and ligands. At EOF the detector buffers were released. Assembly retained 10.33 MiB of typed buffers across 93,021 segments, or about 116 bytes per segment in typed storage, plus JavaScript descriptors and facts. The R51.3 estimate for the walk is 2.75 MiB of frames plus 8.87 MiB at 100 bytes per segment and search working memory. At EOF the gap over teardown was 15.2 MiB of JavaScript heap and 11.2 MiB of array buffers. Retained variants and descriptors add to the typed log’s cost. The reader and transient buffers also contribute to the process samples.

The bench can capture a single checkpoint per process with `GEMMY_SNAPSHOT` and `GEMMY_SNAPSHOT_AT`. Node 26.14.0 needed `--no-heap-profiler-use-embedder-graph` to write the EOF snapshot on this Mac. Snapshots were taken separately from the timing runs.

## Verification and remaining work

- Vitest passed all 44 engine files and 608 tests. TypeScript, Biome on changed TypeScript files, and the import and positional-parameter guards passed. The 16 Python golden scenes passed without regeneration. Python scene order was unchanged.
- The residual costs are locked hull construction on the walk, image handling with Cartesian cuts on the 4,998-atom file, and wire materialization during drain. The general cluster geometry watch still enumerates changing geometry and interns member tuples. Image debounce and fragment tracking still use bounded JavaScript collections for variable-length inputs. The settled reference adapter still consumes the legacy machine-run keys.
- Stage counters expose retained typed capacity. Per-stage accounting for JavaScript objects and the total R51.3 memory budget remain open. The production cutover, page installation and timing, 16-bit frame storage, and provisional-run retirement remain step 6 work.
