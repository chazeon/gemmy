# 4c.P2c design, revision 2

## The principle (owner, 2026-12-05)

The compile turns a trajectory into a data stream of differences. It is data, not a script: like a PDF content
stream, which writes onto the page and runs nothing. It never compiles a whole frame after frame 1. Its output is construction and destruction only: create a record's
mesh when the record starts, delete it when the record ends. Moving atoms are offsets the page pushes from the
frames; they are not compiled. A polyhedron is not rebuilt while its ligands stay the same; its vertices follow its
atoms. The compile runs just in time, one difference at a time.

It works like a video codec, with keyframes:
- **Keyframes.** Every so often the compile keeps a full checkpoint: the machine states, hull and epoch states,
  placement, and the live record set. A seek or an edit restarts from the nearest keyframe, not from frame 1. Every
  other frame is only a difference.
- **Frames are offsets, not held data.** The read keeps each frame's byte offset in the file, so it can re-read any
  frame without rescanning the file. Whole frames need not stay in memory; a keyframe may hold the offset alone.

What this means for the design below:
- **Per-frame work is event detection only.** For each frame the compile asks which discrete facts changed: a pair
  crossing its cutoff (with the skin list), an atom crossing a window cut or the far line, a hull's face set flipping,
  an arrow's eligibility. Those events are the only input to the rest of the compile.
- **Everything downstream is driven by events.** An event dirties the records that depend on it (the cascades
  below). Only those records are evaluated again, and only their starts and ends are written. A frame with no events
  costs nothing beyond detection.
- **The full one-frame compile is not in the production path** except to make frame 1 and keyframes. Otherwise it is
  only the differential test's oracle.
- Where the text below says something is reevaluated "on each frame where the result can change", it means: when an
  event names it.


Use v5-style half-open intervals keyed by v6 producers. Frame 1 seeds the run. Thereafter, machine, image and geometry transitions feed one merger for the provisional stream and history-on settle. The full-frame compiler remains the independent oracle. Wire, scene and message types stay unchanged (R27, R33–R35).

## Producers and merge

- **Machines.** Intern canonical pairs and directed links once, bind numeric rule IDs once, and step typed state from batch observations. Sweep starts and ends into active, incident adjacency and indexed rule membership. Intersect with endpoint non-far intervals, including inside debounce gaps. This replaces per-frame graph construction, sorting and machine-map scans. Preserve inclusive cutoffs and canonical unwrapped shifts under mixed PBC and cell deformation. Read current Float64 geometry locally for distance-sensitive decisions.
- **Placement.** Reuse partitions until connectivity changes. Run centering before placement, and schedule affected units for coordinate, lattice, far, partition or translation changes and pending window transitions. A changed translation reaches even stationary atoms. In a 10 Å cell, the same reference moving the translation by +0.02 can push an image from 4.9 Å past an x ≤ 5 Å cut. Apply window hold/debounce and member Cartesian cuts in oracle order, then diff final `(atom,n,copy)` and selection/ref-shell membership.
- **Geometry.** Schedule from changed inputs through incidence indexes. Reevaluate on each frame where the exact discrete result can change, including motion with stable membership. Compare the completion winner per ligand image and rule using Float64 distances and oracle tie order, hull occurrence with ordered ligands and exact emitted triangle arrays, cluster membership and placement with ring degeneracy and window outcomes, and arrow group, eligibility and anchor sign. A completion with one eligible partner needs no distance ranking. Locked hulls use the epoch-start faces. History-off and adaptive hulls run face tests on changed relative geometry. Track fallback elements by label, including nonmember readers. Cache ordered unstyled contributions and exact style facts by signature. Positions and box motion remain sampler inputs.
- **Draw and coverage.** Intersect machine intervals with selected image intervals for initial bonds, using both selected ends for strict or non-pulling rules and either selected end for one-hop pulls. Union contributed sites from selected images, initial bonds, hulls and their completion bonds, clusters and arrow shells, preserving oracle order and shared ownership. Derive coverage intervals from drawn hulls and subtract covered spans from sphere and bond output, and feed center coverage to arrow eligibility. Covered sites can still contribute to the drawn set. With `include_hidden: false`, newly covered sites lose arrows even when group and anchor are stable. Closing bonds intersect machine intervals with both final drawn endpoint intervals and follow the same coverage rules. If A–B stops pulling clipped B in, the otherwise stable `complete: none` B–C closes when B loses its last contributor.
- **Publication.** Apply simultaneous transitions before emitting a frame boundary. Preserve stage and traversal precedence for shared records, first appearances and warnings. Resolve style on changed facts. Join equal adjacent payloads separately from fact segments. Journal changed ends by record and segment start through flush, including live extensions and extensions that close in the batch. If published `[0,1)` survives frame 1 and closes at frame 2, write `[0,2)`. Keep owner and topology overlap writes together, preserve appended slots, and derive dash counts from joined starts and reach from held and gap-filled lengths.

## Trace and edits

Append one packed observation trace per read, including frame 1 once, keyed by generation, candidate class, frame coverage and search reach. Seed reach from current tuning. The first settle, including after paint or read error, replays that trace with history on and current h/m. Compare settled and provisional inputs at the same frame using their transition boundaries, reusing cached contributions wherever signatures agree, including after reconvergence. Keep frames, trace and contribution intervals with bounded merge memory.

