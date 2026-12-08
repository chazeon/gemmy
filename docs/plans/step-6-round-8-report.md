# Step 6 round 8 · R55

## Changes

1. Saved `f377d07d` as `refs/rewrites/codex-6-before-config-split`. The Python schema and shared 64-frame default are in `620aaed5` (R54.4), before the TypeScript consumer. The preceding viewer-default commit keeps a new shared field out of the resolved viewer config until its schema accepts it.
2. Python, the TypeScript static compile, and both run producers canonicalize hull faces at the 1° hard-edge threshold. Adjacent soft faces form a patch with an oriented boundary, fanned from the lowest ligand atom index. The motion certificate also bounds crossing the 1° threshold. No stored scene golden changed. The `near-flat-1e-3` and `near-flat-1e-3-x1000` parity cases now explicitly check two oppositely wound fans on one common diagonal, because both sides of the thin solid are within 1°. A separate test pins the base fan on a near-flat square pyramid.
3. Locked hulls now use phased frame blocks keyed by the frame-1 center atom index and rule. The stream schedules anchors for each phase, and only checks between anchors while the current block still needs a non-line frame. The vote and its certificate bypass are gone. Adaptive hulls still use their frame's canonical faces.
4. A history-enabled run's hull identity includes its center image, rule, relative ligand images and oriented canonical triangles. The epoch part uses the ligand set alone. Returning content reuses the interval record and appends a segment. Change 21 still draws on the same frames. The static and explicit history-off scene key keeps its existing fixed `0|0` suffix. `record-history.ts` already stored segments by the enclosing record and had no ordinal dependency.
5. The ordered read owns the frame offsets or binary steps, cadence checkpoints, and sparse absolute image flags. The normalizer folds wrapped input's unwrap into those flags before recording them. Indexed decode rebuilds any frame's fractions and flags from that read. A normalization edit still starts a separate read. The worker can also range-read its existing bounded-memory native position cache, and unseekable gzip uses its retained normalized frames.
6. Fragment partitions expire their last decided raw partition after W. Centering expires the last computable translation and falls back to the drawable atoms under R7. Image start and hold share the machine's window test. Image debounce fills and drops per shift and restores only uncovered frames, using the latest-start filled image. Bond lengths are anchored at the first drawn frame of a block, including when a bond leaves and returns within that block. The streamed reserve grows from finalized anchor lengths. Visibility routing uses configured completion, and warnings keep the earliest frame for each subject.
7. The independent distance reference scans backward for the last deciding frame. Numeric cases use W = 5, 6, 7 and 8 with deliberate long band stays. The bank suite also includes an infinite-window run. The short-window run tests compare against the whole-run oracle and cover a locked hull changing faces in a later block. The restart tests use 24 random shown-frame selections and compare every suffix collection by record key, all segments and their payloads, and the lattice, origin and translation arrays. A worker integration test holds the earlier replay while verifying the late edited range against a complete oracle. The preview also reuses archived candidate rows when their reach covers the edit and the indexed range is complete. A separate suffix test compares that path with a fresh search.
8. Both config parity failures were ordering failures in `test_ts_config_edit.py`. The edited rocksalt scene and added stishovite polyhedron produced the same keyed records in different orders. The test now sorts its comparison by key, including the stishovite face sets, under R52.1. All 218 config parity tests pass.

No files in `web/src/view/draw-data` changed.

## Restart budget

`web/src/build/engine/restart-reach.ts` composes the paths. Let `w = W − 1` and `d = max(m − 1, 0)`. Each distance machine needs `w + 2d` prior frames. A locked hull can use an anchor from the preceding block, so the hull path adds `2W − 1`. The placement path adds `w + d` for fragments where used, `w` for centering where used, `w + 2d` for image start and debounce, and `w` for a bond block where used. The lead-in is the machine reach plus the longer of those two paths. The forward reach is `4d` plus `d` where fragments are used. Including the shown frame and its interpolation neighbor, the worker reads through that forward reach or true EOF.

A cold edit starts at the shown index minus this lead-in, clipped to frame 1, and obtains the frame-1 placement context separately. Scratch state uses the true absolute block phases and applies boundary exemptions only at true file boundaries. Once the exact range covering the shown frame is sent, the worker completes the full replacement in the background for navigation outside that range and for full-run metadata. The synthetic configuration uses a 197-frame lead-in and 8 frames of forward reach.

## Non-planarity and the round 7 regression

The benchmark generator places four nearest oxygen ligands around each Al center. The four form a thin tetrahedron when thermally displaced out of their nominal plane. Across 4,001 frames and 2,048 centers, the two nominally flat creases per hull had the following angles. Heights are the absolute distance of the fourth oxygen from the plane through the first three, using the dump's stored positions.

| Measurement | Median | 75th percentile | 90th percentile | 95th percentile | 99th percentile | Max |
|---|---:|---:|---:|---:|---:|---:|
| Crease angle | 3.193° | 5.449° | 7.792° | 9.286° | 12.214° | 26.372° |
| Maximum crease per base | 3.267° | 5.575° | 7.970° | 9.495° | 12.477° | 26.372° |
| Fourth-corner height | 0.0534 Å | 0.0912 Å | 0.1304 Å | 0.1553 Å | 0.2042 Å | 0.4053 Å |

