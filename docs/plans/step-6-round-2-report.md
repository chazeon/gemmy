# Step 6 round 2

The worker can supersede file replays, and an ordinary paint edit reaches the page without reading frames again. The large synthetic dump reads faster. R47 producer checkpoints, the geometry edit latency gate, and the browser memory and v5 speed gates remain open.

## Changes

1. **Edit sequencing.** The page classifies edits against its latest sent config. A new geometry edit aborts the pending file replay at a batch boundary. Paint sent behind geometry updates the pending config. The worker applies that paint to the geometry it just compiled and publishes the latest revision as a single replacement. The old generation can serve drawing-window requests while the edit is running. Gzip replay now advances in bounded batches, but those batches still run synchronously.
2. **Rule visibility.** The table classifies hiding bonds, polyhedra, and clusters, including rings, as paint. Showing a rule is a candidate edit. When the retained facts cover the change, the paint path removes the rule's records and unused materials, including from later deltas. For changes that affect geometry, the driver takes the candidate fallback. A hide can change the shared search and image reach, molecule placement or centering, completed endpoints, or a polyhedron's coverage and shell. The 4,001-frame fixture exercised this distinction. Masking the old bond records alone left a periodic atom copy starting at frame 405, while a fresh compile started the same copy at frame 501. The exact fallback also handles solids, since the segment store lacks the suppressed geometry needed to undo their coverage and pulls.
3. **Restart and installation.** The page holds the old publication while a replacement's final prefix is behind the displayed frame, and accumulates the new generation separately. It installs the new layout when the displayed frame is covered. Paint uses the retained records. The candidate, tuning, and assembly paths still replay from frame 1 and publish their replacement after the replay. The file replay decodes from the byte-offset or binary step index in batches of up to 64 frames. The index carries the reader's image events. There is no producer checkpoint spacing, budget, or measured checkpoint size at 8,192 atoms. For scale, one 8,192-atom frame holds 96 KiB of Float32 fractions and 96 KiB of Int32 image flags. Neither figure includes live machine ids, debounce tails, partitions, image runs, epochs, or assembly state.
4. **Review fixes.** The coordinator uses a MessageChannel and allows two native batches in flight. Text parsing uses up to four lanes, binary up to eight. The batch cutter keeps its early ramp and caps normal batches at the existing 4 MiB target. A single frame larger than the target still needs its own batch. The fastatoms adapter reuses the mutable input buffer per decoder. Parse workers terminate when the read ends, and a replay opens a disposable lane. The two frame keepers separate resident gzip frames from file-backed replay. R53 sorts the pending candidates once per decision and indexes open gaps by image key.
5. **Windows, selection, and checks.** Window requests and replies have distinct protocol kinds. The drawing window takes a port, and its request policy and decode cache are separate. Nearest-frame lookup has no request side effects. Prefetch follows playback in both directions, with replies centered to retain 64 frames on either side where available. The card follows document order when a selected copy disappears, samples the committed file frame at alpha zero, and includes rule names and the style revision in its cache key. The oracle checks material ids from the expected clipped records and checks each bond segment's first length. Tests exercise byte-offset replay, the window worker protocol, Three's cached instanced capacity, and dashed and dotted lengths against `lengthAtFrame`. The previous `intervalSteps` implementation was restored. The stepping cache remains sparse so a seek computes the interval it uses.
6. **Scope.** The drawing budget and other memory budget constants keep their existing values. The only edits under `web/src/read` are to the two fastatoms input-buffer modules, where the decoder owns and mutates the scratch buffer. There are no source changes under `web/src/view/draw-data`.

An exact restart needs enough carried state to reconstruct both the published prefix and live boundaries. A changed cutoff can invalidate the candidate and machine history before a checkpoint. Changing hysteresis or debounce can make an already-held edge settle differently. An assembly edit can change placement or epoch-derived record identities. A later restart needs a compatibility check for the affected stages and enough lead-in for their watermarks. The restart tests at either side of a producer checkpoint remain pending.

## Edit latency

These are local Node measurements from `edit-replay.test.ts`. The harness reads a LAMMPS blob through the actual byte-offset replay, worker glue, and page run. The edit fixture has nine atoms. The after-read samples hold frame 6, and the during-read samples edit early while the read is active. Values are milliseconds to the observed publication, with native frames replayed in parentheses. The after-read geometry numbers measure full replay latency.

