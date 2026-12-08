# Step 6 memory report

The worker now streams the settled run and releases seekable frames once they become final. The 8,192 × 4,001 synthetic dump completed in Node and headless Chrome. Node met the peak-memory target and Chrome met the playback heap-swing target. The browser RSS and the local v5 timing comparisons still need work before this meets the release gate.

## Changes

- The history-aware interval producer handles the read from frame 1 through EOF or an accepted-prefix read error. The terminal message keeps the layout already on screen. A regression test compares a final frame's drawing records before and after EOF. R53 image gaps are filled before short image runs are removed.
- Seekable text and binary reads retain frame references and sparse whole-cell image events. Geometry edits replay bounded batches using those references. Paint edits use the retained segment facts. Gzip still keeps native frames in the worker. Large file reads share the coordinator's decoder heap, and smaller files use up to three parse lanes.
- The page receives 16-bit fractions and separate image events. It retains the whole run when the coordinate arrays fit within 256 MiB. Larger runs request a window of 129 frames, prefetch ahead, and reject replies for stale generations or centers. The page keeps the exact head as its static fallback and a few decoded frames for drawing. Dashed and dotted bonds carry their segment's starting length, so they can be drawn without loading that starting frame.
- The details card samples the selected copy and its relevant points at the committed frame index. The highlight likewise uses buffers sized to the selected object's geometry. Full scene sampling remains available on demand for export. Incremental layout growth now invalidates Three.js's cached instanced capacity, which was leaving newly appended atoms out of the GPU draw.
- Both requested end-of-read waits were removed. The hidden-center test fixture now stays outside the window for seven frames so it still exercises an undrawn ligand after R53 fills shorter gaps, including under the test's seven-frame retune.

## Measurements

The test file was generated with `scripts/gen_bench_dump.py` using its default seed. It contained 8,192 atoms and 4,001 frames of triclinic LAMMPS `xs ys zs` coordinates, about 1.1 GB. All 4,001 frames loaded. The packed coordinates use 196,657,152 bytes (187.5 MiB), so this workload uses the keep-all page path. The window unit tests exercise the over-budget path. The example in §11.10 describes this scale as windowed because that calculation used 12 bytes per atom.

| Run | Load | Peak memory | Playback |
| --- | ---: | ---: | --- |
| Before, real dump, lead's desktop measurement from the brief | — | 4.4 GB renderer RSS | 3.6–3.9 GB renderer RSS and about 600 MB page heap swing per pass |
| After, Node 26.14.0, synthetic dump | 40.66 s | 831 MB process RSS | 777 MB peak RSS and 14.3 MB heap swing |
| After, headless Chrome, synthetic dump | 40.76 s | 1,223 MiB renderer RSS during load | 1,166–1,227 MiB renderer RSS and 6.9 MiB page heap swing with an atom selected |

The Node harness used the file-backed reader, production run driver, transferred publications, page store, layout, and texture preparation in one process. The playback pass covered all 4,001 frames once. Chrome ran on macOS with the ANGLE Metal renderer. The Chrome RSS measurement sums renderer processes, including the one hosting the dedicated workers. The playback sample ran for about nine seconds at 1× after a seek, with one CDP garbage collection before play. The before and after rows use different fixtures and hosts.

During diagnosis, the unrestricted parse pool reached 2,721 MiB total Chrome RSS on the synthetic input. With three lanes and compact image events, renderer RSS peaked at 1,511 MiB. Running the same browser workload with the inline decoder reduced that peak to 1,062 MiB, and playback with an atom selected ranged from 942 to 970 MiB renderer RSS and 46.5 to 54.6 MiB page heap. This motivated the inline policy for large inputs. Resident memory varied between that diagnostic and the final default-policy run. The final run also measured 126 MiB of JavaScript heap and 405 MiB of backing storage across the page and coordinator two seconds after the read.

### Speed against v5

These are single local headless-Chrome runs using the same generated files and Si–O rules for both builds. v5 was built from `1e6c6f70`. The settled time is from drop to v5's bake or this branch's terminal publication.

| Fixture | v5 first frame | Step 6 first frame | v5 settled | Step 6 settled |
| --- | ---: | ---: | ---: | ---: |
| 198 × 500 stishovite | 0.31 s | 0.31 s | 0.46 s | 0.55 s |
| 4,998 × 40 stishovite | 0.77 s | 1.46 s | 1.30 s | 1.55 s |

The stishovite measurements were from the Step 6 build before the final GPU capacity correction. Both settled times exceeded the local v5 numbers. The existing Node engine bench reported 1.194 s for read plus producer and 283 MiB peak RSS on `walk:400:300 default interval`. That bench excludes browser installation and drawing, so it gives no end-to-end v5 comparison for the walk.

## Verification

- `cd web && npx vitest run` passed, with 2,952 passing tests and two existing expected failures.
- `cd web && npx tsc --noEmit -p .` and `npx biome check src test` passed.
- `uv run pytest -q tests/py-compile/test_golden.py tests/always` passed all 145 tests.
- `npm --prefix web run build` passed.
- The 34 browser tests in placement, trajectory, and follow-view passed, including all three GPU/CPU placement comparisons.

## Remaining

- The Chrome renderer RSS gate and the v5 speed gate are still open. The real dump and the lead's desktop are unmeasured here.
- The checked-in Chrome load benchmark still waits for `bakeShown()`, which this base replaced with `runSettled()`. The local measurement used the current hook and separately sampled live playback. No timed work in the benchmark was moved, cached, or skipped. The older motion bench also imports modules removed from the base, so its stage table could not serve as a direct comparison.
- The broad `scripts/check.sh` run encountered sandbox-denied browser operations and static Python/TypeScript parity tests that compare record order. The requested acceptance commands passed.
