# Step 6 round 9A worker report

The worker decodes and compiles on shared lanes and publishes exact ranges independently of the ordered legacy stream. The pooled compile passed the record and restart comparisons. The 4,001-frame Node run missed the R57.3a timing targets.

## Stage profile

The profile used Node 26.14.0 and the 256-frame dump from `scripts/gen_bench_dump.py`, with 2,048 Al, 4,096 O and 2,048 H atoms. The rules were Al–O hulls at 0.4–2.1505 Å with coverage, and bond maxima of 1.1155 Å for H–O, 1.748 Å for H–Al and 2.1505 Å for O–Al. The machine settings were h = 0.05, m = 3 and W = 64.

| Stage, ms per frame | Release-1 `1e6c6f70` | Round 8 `1135e5a0`, before changes | Round 9A |
| --- | ---: | ---: | ---: |
| Decode and read preparation | 6.09 | 6.26 | 6.23 |
| Candidate search | 2.138 | 0.961 | 2.191 |
| Machines | 0.831 | 0.345 | 0.575 |
| Hulls and epochs | 0.037 | 0.295 | 0.296 |
| Records and publication assembly | 1.087 | 1.821 | 2.239 |
| Image placement and other interval stages | Included in records | 0.973 | 1.107 |
| Outgoing publication clone or transfer | 0.00035 | Uninstrumented | 2.396 |

I bundled a local copy of the release-1 motion bench with the dump's type map and four 64-frame searches. I timed its actual `Baker` and whole-run builder with local instrumentation. Its hull time is the whole-run polyhedron builder. Its records time includes trace insertion, bake encoding, wandering-image and placement work, and whole-run assembly outside that builder. Its transfer time measures structured transfer of the baked pair arrays. All output stayed in the codex-6 worktree.

Round 8 and round 9A use the engine bench's later-frame counters. The decode column is read plus producer time minus producer time, over 256 frames. The stock round 8 motion bench failed to bundle because it imports removed modules. An adapted local copy against round 9A with release-1's deleted microbenchmark helpers restored measured 6.22 ms per frame for read and 10.62 ms per frame for the serial driver's opening and pushes, including its candidate trace. The table uses the engine bench for the current exact stages. The outgoing round 9A time measures Node structured cloning of decoded and exact publications with the wire transfer list. The release-1 transfer sends a different, smaller payload.

The steady single-worker compile cost c is **6.41 ms per later frame**, compared with **4.40 ms** before the change. The synthetic's round 8 skin rebuilt once across all 256 frames. The 64-frame path rebuilt on each batch. This synthetic favors the long-lived TypeScript skin. On the real files, the recorded release-1 improvements were 41.7 s to 3.3 s for batched readAll with six parse workers on the 1.1 GB run, and 28.0 s to 3.9 s for candidate pass 1 on the 234 MB dump. [Motion log](../archive/motion-log.md) · [Data model audit](data-model-audit.md)

## Worker changes

1. The production detector calls fastatoms with the skin inside each search and a cutoff per named kind pair. It folds positions, restores canonical shifts on the indexed unwrapped basis, and excludes far endpoints. The compile keeps 64-frame batches and the read keeps its 4 MiB byte cuts. The shared pool has cores minus one lanes and gives ready parse requests priority.
2. Workers replay from the composed lead-in, with the frame-1 placement seed and the required lookahead. The coordinator folds clipped histories in file order, joins touching equal spans, and keeps the earliest warnings. Internal startup spans stay numeric. The pooled parity tests cover batch sizes 1, 7 and 64, one to four lanes, the existing oracle inputs, and a seeded walk with W shorter than its hull lifetime.
3. Frame 1's decoded packet can arrive before the opening header. Later packets publish after ordered normalization reconciles the absolute image flags. Exact ranges publish as the pool returns them. An edit gives the shown frame its own first range, then dispatches the rest. A test forces an out-of-order completion and checks both channels.
4. The pooled compiler makes all rules' geometry available, including rules hidden at load. Atom payloads carry optional `bringers: { bonds: number[], polyhedra: number[], shell: boolean }` per segment. The arrays use config rule indices. An independently placed, selected site omits the field. The test hides both completing bond rules and the partner element at load, compares the emitted geometry, and follows the partner into and out of the display box. The benchmark config has no hidden rules, so the added hidden-rule record count and bytes are zero. Static Python and TypeScript membership use every bond rule, and static search reach uses every geometry rule. Static drawing omits hidden rules. No Python scene golden changed.
5. Restart tests exercise two nonzero phases, random starts and a start in the middle of a block. Starting one frame late loses the preceding block's hull in the sufficiency fixture. The original tip is saved at `refs/rewrites/codex-6-before-r9` (`1135e5a0`). The scene readers and the `0|0` contract are in `9b9d9ecf`. The shared window setting and config goldens land together in `85a0cbdd` in place of the Python-only `620aaed5`.

