# Step 6 round 6

## Coverage and draw latency

Atom and bond drawing records follow their ordinary lifetimes. Their coverage no longer contributes segment boundaries or payload fields. The visibility mask reads the hulls on the sampled frame and applies the requested polyhedron eyes and coverage checkboxes. When playback crosses a hull boundary, the existing solid watch brings the affected center and center–ligand instance flags up to date. Overlapping hulls contribute independently. The compile still omits covered records, and the committed document uses the same visibility decision as the draw.

The Python and TypeScript polyhedron style cascades and the style-folder checkbox are in a separate commit. The local round 5 commits were replayed to isolate that change. The original line of work is reachable from `refs/rewrites/codex-6-before-cascade-split`. The draw-data changes are in `slot-coverage.ts`, `slot-mask.ts`, and `slot-visibility.ts`. They change the visibility mask and its invalidation.

The fixture is the synthetic 8,192-atom, 4,001-frame LAMMPS dump from `scripts/gen_bench_dump.py`. This run uses the benchmark's O–H bond rule at 0.80–1.20 Å and a topology-locked Al–O hull rule at 0.40–2.30 Å with coverage initially enabled. The stock load harness uses a 1.60 Å lower hull bound, which produced zero hulls on this synthetic file. The wider window exercises coverage. The latency probe seeks to frame 40, invokes the tab's edit handler, and counts animation callbacks to the first canvas draw with the changed Al sphere count. Hide and show are tested in the same resident layout.

| When | Control | Expose centers, animation frames | Cover centers, animation frames |
|---|---|---:|---:|
| Read open, 67 frames published | Polyhedron eye | 1 (32.8 ms) | 1 (17.9 ms) |
| Read open, 67 frames published | Hide covered bonds | 1 (15.2 ms) | 1 (14.7 ms) |
| Read settled, 4,001 frames published | Polyhedron eye | 1 (20.2 ms) | 1 (19.8 ms) |
| Read settled, 4,001 frames published | Hide covered bonds | 1 (20.1 ms) | 1 (16.7 ms) |

The canvas showed 553 Al spheres with coverage and 2,601 with coverage disabled. Each toggle used the installed layout.

Round 5's next-draw checks, both edit orders, open-read and settled replay, mid-run coverage changes, and comparisons to `compileRun` after exact publication are still in place. The representation check now asserts a single ordinary interval for a continuously present center and bond across coverage changes. The run comparison helper projects visible intervals from hull membership, including the first length at each exposed bond interval, so it can still compare full intervals against the exact oracle. The existing scene oracle and golden files are unchanged.

A next-draw reversal needs the hull or ordinary record to be resident at the sampled frame. Dashed and dotted drawing slots use the ordinary bond interval for piece reservation, while the exact compile retains its own visible intervals. The static head before trajectory publication can still omit records. Geometry edits still settle their placement and completion effects in the worker.

## Read and memory measurements

Round 4 is `b0f51753`. The results below use fresh headless Chrome processes on the Mac, three alternating runs per build on the same synthetic file and config. The load runs complete the normal read and run publication, play five seconds and pause, then request garbage collection on the page and worker before sampling settled RSS. Values are median (min–max) across the runs. The lead's real-file desktop measurements use a different input and machine. Its 1,140 MiB settled round 4 renderer, 108 MiB page JS heap, and roughly 199 MiB in `frames.packed` anchor that run. The synthetic ownership numbers below apply to the measured Mac runs.

| Metric | Round 4 | Round 6 |
|---|---:|---:|
| Atom records | 8,982 | 10,557 |
| Bond records | 2,448 | 2,448 |
| Atom segments | 1,551,879 | 569,950 |
| Bond segments | 2,448 | 2,448 |
| Total layout slots | 16,479 | 18,054 |
| Read to terminal run publication (s) | 168.21 (167.26–171.12) | 167.64 (162.17–168.89) |
| Renderer RSS at read end (MiB) | 3,090 (2,239–3,095) | 3,095 (3,000–3,176) |
| Renderer RSS after GC (MiB) | 2,802 (2,057–2,807) | 2,766 (2,757–2,812) |
| Page used JS at read end (MiB) | 161.4 (161.4–193.7) | 208.0 (118.8–228.8) |
| Total Chrome RSS after GC (MiB) | 3,456 (2,709–3,460) | 3,419 (3,407–3,472) |

The measured O–H bonds are distinct from the covered Al–O pairs. The drawing test exercises covered bonds directly. Round 6 retained 31.1 MiB less page ArrayBuffer backing and 16.0 MiB less worker ArrayBuffer backing. The renderer RSS ranges overlap.

The owner probe sums unique backing buffers by `byteLength`. Chrome's per-target heap usage supplies used JS and ArrayBuffer backing. The page heap snapshot assigns reachable JS object sizes to `bonds.list`, the remaining run store, and then `layout.watch`, counting shared objects once. The remaining page JS heap is the difference from used JS. The renderer RSS remainder is computed per run after subtracting measured JS, backing and wasm capacity. It includes Chrome and V8 native allocations, heap slack, allocator retention, and differences between virtual capacity and resident pages. The GPU process is outside that renderer figure. The memory tables use MiB. Range columns collapse to a single value when all three runs agree at the displayed precision. Medians of individual owners can differ from the median of their sum.

