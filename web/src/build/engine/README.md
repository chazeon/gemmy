# engine/: one compile for a structure and a run

Layer 4. The engine compiles a structure (one frame) and a run (N frames) with one set of
stages, the phase 4 contract (`docs/plans/phase-4-contract.md`, §8). It is the one compile of a structure and of a run
the page and the motion worker use. The Python twin stays `src/gemmy/compile/`.

No DOM, no worker globals: it runs in node, the page and the motion worker, like the other compile areas.

## Owns

- `types.ts`: the shared types the helpers pass each other: `SourceKind`, `Run`, `AtomImage`, `ImageKey`,
  `PlacementContext` (per-atom `wrapShift`, membership groups, offsets, the reference, the keep-centered target and
  `t(k)`), `FragmentPartition` and `CommittedSample`. Types only; a helper that needs a shape takes it from here.

- `window.ts` (4a.1): the edge band, the start and hold tests of atoms and centers, the images a unit may have, the
  Cartesian limits, and display-box bounds. The settled image-run and outline references live in test support.
- `transform.ts` (4a.1): positions `(p + n + t)·L`, interpolation between frames, whether an interval steps, the
  effective sample, and fractions back from a position.
- `groups.ts` (4a.2): placement groups on frame 1: membership, offsets, winding, the per-atom residue fallback.
- `centering.ts` (4a.3): keep centered: whether it applies, the reference, the target and `t(k)`.
- `context.ts` (4a.4): `placementContext`, the `PlacementContext` of a source: `wrapShift` (on the snapped frame-1 `t₁`), and the ref and `n` conversions.
- `keys.ts` (4b.1): the keys and entities (§6.2): image keys, bond, polyhedron, cluster, ring and arrow instances, and the topology key.
- `assemble.ts` (4b.3): `KeyedAssembler`: points, atoms, bonds, polyhedra, clusters, rings, arrows and topologies keyed by image, with the static assembler's dedup and coverage rules; `toDocument` gives a `Scene`.
- `frame-facts.ts` (4d.8b): `FrameFacts` (the frame's sites by index, its placed images, its neighbor graph, its `PairTest`, `resolveRef` and `hullAt(center, rule)`, the pre-style hull at any center image) and `structureFacts`, which builds them from a structure's geometry: the window and placement on frame 1 (atoms alone by `atomShiftTests`, groups by `centerShiftTests`, the Cartesian limits).
- `assemble-frame.ts` (4b.3, 4d.8b): `compileFacts`, the stages 5 to 13 of one frame on its facts, in the static compile's order, with the keyed assembler; `compileStructureFrame` is `compileFacts(structureFacts(...))`.
- `run-facts.ts` defines the prepared frame and run inputs shared by the stages, and the reach of the configured geometry rules.
- `run-machines.ts` binds candidate pairs to numeric machine ids and builds the far mask for the stream.
- `run.ts` defines the stream's source and settings, converts normalized frames to Float64 positions, and supplies frame 1's membership pairs.
- `run-graph.ts` measures a pair's distance from unwrapped Float64 positions and its image shift.

- `machines/` (4d.2, Interval 2): the run's machines over N frames (§5), numeric. `machines/pair-table.ts` (each pair, canonical, as an integer id), `machines/bank.ts` (every machine's band, open run and merged run in typed arrays; a frame steps the machines of the pairs it lists and ends the ones drawn on the frame before; the debounce is made as runs close), `machines/hysteresis.ts` (`MachineOptions`, the Float32 band of a machine, and `windowedHold`), and `machines/grow.ts`. The string-keyed helpers (`web/test/support/machines/`) and machines they replaced (`web/test/support/reference-machines.ts`) remain in test support.
- `run-candidates.ts` (4d.1): per frame, the candidate pairs of the kinds a visible geometry rule names (within each rule's
  reach `R`, unwrapped-basis shifts, Float32 distances) and the far mask at `bondCutoff`. The neighbor search and far rule are injected. The full-frame and candidate-cache references live in `web/test/support/oracle/candidates.ts`.
- `batch-candidates.ts` sends folded frame batches to the fastatoms skin detector. The TypeScript skin detector remains in test support for reference workloads.
- `run-epochs.ts` builds ligand and hull identities and evaluates hull faces for streamed epochs.

- `run-types.ts` (4d.3): the run scene (§5.2, R11.4): the header, records with their static fields and `segments`, the per-frame arrays.
- `sample.ts` (4d.3, 4c.2): `sampleRun`, the document at a committed sample (§6.4). Its per-frame math is exported for the renderer (decision 4): `sampledCell` (lattice and t at k and alpha), `atomPointPosition` (an atom point at the sample), `centroid` (a computed point), `rowsOf` and `sampledBox` (the display box).
- `style-facts.ts`, `style-paint.ts`, and `style-run.ts` (4c.2, R27.3, R28.2, R29.3, R30.1) define the pre-resolution style
  facts and the resolvers shared by the worker and the page paint pass. The whole-run paint and join used for comparisons live
  in `web/test/support/whole-run-style.ts`.
- `interval-run.ts` (R47, R50–R52) drives the interval producer. `openIntervalStream` seeds one skin list, one machine bank, and
  one partition on frame 1 (`stream-seed.ts`), or reuses frame 1's `FrameOneContext` to start a fragment at a later lead-in frame. The motion worker reads final `RangeDelta` pieces (`stream.range`) at the watermark exposed by `through`.
  `finish` resolves the remaining boundaries with the end-of-file exemptions and releases the detectors. The drawing stream
  carries style visibility on atom and bond records, site bringer provenance (`site-bringers.ts`) when `pageMasks` is on, and the installed coverage flag on hulls (`coverage.ts`). `sampleRun` filters the document using either those flags or a page `hidden` predicate.
  Interval tests compare every final prefix with the settled reference, including after paint edits.