## 4,001-frame Node run

The harness uses real worker threads and the normal worker entry. The read clock includes creation of a shareable Blob because Node cannot clone file-backed Blobs across isolates. It uses 11 lanes from 12 logical CPUs. The edit lowers the Al–O hull maximum by 0.05 Å at frame 3,987. Times end at worker publication, before page install and draw.

| Milestone | Measured | R57.3a comparison |
| --- | ---: | --- |
| First decoded frame | 1.69 s | Browser comparison remains for the lead |
| Last decoded frame | 40.04 s | Misses the 5.9 s reference ceiling |
| Exact run in | 45.56 s | 5.52 s after this read, versus 2.33 s from 4,001 × c ÷ N |
| Edited shown frame exact | 1.61 s | Misses 0.30 s. This restart reads 197 lead-in frames plus the shown frame and lookahead |
| Whole replacement | 45.90 s | Misses 2.33 s from 4,001 × c ÷ N and the 11 s reference |
| Longest drawn-frame gap | Unmeasured in Node | The under-100 ms gate needs the page and desktop browser run |

Before clipping lead-in records in the worker, the same harness reached last decode at 52.62 s, exact run at 56.99 s, first exact edit range at 2.09 s and replacement at 55.00 s. The read remains constrained by the shared lanes while scanning, decoding and independent compiles compete. Exact edits pay for a fresh frame-1 context and overlapping lead-ins. The c/N estimate counts each output frame once. Late 64-frame ranges in this config can process over 250 frames including overlap. Range serialization, transfer and ordered compatibility publications remain on the compile or delivery path. The real-file alternating comparison and browser timing gate remain open.

## Page handoff

- Subscribe to the two additions in `run-protocol.ts`. The worker sends `RunRangeReply` alongside `RunReply` to preserve type checking before the merge. Wire both kinds into the page's message union. Buffer early decoded packets until the header is available, then install by absolute frame index under the existing window and memory rules.
- Use each range's `[from, to)` and `configRevision`. Its `delta.frameCount` is `to`, and its frame arrays contain only that interval. Treat records as upserts by content key. Endpoints are absolute and clipped. Track decoded availability separately from installed exact coverage. Merge touching equal segments, keep the earliest warning, and install in slices of about 4 ms. Keep drawing the previous exact range until its replacement arrives. Drop obsolete or rejected revisions from selection.
- A pooled read emits `run-opened`, `run-frames-decoded`, `run-range`, ordered legacy `run-delta` and `run-settled`. A pooled geometry edit emits `run-range`, the legacy shown-frame `run-edit-prefix` and `run-edit-forward` when there are forward ranges, then `run-replaced`. Paint still uses `run-restyled`. Exact ranges precede their legacy deltas. The opening header precedes its exact range. An edit range carries no header. Apply the active revision's rule and display-window metadata when retiring the whole-run replacement. Keep terminal errors and window replies.
- Resolve rule and style eyes on the page. Draw a brought atom if any listed bond or polyhedron rule is visible or its shell flag is set. Apply element and element-style eyes to the atoms and the bonds ending on them. Resolve coverage from visible hulls and the current coverage checkbox. In pooled records, `covers` identifies geometry eligible for coverage.
- In the run class table, use `none` for `bonds.*.visible`, `polyhedra.*.visible`, `clusters.*.visible`, `bond_styles.*.visible`, `polyhedron_styles.*.visible`, `elements.*.visible`, `element_styles.*.visible`, `polyhedra.*.hide_covered_bonds` and `polyhedron_styles.*.hide_covered_bonds`. Apply the same classification to `representation` changes used for the element eyes. The pooled path bypasses visibility replay. The non-pooled serial driver retains the old visibility-replay path used by the compatibility tests.

## Verification and reproduction

The required Vitest, TypeScript, Biome and Python golden/always checks passed. The rewritten shared-settings commit also passed the TypeScript config parity file. An optional broader `tests/config` run at that intermediate commit reported three document parity differences in a periodic-window case and two style-edit cases. Those cases are outside the shared-settings check and remain unverified on the branch tip.

Bundle `web/bench/pooled-run-bench.ts` and `web/src/build/motion/entry.ts` with esbuild using `--bundle --platform=browser --format=esm '--external:node:*'` and an `.mjs` output extension. Run the benchmark with the motion bundle path, dump path, JSON config path and frame count. Set `BENCH_CLONE=1` to time the outgoing clone and transfer.