| Renderer owner (MiB) | Round 4 | Round 6 |
|---|---:|---:|
| Packed frames, coordinates and packet metadata | 188.13 | 188.13 |
| Packed frames, image events | 50.46 | 50.46 |
| Page JS, run store excluding bond list | 13.07 (13.06–13.09) | 13.83 (13.79–13.85) |
| Page JS, `layout.watch` and its owners | 6.47 | 7.13 |
| Page JS, `bonds.list` | 1.85 (1.82–1.85) | 1.85 |
| Page JS, remaining | 73.43 (73.41–73.44) | 74.68 (74.65–74.68) |
| Page JS total | 94.80 (94.80–94.82) | 97.48 (97.41–97.50) |
| Slot backing, point references and instance buffers | 1.53 | 1.63 |
| Solid backing, live buffers and per-slot tables | 4.40 | 4.40 |
| Visibility boundary and owner history backing | 74.46 | 55.74 |
| Other page backing, including run-store histories | 84.37 | 71.95 |
| Page wasm linear memory | 34.44 | 34.44 |
| Worker wasm linear memory | 44.00 | 44.00 |
| Worker JS | 176.30 (176.29–176.30) | 180.10 |
| Worker typed buffers reached from `run.driver` | 787.25 | 771.25 |
| Other worker ArrayBuffer backing | 2.32 | 2.33 |
| Renderer RSS remainder | 1,259 (515–1,264) | 1,264 (1,255–1,310) |
| Renderer RSS after GC | 2,802 (2,057–2,807) | 2,766 (2,757–2,812) |

For the size formulas, `N` is the atom count, `F` is the frame count, `Pₖ` is the number of archived candidate distances on frame `k`, and `C` is the dictionary capacity. Packed drawing packets use `2 × 3NF + 153F` bytes of positions and metadata. Their sparse image history uses `4 × (N + 1)` bytes of atom offsets per packet and 16 bytes per image event.

The lead’s roughly 406 MiB worker reading is close in size to the exact-position archive by itself on this synthetic run. The local driver also retained the candidate trace, interval core and replay index.

| Worker buffer and size formula (MiB) | Round 4 | Round 6 |
|---|---:|---:|
| Exact normalized fractions, Float32, `4 × 3NF` | 375.09 | 375.09 |
| Image-flag checkpoints, Int32, `4 × 3N × ceil(F/32)` | 11.81 | 11.81 |
| Image-flag changes, Int32 coordinate index and new flag, `8 × number of changes` | 20.82 | 20.82 |
| Position archive cell rows and origins, Float64, `8 × (9 + 3)F` | 0.37 | 0.37 |
| Candidate distances, Float32, `4 × ΣPₖ` | 156.33 | 156.33 |
| Candidate row columns, `2 × Σ(unique column lengths)` for Uint16 rows | 77.85 | 77.85 |
| Pair dictionary, two endpoints and three shift columns plus the hash table, `4 × (5C + hash capacity)` | 0.88 | 0.88 |
| Far lists, Int32, `4 × Σ(far atom count)` | 0.00 | 0.00 |
| Replay index backing, chiefly image histories, `16 × Σ(per-atom event capacity)`, plus `16N` bytes for counters and latest flags and small context arrays | 46.75 | 46.75 |
| Interval core, chiefly segment logs and record state, `16 × span capacity + 20 × record capacity` per collection, plus Float64 first lengths and ligand, face and geometry tables | 97.26 | 81.26 |
| Stream origins, Float64, `8 × 3F` | 0.09 | 0.09 |

## Proposed cuts

1. **Share normalized frame backing between the page and worker.** Where shared memory is available and the existing edit and drawing budgets retain the full run, keep immutable chunks of the exact coordinates and image changes once. Keep the same drawing quantization at upload using the same per-frame bounds and scale, with the decoded-frame cache for the current and adjacent frames. The worker still reads exact coordinates locally for replays. The coordinate and packet columns account for about **188 MiB**, with about **50 MiB** more available if the shared image history serves both seeking and drawing. Keep the existing frame-window and file-backed paths for larger runs and deployments without shared memory. Compare seek and preview latency before enabling the shared route.
2. **Compact the candidate trace losslessly.** Keep the candidate order per Verlet skin epoch. Represent each frame's selected rows by a bitmap in that order and retain Float32 distances bit for bit. Where the bitmap or epoch dictionary would exceed the existing row encoding, keep the existing row column for that block. The row column budget is **78 MiB** in this measurement. A bitmap over 32,768 rows takes about **16 MiB** for all 4,001 frames before epoch dictionaries, so about **60 MiB** is the target for the row encoding on runs with stable skin lists. Preserve the same far masks and exact archived distances. A bounded decoder that fills the existing candidate buffers in order avoids a new neighbor search and keeps the shown-frame preview path intact. Verify time to the first exact prefix and full replacement before adopting it.

The savings are estimates from the measured buffer capacities.

## Verification

Vitest, TypeScript, Biome, the Python golden suite and the Python invariants passed before each commit.
