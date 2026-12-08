# Step 6 round 3

The worker replaced the 8,192 × 4,001 run in about 4.0 seconds in Node with zero new neighbor searches. Chrome drew the full after-read replacement in 3.3–3.4 seconds. A late displayed frame still waits for the full replacement. The packed page history met the 300 MiB JavaScript heap target in the sampled Chrome runs. The renderer RSS, total Chrome RSS, and stishovite timing targets remain open.

## 1. Geometry edits

The worker retains candidate rows keyed by the two atom indices and periodic shift. It stores Float32 distances and references to the rows in blocks of 256 frames. It shares the row column between consecutive frames when the candidate set is unchanged. The search reach uses the larger of the initial hysteresis and the 0.2 tuning band. An edit checks its actual hold bounds against the retained reach. When the cutoff used for the far mask changes, the worker can reuse a certified empty mask across the read, or reevaluate the far mask where the old trace provides enough candidates.

Exact normalized fractions and the changes to image flags live in a separate, bounded archive. Geometry edits within both budgets use the original distances and positions in order. During a read, the live Verlet detector continues from its existing skin when the edit hands control back to it. A changed periodic convention, uncovered reach, or incompatible far mask can require a file replay and a search. If only the position budget is exceeded, the replay decodes positions from the file and can still use the distance trace. The path table is in [edit-class.ts](../../web/src/build/session/edit-class.ts).

| Retained worker data at 4,001 frames | Bytes | MiB | Budget |
| --- | ---: | ---: | ---: |
| Pair dictionary, distances, row columns, and far lists | 246,480,258 | 235.1 | 256 MiB |
| Exact fractions, image flags, and cell arrays | 427,913,424 | 408.1 | 448 MiB |
| Combined | 674,393,682 | 643.2 | 704 MiB |

Frame counts and contents come from `scripts/gen_bench_dump.py` with its default seed and `--frames 200` or `--frames 4001`. The config matches the load-memory bench. The edits change the Al–O polyhedron maximum from 2.30 Å to 2.25 Å and increment debounce by one frame. Node uses the normal LAMMPS read job, inline decoder, worker driver, and fastatoms detector. It times from dispatch to the replacement reaching the worker's post callback, before browser message cloning, layout installation, and drawing. During-read edits are dispatched after the read publishes at least 50 frames. Their whole-run times include the unfinished read.

| Frames | Edit | When | Shown frame | To covered | To whole run |
| ---: | --- | --- | ---: | ---: | ---: |
| 200 | Narrower window | After read | 185 | 282 ms | 282 ms |
| 200 | Longer debounce | After read | 185 | 266 ms | 266 ms |
| 200 | Narrower window | During read | 40 | 144 ms | 1.07 s |
| 200 | Longer debounce | During read | 40 | 128 ms | 1.07 s |
| 4,001 | Narrower window | After read | 3,986 | 4.04 s | 4.04 s |
| 4,001 | Longer debounce | After read | 3,986 | 4.02 s | 4.02 s |
| 4,001 | Narrower window | During read | 40 | 142 ms | 25.99 s |
| 4,001 | Longer debounce | During read | 40 | 141 ms | 26.28 s |

A second harness uses headless Chrome, the real tab edit action, and the first committed canvas sample under the new config at the held frame. Each entry is one run. During-read edits include the remaining parallel read in the whole-run time.

| Frames | Edit | When | Shown frame | To covered on canvas | To whole run |
| ---: | --- | --- | ---: | ---: | ---: |
| 200 | Narrower window | After read | 185 | 397 ms | 397 ms |
| 200 | Longer debounce | After read | 185 | 309 ms | 309 ms |
| 200 | Narrower window | During read | 40 | 387 ms | 526 ms |
| 200 | Longer debounce | During read | 40 | 285 ms | 516 ms |
| 4,001 | Narrower window | After read | 3,986 | 3.41 s | 3.41 s |
| 4,001 | Longer debounce | After read | 3,986 | 3.30 s | 3.30 s |
| 4,001 | Narrower window | During read | 40 | 531 ms | 10.80 s |
| 4,001 | Longer debounce | During read | 40 | 310 ms | 10.55 s |

The after-read latency test is a regular `it` and asserts zero frames decoded from the input. The final replacement also matches the edited `compileRun` oracle at both lengths of the **nine-atom** edit fixture. Its publication-by-publication check accepts the corresponding prefix of either config. On the 8,192 × 200 dump, the first oracle difference was `bondReach[0]` in the initial stream and both final edited replacements. The stream kept the 1.26 Å hysteresis hold distance. The oracle expected 1.31596 Å because it includes the longest O–H distance in debounce-filled gaps (R37.8). I did not establish equality beyond that first difference or run the full-document oracle at 8,192 × 4,001. The large Node runs each had one full neighbor search, including the runs edited during the read. None of the measured edits ran an additional worker neighbor search. The page still validates shape edits through its separate frame-1 compile, which can search that one frame.

