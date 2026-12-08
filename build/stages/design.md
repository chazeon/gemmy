# Stage inputs and incremental edits

Approved design for Step 6 on `stage-inputs` (base `d058fe33`). The release-2 contract at `fb30b259` defines the
engine and exact restart in §5 and R61.2b. This proposal replaces §5.1 and R61.6's edit classification and extends
R61.3c and R61.7 to allow reuse of settled stage outputs. The interval engine still defines both a fragment and a full run.

## Inputs and restart reach

Put the stage rows in
[`restart-reach.ts`](../../web/src/build/engine/restart-reach.ts). Each row supplies its typed input projection,
its data edges, its reach and any scheduling edges. The projection returns the effective values from config resolution
and the read context. Hand those same values to the producer so a new config read must enter through its inputs.
Use the existing rule matchers, cascade and window helpers to compute the projections. Keep geometry and style rule
order where it affects tie breaking, record keys or rule indexes. Resolve defaults, aliases, Auto, and periodicity before
comparison. For visibility and coverage, project the corresponding cascade fields and matching selectors independently
of color and material. For a field at its fallback, use the same fallback rules as the producer. Exclude Detect settings.

At resolution, compute local digests and then effective digests in table order. A stage's effective digest is the identity
of its canonical local inputs and the ordered effective digests of the outputs it consumes. Use deterministic object key
order, preserve array order, and compare the exact canonical keys or intern them by equality so a hash collision cannot
select stale data. Keep read and sidecar identity tied to the data, with stable revisions for the normalized source and
resolved labels and vectors. Frame arrays do not go through the config digest. Normalization inputs belong to the read
graph and a change that alters the read starts a new source generation. Rules' session IDs map published rule indexes
back to the editor. Include them in publication bookkeeping and keep them out of engine geometry keys.

Use the same data edges for invalidation and restart reach. Keep a shared watermark as a scheduling edge until its
producers can advance independently. For example, the partition uses bond decisions and the far mask, but currently
also waits for the link bank's watermark. A polyhedron link edit can move that watermark without changing the settled
partition. Represent the wait as ahead-only and leave it out of the partition digest. Publication waits for every stage
it consumes. Preserve the current finite-window holds, phased hull blocks, physical end-of-file debounce exemptions
and the exact restart tests. The tables below use `w = window − 1` and `d = max(0, debounce − 1)` for the current
local reach formulas. A stage's total lead and ahead are the longest active dependency paths plus its own reach.