| Edit | 200 frames, after | 200 frames, during | 4,001 frames, after | 4,001 frames, during |
| --- | ---: | ---: | ---: | ---: |
| Change bond color | 0.5 (0) | 0.2 (0) | 2.1 (0) | 0.5 (0) |
| Hide completing bond rule | 1.2 (0) | 1.0 (10) | 102.7 (4,001) | 0.8 (7) |
| Narrow polyhedron distance window | 9.9 (200) | 1.0 (16) | 96.8 (4,001) | 0.8 (7) |
| Increase debounce | 8.1 (200) | 0.8 (7) | 94.5 (4,001) | 1.0 (16) |

Both fixture sizes pass the old-or-new publication and final oracle comparisons. Set `EDIT_REPLAY_FRAMES=4001` with `npx vitest run --testTimeout=30000 --silent=false test/motion/edit-replay.test.ts` in `web` to run the extended fixture. The remaining expected failure is the cherry-picked geometry test that requires coverage before all frames are replayed. The measurements above do not establish latency on the owner's 8,192-atom dump.

## Large read and peak RSS

One headless Chrome run for each configuration on the same 1,112 MiB dump generated by `scripts/gen_bench_dump.py`, with 8,192 atoms and 4,001 frames. The browser sampler measures from file drop. RSS is the sum across Chrome processes. The earlier Step 6 report's renderer-only RSS uses a different process boundary.

| Configuration | Frame 1 in store | Read end and settled | Peak Chrome RSS | Chrome RSS 2 s after settle |
| --- | ---: | ---: | ---: | ---: |
| Pre-round `ff00fe77`, inline large-file parse | 0.76 s | 27.72 s | 1,811 MiB | 1,774 MiB |
| Round 2, unrestricted text pool | 0.78 s | 14.67 s | 2,737 MiB | 1,794 MiB |
| Round 2, four text lanes | 0.77 s | 14.11 s | 2,218 MiB | 2,014 MiB |

Four lanes had the lowest peak among the measured parallel configurations. The inline baseline still had the lowest peak overall. The four-lane run measured 103 MiB of used JS heap and 342 MiB of ArrayBuffer backing across the page and surviving coordinator after settle. Those counters omit some process memory, including memory shared or held by Chrome. The renderer-only target remains unverified in this round.

## Stishovite

Single local headless Chrome runs using repeated copies of the public stishovite cell, Si–O rules, and seeded 0.01 Å positional noise. The small cell repeats 3 × 11 × 1 and the large cell 7 × 7 × 17. First frame is the first frame in the page store. Settled is v5's installed bake at `1e6c6f70` or the worker's terminal run publication on Step 6.

| Fixture | v5 first | Pre-round first | Round 2 first | v5 settled | Pre-round settled | Round 2 settled |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 198 × 500 | 0.21 s | 0.23 s | 0.21 s | 0.30 s | 0.47 s | 0.44 s |
| 4,998 × 40 | 0.50 s | 0.73 s | 0.75 s | 0.70 s | 0.84 s | 0.84 s |

The Node engine bench timed the history-on opening at 121.4 ms before and 122.2 ms after on 4,998 atoms. In the latter profile, assembly step took 39.7 ms, search 19.0 ms, epochs 16.4 ms, and the remaining measured stages and drain took 38.2 ms in total. The 198-atom opening was 17.9 ms before and 17.6 ms after. The browser read changes did not remove the large first-frame regression. The initial publication still uses history-on geometry.

On the boundary-heavy `walk:400:300` engine bench, read plus producer took 0.978 s before and 0.975 s after, with 0.043 ms per later frame in the image stage in both measurements. On 4,998-atom stishovite the image stage was 0.513 ms per later frame before and 0.526 ms after. The profile gives no measurable R53 speedup on these runs. The MessageChannel and two-batch handoff shipped together with the pool and parser changes, so the Chrome numbers do not isolate their individual effects.

## Verification and remaining work

- Vitest, TypeScript, Biome, golden pytest, and boundary tests passed. Both edit fixture sizes were run with their oracle comparisons enabled. Five targeted Chrome tests passed for paused edits, selection and highlight through a hidden center, and retuning without a read.
- Producer keyframes and neighborhood-first geometry replay remain unfinished. After-read geometry latency still increases with run length. Gzip keeps native frames for the whole run, about 750 MiB for coordinates and flags alone at 8,192 × 4,001. I did not run the full-size gzip case.
- Rule hides that alter geometry still require the exact fallback described above. Large binary read throughput and picking the last newly appended atom after capacity growth remain unverified. The optional frame lookup type used by the sampler remains in place. The Three test verifies invalidation for both instanced buffer binders.
- The v5 settled-time gate remains open on both stishovite fixtures. The 4,998-atom first-frame result is also about 1.5× v5. The lead's per-piece memory measurement remains separate.