Paint uses facts with zero searches. Non-paint edits during reading restart the provisional stream over accepted frames. Tuning reuses the trace within reach and searches when reach is insufficient. Assembly reuses compatible machines. Candidate edits invalidate search onward. Adopt replacement cache and stream together. For R45, publish the complete prefix of the failing batch before terminal settlement.

## Path to R44 parity

P1 measured 24/25/15.5/4/24/246/58 ms per frame at 4,998 atoms for search/machines/epochs/images/facts/assembly/merge. The v5 skin search measured 2.4 ms there and 0.06 ms at 198 atoms. Eliminate the second search and full-frame assembly/merge, and sweep ligand sets by link endpoints. Batch numeric placement and hull tests for moving inputs and materialize only transitions. Profile geometry that still runs each frame, including ordered hull faces and reach.

| P1 browser file | v5 first / settled (s) | Work needed to fit |
|---|---:|---|
| Stishovite 198×500, 4,998×40 | 0.31/0.48, 1.00/1.53 | After first draw, about 0.34 and 13.6 ms/frame on the critical path. Reuse contributions on settle and measure the hull and placement kernels against the remaining time. |
| Default walks 100×400, 400×300, 400×1200 | 0.35/0.58, 0.75/2.65, 0.78/6.26 | Dense steady-state allowance is about 4.6 ms/frame at full size. P1 attributed 14% and 13% of a 462 ms provisional frame to candidates and machines. Use native batched kind-pair cutoffs with the skin, and feed compact observations directly to bound machines. Target ≤3 ms/frame for search, packing and both machine passes, leaving about 1.6 ms/frame for the remaining critical path. Measure dense pair visits as well as rebuilds. |
| Configured walk 400×1200 | 0.87/24.8 | Measure the hull-heavy worker path and page install separately against the same configuration. |
| SrTiO₃ 20,480×20, 53,240×20 | 3.26/4.17, 8.02/10.07 | About 48 and 108 ms per remaining frame. Profile first publication separately (largest was 16.5 s). Same-start writes extend ranges without rebuilding pieces, revisiting slots or scanning prior owner/topology overlaps. P1 measured 10.6 s of main-thread work on the 20k cell, including 2.15 s in layout growth. Measure deserialize, grow and upload, and append buffers only for new slots. |

These are critical-path budgets, including read and install. P1 projected 15–30 s for full gas and 15–20 s for the largest cell. Time first draw, read, worker stages, transfer, install and settled on the same desktop settings against `1e6c6f70`. Close measured gaps before release, with both timing tests restored to 400×1200 and `LARGE_CELLS=22` (R46).

## Green commits and files

P2a (constants and bounded merge) and P2b (skin search and typed machines) are in flight on disjoint files. P2b leaves driver integration here. After both land, each commit passes its differential checks and existing suite. Bare module names are in `web/src/build/engine/` unless grouped with a path. `motion/` and `trajectory/` are under `web/src/build/`, and `read/` and `view/` are under `web/src/`. Keep each file focused and around 400 lines or less.

1. **Oracle.** Add `web/test/engine/run-differential.test.ts` for prefix equivalence.
2. **Trace handoff.** Add `run-observations.ts` for trace storage. Update `run-cache.ts` for reuse and `run-candidates.ts` for batched input. Update `motion/pair-search.ts` to inject native batching and `motion/run-driver.ts` to share the per-read cache. Keep full assembly active.
3. **Producers and merge.** Add `run-adjacency.ts` for endpoint sweeps, `run-placement.ts` for image transitions, `run-hulls.ts` for hull contributions, `run-clusters.ts` for cluster contributions, `run-arrows.ts` for arrow decisions and `run-draw.ts` for bond joins and draw/coverage unions. Update `run-epochs.ts` for ligand transitions, `run-assemble.ts` for one merger under both callers, and `run-stream.ts` for publication via new `run-deltas.ts`.
4. **Settle.** Update `run.ts` to replay history through those producers and keep full assembly callable for the oracle.
5. **Page.** Once delta semantics are fixed, this can overlap settle on disjoint view files. Update `view/draw-data/slot-layout.ts` to install deltas, with new `slot-instance-writes.ts` handling instance range updates and `slot-solid-writes.ts` handling owner/topology overlaps.
6. **Read.** Independently fix R45 on the read path. `read/scan/driver.ts` retains complete refs from a failing scan, `trajectory/frame-source.ts` yields them before surfacing the error, and `trajectory/read-job.ts` drains that prefix before settlement. `web/test/motion/run-read.test.ts` checks the terminal handoff.
7. **Timing.** Profile the integrated path and close gaps. Restore the streaming size in `web/e2e/trajectory.spec.ts` and the cell size in `web/e2e/support/srtio3.ts`.

## Differential gate

For every history-off prefix across batch splits, compare both `applyDelta` and `RunStore` against the full compile. Compare each history-on prefix with an independent full compile at identical h/m. Check ordered keys, exact payload and fact segments, material and warning order, headers, samples and stable slots. Exercise the cases above plus shared contributors, tied completion, far-reference carry/recovery, nonmember fallback then paint, mixed PBC and deformation, fragment splits, locked/adaptive hulls, ring degeneracy and debounce gaps. Verify joined-start dash counts, filled-gap reach, zero-search paint, non-paint restart, tuning within/beyond reach and a same-batch truncation whose complete prefix remains seekable. Time full-size browser fixtures separately.