| Stage | Local inputs and read context | Reads | Local lead / ahead | Reusable output and owner |
|---|---|---|---|---|
| Search | Effective periodic axes, atom names after label overrides, visible geometry rules' selectors and exclusions, max distances, derived per-kind reach at `max(h, 0.2)`, and the far cutoff from `bondCutoff`. Frame positions and lattice from the read. | Read | 0 / 0 | Numeric pair IDs or file atom-index pairs, unwrapped shifts, exact Float32 distances and far masks by frame. Parse worker produces and streams the settled columns. |
| Bond machines | Ordered bond geometry selectors, exclusions, visibility, min/max and effective hysteresis, debounce and window. File origin and accepted end for boundary exemptions. | Search | `w + 2d` / `2d` | Settled bond holds with canonical pair, shift and rule, as interval starts and ends. Compile worker. |
| Polyhedron link machines | Same machine options and boundaries. Ordered polyhedron center/ligand selectors, exclusions, visibility and min/max. | Search | `w + 2d` / `2d` | Settled directed center-to-ligand holds per rule and shift. Compile worker. |
| Cluster/ring machines | Same machine options and boundaries. Ordered geometry rules' atoms, match, exclusions, visibility and min/max. Ring shape and size are assembly inputs. | Search | `w + 2d` / `2d` | Settled held edges per rule and shift, including rings with no bond rule. Compile worker. |
| Frame 1 groups | Ordered bond membership selectors, exclusions and raw distance windows. Residues, frame 1 positions and lattice. | Search restricted to frame 1 | 0 / 0 | Group membership, offsets, winding, and the reference group for centering. One worker-owned entry per input identity, shared across fragment jobs. |
| Partition | Whether groups split under history and resolved Keep centered/whole molecules, plus window, debounce and left file boundary when splitting. | Groups, bond machines and search's far masks when splitting | `w + d` / `d` when active | Initial group-to-fragment IDs and sparse changes to that mapping. Compile worker. |
| Centering | Resolved Keep centered, centering target from the cell window, window hold, frame positions and lattice, and periodic snap epsilon for frame 1. | Groups, partition and search's far masks when centered | `w` / 0 when active | Translation rows and frame 1's snapped translation. Worker computes them, page already holds published translation rows in its ranges. |
| Image runs | Resolved whole molecules, fractional window bounds and axis modes, epsilon, image band from effective hysteresis and largest visible geometry max distance, window, debounce and file boundaries. | Groups, partition when used, centering, search's far masks, read frames | `w + 2d` / `2d` | Settled window membership spans for each unit and integer image shift. Compile worker. |
| Placement | Cartesian limits, fractional window and epsilon for frame 1 ref wrapping, effective periodic axes and frame coordinates. | Image runs, groups, centering, read frames | 0 / 0 | Placed image changes after limits, copy status, and frame 1 ref wrap offsets. Compile worker. |
| Epochs and hulls | Ordered polyhedron coordination bounds, topology mode, history mode and window for locks. Absolute frame phase and ligand positions. | Polyhedron links, search's far masks, read frames | `w` / `w` for locks, 0 / 0 for adaptive | Pre-style occurrences with stable center/ligand identities, intervals and face tables. Compile worker. Visible style and coverage changes reuse these faces. |
| Assembly | Geometry rules' completion, image centers, cluster/ring kind, size and flatness, rule metadata in wire order, atom representation and visibility, and bond/hull style selectors and visibility plus hull coverage. Selection, highlight membership, display labels, displacements (enabled, refs, inclusion, scale, mode, inward) and resolved vectors. Include the cell box and epsilon where cluster placement reads them. Include the exact/drawing mode and whether bringer provenance is emitted. | Search's far masks, bond and cluster/ring machines, placement, epochs, centering and read frames | 0 / 0 | Unpainted keyed record intervals, faces, contributions, suppression and style facts. Includes bond eligibility for anchors, warning facts and header inputs. Worker produces the intervals. The page holds installed geometry and facts needed to restyle. |
| Dash anchors | Effective history/window and absolute frame phase, with geometry anchor lengths enabled for paintable runs. | Assembled bond eligibility, placement, centering and read frames | At most `w` / 0 with history, less at a fragment's block boundary | First eligible bond length per bond key and block. Worker produces it and the page keeps it with retained bond facts. |
| Look | Resolved atom scheme and bond color scheme, atom colors/radii/materials, bond cascade selectors and colors/radii/materials/line styles, hull cascade selectors and colors/materials, cluster fallback and colors/materials, ghost opacity/saturation/value, and material definitions as read by the resolver. | Assembly and dash anchors when used | 0 / 0 | Styled segments, content-derived material IDs and the material table. Worker for initial publication and the page's existing paint path for retained ranges. |

Groups take frame 1's raw window distance test even though their candidate list is searched with the usual policy.
Partition reads settled bond decisions even when other machine families share the same buffers today. The machine bank
and the image/assembly ID tables may remain shared in memory if their reusable outputs have independent identities
and translate local numeric IDs to stable source keys at the range boundary. Effective digests can invalidate every
consumer of a changed shared output. That is expected for shared search, whose rows and far masks are one input to
every machine today. Finer candidate outputs would require distinct data edges and tests.

Dash anchors currently read assembly's draw eligibility through `BondAnchors` and `interval-bonds.ts`. Model that edge
explicitly. In exact mode a visible covering hull can change the first drawn bond length. Split the bond eligibility
step from record materialization so the dash lead-in only warms the eligibility it needs. Preserve the existing reach
for full publication and use the current restart sufficiency tests to catch a lost dependency. Keep anchor lengths
available even for solid bonds on paintable runs so changing line style can use the Look stage alone.