- `restart-reach.ts` composes the lead-in and publication lookahead from enabled stage dependencies.
- `frame-block.ts` and `bond-anchors.ts` align bond dash anchors (`BondAnchors`) and phased `topology_locked` hull anchors (`hullBlockPhase`, `blockStart`) to fixed window blocks.
- `compile-range.ts` runs a fragment using inline search or ordered, independently searched frame slices.
  `stream-snapshot.ts` collects live stage changes before the record producer starts. A fragment that starts inside a
  dash block resolves that block's anchor in pre-roll (`warmFrom`). Only frames in the requested range write records.
- `stream-stages.ts` chains the skin list, the machine bank's confirmed transitions, partition debounce, translation, image units
  and their retained runs, placement, and epochs. A streamed skin row holds its pair binding until the next rebuild. Placement
  carries dense site ids, and epochs carry the machine link's identity into each ligand image. Adaptive hulls reuse a supporting
  triangulation while the ligand motion satisfies its certificate (`hull-motion.ts`).
- `interval-step.ts` applies the transitions through `interval-mirror.ts` and the per-kind assembly modules. Dirty id queues and
  typed contributor counts propagate changes through the shown set, the hulls and pulls, and the final drawn set. Completion
  ties, cluster geometry, Cartesian cuts, and displacement anchors can change with geometry inside an otherwise stable interval.
- `interval-segments.ts` stores numeric record state, segment boundaries (`end === 0` marks an open span in the log), and variant ids. `takeRange` clips active spans to each published `[from, to)` piece as closed `SpanColumns` with producer-local definition ids (`range-definitions.ts`).
  `interval-faces.ts` shares a packed face table across the translated copies of each occurrence. Wire keys are built at
  publication, and producers emit in any order (R52.1); the oracle comparison sorts both sides by key (`web/test/support/run-oracle-diff.ts`). The engine bench reports stage time, work counts, transitions,
  and typed buffer capacity alongside process memory.
- The history-off oracle in `web/test/support/oracle/run-stream.ts` compiles each frame independently and emits the same
  delta format. The tests compare it with the settled oracle configured with history off.
- `drawing-store.ts` provides static coordinates and the sampling interface. `view/draw-data/decoded-coordinates.ts` owns packed trajectory coordinates and the decoded cache for sampling and texture uploads. `frame-window.ts` controls window requests and prefetch. The page's exact column store lives in `view/draw-data/exact-store.ts`. The full sample is made on demand for export; the card reads
  the selected record, its points, and any polyhedron centers that host the selected atom.
- `run-warnings.ts`, `run-facts.ts`, and `interval-segments.ts` (4c.6, R38.5, R37.8): `RunWarnings` records each warning's earliest frame (including far-atom warnings, silent on frame 1) and emits messages for each `[from, to)` range so streamed warnings match the settled oracle (`web/test/support/oracle/compile-run.ts`). `bondReachOf` (`run-facts.ts`) sets each bond rule's hold reach, and `takeRange` (`interval-segments.ts`) raises `header.bondReach` when a bond span's anchor length exceeds it (the whole-run `bondReaches` oracle lives in `web/test/support/oracle/run-reach.ts`).
- `run-images.ts` supplies the shared grouping and image-window tests to the streaming image stages.

## Stage inputs and checkpoints

`restart-reach.ts` declares which inputs each stage reads. `stage-inputs.ts` projects the relevant rule fields. The same table computes the
fragment's pre-roll and lookahead and produces canonical stage digests for edits within one read. A search reach is
an input of search. Bond, link, and cluster decisions read their own rule projections and the sites they act on.
A change to the shared reach alone does not invalidate matching rule holds or image placement.

`block-checkpoint.ts` packs the raw held state from `interval-mirror.ts` at the first frame of each exact block,
then packs the per-frame stage transitions. It stores placed sites and their copy flags, held bond and cluster edges,
and hull occurrences. A checkpoint can restore the shown frame's decisions without running a pre-roll. The page's
byte-bounded checkpoint cache lets old blocks and their buffers leave as coverage is replaced. The provisional
worker restores compatible holds and compiles changed decisions at the shown frame. It compiles fresh when the
checkpoint is absent. Exact frames continue to use fragment pre-roll. See the
[trajectory contract](../../../../docs/plans/phase-4-contract.md#r6114-provisional-frames-keep-compatible-held-decisions).

## Rules

- A value that a request carries through more than two stages goes into `PlacementContext`, not a new positional
  parameter (`docs/architecture.md`, "One value, one object").
- Per-atom data is indexed by the file index and never renumbered (`docs/architecture.md`, "One index space per atom set").
- A rule that the static compile and the motion path share is called from `build/rules/`, not copied here.
- Layer rules, the public modules and the bands are in `docs/architecture.md`; the engine imports its own folder, the
  areas below layer 4 (including `read/structure/structure.ts` types and `siteRef` from `read/structure/atom-identity.ts`), and layer-4 peers `build/trajectory/drawing-frames.ts` and `build/motion/run-protocol.ts` types.

## Tests

`tests/always/test_ts_boundaries.py` checks the imports. The engine's table and fixture tests are listed in
`tests/areas.toml` (`[area.engine]`) and added with each helper.