Both creases were below 1° on 1,340,879 of 8,194,048 bases (16.36%). Another 62,183 bases (0.76%) had exactly one crease below 1°. The 1° contract therefore preserves many genuinely distinct triangulations on this synthetic. The near-2,048 occurrence target assumes much flatter bases than the generator supplies.

Round 6 removed a locked slot from its watch list after its first valid hull. Round 7 kept it on that list for the rest of its epoch to populate the vote. Every watched frame computed the ligand coordinates and ran the certificate. A miss built and compared the hull and made a new certificate. Even a hit still updated the vote and compared its result. With 2,048 stable epochs, a 63-frame prefix visited up to 129,024 locked slots under round 7, compared with one initial hull per center under round 6. Replacing the vote removes the per-frame work and the downstream record churn from changed winners. The old certificate bypass added work on hits, while near-planar solids also make the angular and supporting-triangle certificates short lived.

## Contract details

- Before a current block anchors, the immediate previous block may supply its anchor. After an entirely collinear block, that carry expires at the next boundary. A later non-line frame can start drawing again within that block. The once-per-block rule governs new anchors, and this edge case can have both a disappearance and a return in one block.
- The angle rule merges connected soft-edge patches with one polygon boundary. A soft chain on a finely faceted solid can wrap around the hull and have no single boundary. Such a patch keeps its triangles because it has no polygon to fan.
- The bond reserve is a spatial value, initialized from the distance rule and enlarged when a finalized block anchor requires it. The temporal lookahead in the restart function depends on block width and debounce. The spatial hold distance still uses hysteresis.
- The 64-frame window is the default. The round 8 measurements use generated data. The lead supplied the real-file W = 64 counts in R55.6.

## Synthetic measurements

The run was generated by `scripts/gen_bench_dump.py` with its default seed, 8,192 atoms and 4,001 frames. The Node v26.14.0 probes read the generated dump through the trajectory reader. The config names O–H at 0.80–1.20 Å and a covered locked Al–O hull at 0.40–2.30 Å, with h = 0.05, m = 3 and W = 64. The latency probe alternates changing the Al–O maximum to 2.25 Å and restoring it. The interval is edit dispatch to the first exact worker publication covering the shown frame. Browser message transfer, layout installation and canvas draw are outside that interval.

| Shown frame | Final through frame | Bounded replay before indexed candidate reuse, ms |
|---:|---:|---:|
| 40 | 63 | 416, 293 |
| 2,000 | 2,008 | 1,193, 1,189 |
| 3,986 | 3,994 | 1,169, 1,178 |

The frame-40 regression disappeared with the anchor path. The bounded lead-in made the two late frames similar to each other. They still took longer than frame 40, which starts at frame 1 and reaches publication after 63 frames. The late edits start at frames 1,803 and 3,789 respectively and replay about 200 frames before publication.

### Final probe with indexed candidate reuse

| Shown frame | Final through frame | Edit to worker publication, ms |
|---:|---:|---:|
| 40 | 63 | 284 |
| 2,000 | 2,008 | 970 |
| 3,986 | 3,994 | 1,003 |

This pass used one alternating edit at each shown frame, in order 3,986, 2,000 and 40. The normal read retained 246,480,258 candidate bytes and 427,913,424 native position bytes. Its initial read overlapped the count-only run, which finished before the timed edits. Candidate reuse cut another 14–19% from the two late measurements relative to the first bounded trials. The roughly 400 ms desktop target remains unmet at the late frames. Their first exact publications are now independent of how far the shown frame is from frame 1, and the full replacement still runs after the first publication.

### W = 64 counter

| Metric | Full-history comparator | W = 64 |
|---|---:|---:|
| Ligand epochs | 2,048 | 2,048 |
| Hull occurrences | 2,048 | 82,066 |
| Hull evaluations | 2,048 | 130,048 |
| Certified hull rechecks | 0 | 0 |

There were zero changed bond or link machines, zero changed machine-frames and zero pairs in the band longer than W. No epoch spans were removed or added. The W = 64 drawing differed from the full-history comparator on 4,000 frames because anchors select different face sets during the long epochs. The 82,066 hull occurrences are 90.0% fewer than round 7's 824,237. About 62.5% of the 128,000 scheduled block rechecks produced a different oriented face set, consistent with the measured base angles.

The count-only real-file comparison in R55.6 is separate. At W = 64 the lead observed two different machines over 32 machine-frames, two pairs longer than W, and 10,024 epochs against 10,020, with two removed and six added.


## Verification

The required Vitest, TypeScript and Biome checks passed, as did the Python scene-golden and repository invariant checks. The final suite had 3,022 passing Vitest tests and two existing expected failures, 145 passing Python golden and invariant tests, and 218 passing config parity tests. The additional flat-cloud and TypeScript hull parity tests passed.