Two config views matter. The exact engine reads hull styles' visibility and coverage during assembly, including their
effects on corners and displacement eligibility. The interactive drawing worker currently neutralizes eyes and
coverage with `drawingConfig` to publish a superset. Its digest must use the config it actually receives. On that path
the page's mask and coverage evaluation are the corresponding assembly work and can use retained records and bringer
facts. Compare drawing packets and exact sampled records in their own modes. Verify displacement arrows explicitly
when a hull covers their center. The current slot mask leaves arrows alone, so it cannot stand in for exact assembly
where their eligibility changes.

## Edit execution

Compare the effective digests for the old and newly resolved revisions. A job requests the new graph's outputs for
its frame range and stops walking a branch as soon as it finds matching settled output covering the requested frames.
The job uses an unchanged stage's output over the actual dependency range, including the lead-in or lookahead of a
changed consumer. For a missing interval, walk only that interval's inputs and use the per-stage reach to compute it.
A cached history interval starts with its settled state at the left cut (for example the holds crossing it, the
current partition, or the occurrence and faces active there), then carries the in-range transitions. This is an output
format for settled data. Cold restart still uses R61's bounded pre-roll from read frames.

Send input identities and needed ranges through the existing fragment messages. Split transport and scheduling from
stage selection so lane assignment, seek priority, provisional publication and delivery credit remain with their
current owners. Reuse cache entries by source and effective digest across revisions and across different fragment
boundaries. Store only finalized output, tagged by its absolute interval and source generation. The EOF boundary is
part of the resolved range. A revised or truncated tail cannot reuse an interval with the wrong boundary result.
Incomplete work from a canceled revision can contribute only through already settled matching entries. A late piece
cannot install over a newer requested revision. Reuse exact page ranges in place for paint and replace changed
geometry piecewise using the existing install acknowledgments.

The derived graph resolves one config alongside the read context. Its read key, neighbor key, static frame key, and
trajectory stage keys use their own read inputs. The static frame key excludes unused trajectory tuning, following
the existing graph tests. Use the Look projection for paint patches to older installed revisions, retaining rule-ID
mapping when their geometry lists differ. Delete `edit-class.ts`, the class-based pruning and merging in
`derived/slices.ts`, and the class fields on the page/worker protocol after switching callers. Keep the current
static TypeScript/Python rule paths as the parity reference.

## Expected work on warm exact ranges

Use a history-on fixture with bonds, hulls, rings, a window that places images, and anchors retained. Choose an input
whose resolved value changes, with no geometry aliases or style precedence making the test edit a no-op.
Where centering is relevant, use a finite reference that can split.

| Edit | Stages run again |
|---|---|
| Raise the lower bound of a polyhedron's distance window | Polyhedron links, epochs/hulls, assembly, dash anchors, Look. Search reads the upper bound. Also test raising the upper bound far enough to change search reach, which runs the same enabled set as the bond cutoff raise below. |
| Raise a bond's upper cutoff so it changes the candidate policy | Search, all three machine families, frame 1 groups, partition, centering when enabled, image runs, placement, epochs/hulls, assembly, dash anchors, Look. Read frames stay reusable. |
| Change a bond style's color | Look only. |
| Change a hull style's `visible` | Assembly, dash anchors, Look. Pre-style links, epochs and locked faces are reused. |
| Change `hide_covered_bonds` | Assembly, dash anchors, Look. Test both the hull style field and the geometry rule's field when it supplies the resolved value. |
| Change hysteresis within the 0.2 search floor | All three machine families, active partition and centering, image runs, placement, epochs/hulls, assembly, dash anchors, Look. Above the search floor, a changed searched reach also invalidates search and frame 1 groups by their edge. |
| Turn Keep centered on with whole molecules off | Partition, centering, image runs, placement, assembly, dash anchors, Look. Groups, machines and epochs/hulls are reused. With whole molecules already on and the same partition policy, partition is also reused. |