The replacement producer still reruns the machines and later stages from frame 1 and commits the completed replacement. R47 producer keyframes and neighborhood-first publication are open. The full after-read run met the 5-second gate in both harnesses. The 500 ms gate at a late displayed frame remains open.

## 2. Page memory

The worker transfers batch segment boundaries, variant indices, and initial bond lengths in typed columns. The page's RunStore and slot cursors keep compact histories. Sample and selection lookups read the covering segment directly. The layout's boundary lists store integer owner IDs. Each solid retains its logical identity and takes a triangle and edge buffer region only while drawn. On a transition or seek, departing solids return their regions before arriving solids reserve space. The picker reads the current owner of each region.

Changes under `web/src/view/draw-data` were confined to `segment-cursor.ts`, `slot-layout.ts`, `slot-refs.ts`, `slot-update.ts`, `slot-visibility.ts`, `slot-watch.ts`, and the new `solid-slots.ts`. A regression test checks that two consecutive solids share a region across forward playback and a backward seek.

The following measurements use the final round 3 build, one Chrome process tree at a time, on macOS with the hardware renderer. Each value is the median of three runs. Heap and backing counters are CDP values in MiB. RSS uses `ps`, sums the launched Chrome process tree, and uses the largest renderer in that tree as the page renderer. Shared resident mappings can appear in multiple processes. The samples are the first available poll after frame 1 entered the store, the first poll after the terminal run, five seconds of playback, and a poll after forcing GC on attached targets.

| Point, three text lanes | Page heap used / total | Page backing | Worker backing | Renderer RSS | Chrome RSS |
| --- | ---: | ---: | ---: | ---: | ---: |
| Frame 1 | 73 / 154 | 20 | 49 | 539 | 1,179 |
| End of read | 80 / 140 | 248 | 779 | 1,709 | 2,225 |
| Playback | 102 / 140 | 250 | 779 | 1,722 | 2,240 |
| After GC | 78 / 80 | 249 | 694 | 1,445 | 1,963 |

| Text lanes | Read settled | Peak page heap used / total | Peak renderer RSS | Peak Chrome RSS |
| ---: | ---: | ---: | ---: | ---: |
| 3 | 12.00 s | 113 / 162 MiB | 1,889 MiB | 2,407 MiB |
| 4 | 12.46 s | 96 / 165 MiB | 2,251 MiB | 2,892 MiB |

The RSS limits were missed with both lane counts. Three lanes had lower median RSS at similar read time and are the current cap. The workers' backing includes the 643.2 MiB retained for edits. Page plus worker backing alone was about 944 MiB after GC, before counting renderer heaps, Wasm, GPU allocations, and the other Chrome processes. Meeting the combined RSS target needs a different retention strategy. A disk-backed, lossless position cache could remove the largest duplicate from resident memory while keeping edits independent of parsing the input. A smaller distance trace could store exact distances only where supported cutoff changes can affect a decision, with coverage checked before reuse. Float16 alone would require an exact representation for comparisons near a cutoff.

## 3. First frame and settled time

The page already installs a history-free structure document before the motion worker's opening. The worker and Wasm now start while the page installs that document. The interval engine also removes work from the opening and later frames, including repeated image-range tests when a position stays inside the same certified range. The tested change is to the timing of startup and the existing producer. I did not establish that the static document equals the first history-on sample across the oracle cases.

The browser figures are medians of three new Chrome launches per fixture and build. The baseline is the release-1 build at `1e6c6f70`. The canvas timestamp is the first observed draw counter advance after the static scene is installed. The store timestamp is the first loaded frame. Settled is the installed bake on v5 and the terminal run on the interval build.

| Fixture | v5 canvas / store / settled | Round 3 canvas / store / settled |
| --- | ---: | ---: |
| 198 × 500 | 0.14 / 0.20 / 0.30 s | 0.15 / 0.22 / 0.44 s |
| 4,998 × 40 | 0.38 / 0.47 / 0.66 s | 0.47 / 0.79 / 0.84 s |

## Verification and remaining gates

Vitest, TypeScript, Biome, Python golden tests, and repository boundary checks passed. The 4,001-frame edit suite passed all 14 tests. Six Chrome tests passed for static and trajectory CPU/GPU placement, the opening load state, and edits while paused. The 8,192-atom trajectories are synthetic. The large-fixture oracle, the streamed bond-reach mismatch, producer keyframes, neighborhood-first publication, late-frame latency, RSS limits, and v5 parity remain open.