The exact table treats visibility on a geometry rule as a separate input from visibility on a hull style. Where the
search and machines read the geometry rule's visibility, changing it can invalidate them. The drawing superset
can keep those inputs equal because both views of the edit resolve to the same worker values there.

## Memory and retention decision

At the R61.7a reference size of 8,192 atoms × 4,001 frames, an illustrative eight neighbors per atom gives
32,768 unique pairs per frame. The current candidate columns need 24 bytes per pair (two indices, three shift
components, one distance), about 768 KiB per frame and 2.93 GiB for the run before far masks or buffer overhead.
Even a repeated-pair dictionary plus one Float32 per pair per frame costs about 500 MiB for those distances alone.
Positions are already budgeted on the page. Translation rows for this run are about 94 KiB. A dense 32-bit partition
version on every frame would alone cost about 125 MiB. Store partition, hold, image and occurrence changes as packed
interval boundaries with shared identity and face tables. Their worst case still grows with churn and frame count.

Keep the page's current 256 MB drawing-frame policy and its installed packed records. Compile workers should own
only live stage state and bounded transfer buffers. A shared cache budget accounts for actual backing capacity across
owners, including in-flight copies, both revisions' pending pieces, and staging for storage. Start with a proposed
64 MiB total for additional resident cache and its in-flight buffers, charged against the existing worker/page budgets
and reduced when mandatory buffers need it. At the example pair density even one 64-frame candidate piece is 48 MiB
uncompressed. Chunk by capacity in bytes and apply backpressure before admitting another chunk. Measure existing
output and old/new overlaps against the 4.8 GB renderer and 5.9 GB browser caps, with 2.5 GB as the target. The
estimates here are sizing examples. R61.7a's desktop read, settle, cutoff-raise and narrowing measurements are
still required before claiming compliance.

Retain settled outputs in a byte-capped in-memory cache scoped to the read. Evict cold entries when live work needs
the budget. An evicted interval uses the same restart plan as a first compile and must produce the same result.
Warm and evicted intervals use the same stage input rules. Reuse changes latency only.

Land the digest table and invalidation tests first, then page reuse, then worker reuse. On the local fixture, record
time from Apply to the first changed picture and to edit completion for a polyhedron window, bond cutoff, hull
visibility and color.

## Tests and merge surface

1. Add table-driven tests for the edits above. Assert exact dirty sets from digests, then assert actual stage execution
   with counters on warm fully covered intervals. Include an unchanged resolved config, ordered rule swaps, a
   changed sidecar identity, and a window crossing where an unchanged dependency serves the new consumer's pre-roll.
2. On the existing restart and interval fixtures, feed edits through the same fragment entry point as the full compile.
   Compare complete records, instance and entity keys, segment boundaries and payloads, translations and material IDs
   with a fresh compile of the new config. Exercise locked-block boundaries and the final debounce flush. Count calls
   separately for cold coverage and prove the existing P versus P−1 cases still discriminate.
3. Run only engine, session and derived Vitest areas and affected non-slow Python static parity tests on the shared Mac.
   Keep the 56,000-line R59 ceiling (55,997 production lines at this base). Delete replaced routing and config-slicing
   code with its replacement. Keep the old class tests green until their callers and fixtures can be removed together.

Shared merge touchpoints under `web/src` are `build/motion/compile-pool.ts`, `parse-worker.ts`,
`run-driver.ts`, `run-protocol.ts`, and `drawing-config.ts`; `build/engine/compile-range.ts`; and
`app/tab/trajectory-run.ts`, `trajectory-load.ts`, `trajectory-effects.ts`, and `paint-edit.ts`.
Page masks touch `view/draw-data/slot-mask.ts` and `slot-coverage.ts`. Documentation changes are in
`CLAUDE.md` and `docs/architecture.md`. Fragment scheduling and playback policy stay with their owners.

## Landed scope and fixture timings

The drawing page retains its installed range store for look changes and uses the same held records for visibility and
coverage changes. Other assembly inputs, such as displacement vectors or selection refs, still request fragment output.
On the worker, each compile lane keeps up to 4 MiB of charged settled transition entries for bonds, links, clusters
and hull occurrences. The coordinator reserves 24 MiB from its existing candidate-row allowance for up to six history
lanes. Entry charges include the canonical key, sparse row and transition overhead, and hull ligand and face data.
Lanes reuse only entries for the same stream origin with enough settled coverage. Epoch entries also match the first
hull frame. A lane or origin change can miss the cache. Candidates, partitions, centering, and image placement follow
the normal cold fragment path once their existing live buffers have been released. The restart engine is the fallback
for every cache miss. The old benchmark-only timing and capacity diagnostics are now in test support. The benchmark
still reports stage work counts and capacity, with aggregate stream and drain timings.

### Before and after

Baseline `d3dd4a3b` is the parent of the first implementation commit, `da38dc2a`. The after revision is
`6f8cd566`. Both use the same harness on Node 26.14.0. Each time is the median of five runs with the revision
order alternated. The latency fixture is nine atoms and 120 frames with the edit applied at frame 6. First change
is the first changed committed sample. Geometry edit completion requires the worker's edit reply and an exact
sample at the final frame under the new revision. Page-only edits complete when the changed sample is available.
The clock includes fixture polling and installation.

| Edit | Before first change (ms) | After first change (ms) | Before done (ms) | After done (ms) |
|---|---:|---:|---:|---:|
| Polyhedron lower distance bound, 1.80 → 2.08 Å | 15.84 | 15.51 | 18.10 | 17.72 |
| Bond cutoff, 2.00 → 1.30 Å | 9.21 | 10.58 | 10.95 | 12.35 |
| Hull style visibility off | 0.74 | 0.44 | 10.71 | 0.67 |
| Bond color | 2.63 | 2.83 | 2.63 | 2.84 |

Hull visibility completes on the page after the change. The other differences are small on this fixture, and the
bond cutoff took longer in the after revision.

### Worker and page memory

The memory fixture uses 480 atoms over 288 frames. The 96 independent five-atom groups alternate whether their
fourth ligand is in range, which creates repeated bond, link and hull transitions. The fixture feeds normalized
frames to one worker isolate running `RunDriver` with its inline compile lane. A separate main isolate installs
transferred records with `PageRun`. The probe covers opening, settlement and the same four edit kinds, using a
cutoff raise from 2.25 to 2.79 Å. The after cache reached 4,194,032 of its 4,194,304 charged bytes and refused
one admission in each trial. The baseline has no settled-history cache.

| Isolate | Before median peak (MiB) | After median peak (MiB) | Before highest sampled peak (MiB) | After highest sampled peak (MiB) |
|---|---:|---:|---:|---:|
| Worker | 124.61 | 117.97 | 129.26 | 128.64 |
| Page | 55.93 | 48.67 | 59.58 | 54.37 |

The sampler records Node's `heapUsed + external` every 5 ms and at engine or page delivery boundaries. The
table summarizes five trials per revision. These are sampled isolate allocations. Browser RSS, GPU memory,
and the desktop R61.7a acceptance measurements remain outside this probe.

### Reproduction

Run these commands from each revision's root with the same dependencies. To reproduce the baseline, extract
`git archive d3dd4a3b` into a temporary directory. Copy the current `web/test/derived/stage-reuse.test.ts`,
`web/test/support/edit-fragments.ts`, and both measurement files in `build/stages/` into their matching paths
there. Use the same Node and Python environments. The timing filter selects only the four measurements. In
ordinary test runs, the fixture also checks the edited scenes against the oracle.

```sh
STAGE_EDIT_TIMINGS=1 UV_NO_SYNC=1 UV_NO_CACHE=1 npm --prefix web test -- --maxWorkers=1 --silent=false test/derived/stage-reuse.test.ts -t 'measures first change'
UV_NO_SYNC=1 UV_NO_CACHE=1 node build/stages/measure-memory.mjs
```
