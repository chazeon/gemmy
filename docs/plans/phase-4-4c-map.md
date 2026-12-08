# Gemmy 4c switch map

(Codex, 2026-12-05, read-only map of every v5 consumer for step 4c; the source of §8.5 of the phase 4 contract. Line references are as of release-2 at f010ad35.)

**Run `compileRun` in the motion worker. Keep playback, buffer updates, and publication of the sample actually drawn on the main thread.** The final switch commit should activate the Python and browser v6 entries together, wire 4e.2, regenerate the 12 production goldens, and remove the v5 wire model and bake. Before that commit, the new worker, renderer, and selection code can land as inactive modules with direct tests. R17’s later corrections put 4e.2 **inside** the engine-on commit and put the browser structure entry above layer 4. `build/compiler/entry.ts` is already that layer-5 entry. `docs/plans/phase-4-contract.md:549,638,664,695`

## How to assign the files

The tables are ownership lists. Give each existing file to the area where it appears, even if several areas need its API. In particular, **Motion owns `shown-run.ts`, `trajectory-motion.ts`, and `presenter.ts`; 4e.2 owns `stage.ts`, config history, picking, and exports; Scene/Draw owns `view/state.ts`.** Agree on those interfaces before the rows diverge. A small integration row can own the architecture and test-area manifests plus the final entry flips.

**H** means behavioral logic, a lifecycle change, or a substantive test rewrite. **L** means types, field names, call-through, or mechanical removal. **0** marks a shared-type or routing dependency with no required schema logic. Web layers are from `docs/architecture.md:69–117`. Python layers below name responsibilities, following the import rules in `CLAUDE.md:54–65`. Within each table, paths are relative to the stated root.

### A. Python writer, CLI, view, and serve

Paths are relative to `src/gemmy/` unless shown otherwise.

| File and evidence | v5 use today | v6 destination | Size / layer |
|---|---|---|---|
| `model/scene_file.py:21,45,128,148,207,231` | Version, positional primitives, `SceneDocument`, strict construction, reference checks and load | Retire v5 records and checks. Extract shared scalar, material, box and strict-construction helpers before deletion | H · model |
| `model/scene_v6.py:17,29,121,452` | Imports common types from v5 module | Own or import neutral common types; provide the validated `SceneV6` load boundary | L · model |
| `model/__init__.py:1` | Points readers to v5 contract | Point to v6 | L · model |
| `scene_version.json:1` | Already carries v6 version beside v5 constant | Sole version source for Python, TS and viewer constants | 0 · model |
| `config.py:31,624,634,639` | Validates, serializes and saves `SceneDocument`; shares material/style types | Save validated `SceneV6`; keep config-side types in their neutral home | L · config |
| `compile/pipeline.py:91,106,177,202,332,373,549,560,571` | Public writer entries plus v5 stage driver, point IDs and assembly | File writer calls `compile_structure_v6`; preserve sidecar resolution, cutoff/constants used by the engine, and public file entry points. Add caller-side far note per R22 | H · compile |
| `compile/assemble_frame.py:17,36` | Inactive v6 writer imports shared `Vec3` | Active keyed compile; shared vector type. Keep its R22 Auto, shell-only selection and hull-rule behavior | L · compile |
| `compile/assemble.py:14,32` | Inactive keyed assembly shares v5 scalars and pipeline arrow defaults | Shared scalars/defaults, keyed output | L · compile |
| `compile/frame_facts.py:21,27` | Shares `Vec3` and pipeline cutoff | Neutral vector and retained cutoff; use v6 facts | L · compile |
| `compile/__init__.py:1` | Describes compile-to-`SceneDocument` | Document v6 writer | L · compile |
| `compile/clusters.py:28` | Shared `Vec3` | Neutral vector type | L · compile |
| `compile/displacements.py:11` | Shared `Vec3` | Neutral vector type | L · compile |
| `compile/groups.py:17` | Shared `Vec3` | Neutral vector type | L · compile |
| `compile/lattice.py:14` | Shared `Vec3` | Neutral vector type | L · compile |
| `compile/materials.py:10` | Shared `Color`, `MaterialStyle`; old material variants alongside helpers | Keep material definitions and shared resolution; remove v5-only variant machinery after caller audit | L · compile |
| `compile/molecules.py:19` | Shared `Vec3`; legacy placement callers | Neutral vector type; remove only dead v5 driver paths | L · compile |
| `compile/sites.py:15` | Shared `Vec3` | Neutral vector type | L · compile |
| `compile/window.py:16` | Shared `Vec3` | Neutral vector type | L · compile |
| `color_schemes.py:16` | Shared `Color` | Neutral color type | L · scheme |
| `readers/lammps_dump.py:10` | Shared `Vec3` | Neutral vector type | L · reader |
| `readers/record.py:8` | Shared `Vec3` | Neutral vector type; existing origin, box and residue handoff | L · reader |
| `settings.py:21,301,317` | Shared `Strict`, scalar types and `from_dict`; `RenderPlan` holds a scene path | Neutral helpers; plan still carries path | L · render settings |
| `cli.py:47,64,104,161,190` | Routes compile, serve, viewer and render through v5-producing/reading entries | Use keyed writer and v6 readers; same command routing | L · CLI |
| `view.py:22,72,157,200,206,261,266` | Embeds/loads scene dictionaries, checks v5, advertises v5 version | Validate whole v6 document on all entry paths and embed it; publish version from shared file | H · view |
| `serve.py:79,90,186,275,354` | Fixed scene validation, compile-to-dict, live response and Blender handoff | Publish and persist the same validated v6 generation; leave live response semantics with the serve owner | L · serve |
| `site.py:200,212,228,253` | Validates and gzips saved scene bytes | Same route and gzip mechanics with validated v6 | L · site |
| `../…/pyproject.toml:31` (repo root) | Already packages version JSON | Verify installed wheel reads it | 0 · packaging |

Put both change 19 checks in the production compile inputs, where source periodicity and ref-bearing config are available. Reject a nonzero shift on a resolved open axis and a periodic override on a made-up box, naming the offending config key. Exercise Python, browser structure and browser run. The v6 document validator can check wire structure, but these errors belong to the config/source join. R21’s PDB/GRO reader alignment is already in the reader path. R22 puts the Python far-atom note in the writer. `docs/plans/phase-4-contract.md:27–38,106–110,668,719–731`

### B. Blender render

Paths in this table are repo-relative.

| File and evidence | v5 use today | v6 destination | Size / layer |
|---|---|---|---|
| `src/gemmy/render/runner.py:49,60,100,128,202,241,272,336,359` | Loads document; traverses positional points, nested primitives, topology IDs, split bond color and displacement settings | Load `SceneV6`; key maps; join atoms to point labels/elements, split colors by canonical endpoints, draw polyhedra and clusters from their own collections and topology, use resolved arrow material/radius/vector/anchor, honor made-up unit-cell default | H · renderer input |
| `src/gemmy/render/materials.py:7,88` | `MaterialStyle`; shader resolution | Same material definition; include cluster and arrow materials in runner classification | L · renderer material |
| `src/gemmy/render/protocols.py:10,32,120` | Shared `Vec3`; geometric backend protocol | Neutral vector type and same geometric protocol | L · renderer backend |
| `scripts/blender_build_scene.py:11` | Delegates to CLI | Delegates to CLI using v6 runner | 0 · Blender entry |

Keep the Blender backend interfaces in geometric terms. The runner translates v6 keys into points and faces before it calls the backend. In particular, ring faces index the topology’s own point list, which includes the centroid for a ring. `docs/plans/phase-4-contract.md:426–448`

### C. Page scene load and draw data

Paths are relative to `web/src/`. Scene/Draw owns the mesh and target representations. Motion owns the per-frame updater.

| File and evidence | v5 use today | v6 destination | Size / layer |
|---|---|---|---|
| `core/model/scene-file.ts:6,12,20,82,99,104,120` | V5 shapes and `RULE_INDEX`; also `Projection`, `CellBox`, `Material`, constants | Extract common types to layer 0 and delete v5 records and symbol | H · 0 |
| `core/model/scene-v6.ts:4,90,430` | Shares box/material via v5 file | Neutral types; active validator at JSON boundary | L · 0 |
| `core/model/scene-version.ts:3` | Existing v6 constant | Single TS source | 0 · 0 |
| `core/model/session.ts:4,26,85` | Embedded scene type and config history type | `SceneV6` embedded payload; coordinate history shape with 4e.2 | L · 0 |
| `core/geom/cell.ts:5` | Shared box type | Neutral `CellBox` | L · 0 |
| `globals.d.ts:3` | Page constants from v5 module; bundle API types | Neutral constants and v6 compiler API | L · root |
| `build/compile/first-frame.ts:10,19,30` | `CompiledScene`, centering, molecules, outside points for bake | Retire v5 assembly handoff. Its replacement belongs at the higher entry and chooses structure vs. run head | H · 3 |
| `build/compile/pipeline.ts:39,55,105,114` | Positional assembly and lower-level `baseSitesOf`, cutoff and labels | Delete v5 assembly, retain/extract shared stage inputs. Layer 3 does not call layer 4 | H · 3 |
| `build/compile/centering.ts:9` | Old first-frame/motion centering handoff | Engine placement context and per-frame `t(k)` | L · 3 |
| `build/compile/outside-atoms.ts:7,26` | Adds v5 points and primitives for later entry | Run point/atom segments | L · 3 |
| `build/compile/outside-sites.ts:11` | Synthesizes extra v5 points | Engine run image enumeration and pulls | L · 3 |
| `build/rules/lattice.ts:4` | Shared `CellBox` | Neutral `CellBox` | L · 3 |
| `build/engine/assemble.ts:15` | Shared v5 `Material` type | Neutral material | L · 4 |
| `build/engine/run-assemble.ts:5` | Shared v5 `Material` type | Neutral material | L · 4 |
| `build/engine/run-types.ts:7,25,92` | Shared box/material imports | Neutral types; `RunScene` remains the draw input | L · 4 |
| `build/engine/window.ts:8` | Shared `CellBox` | Neutral box | L · 4 |
| `build/engine/frame-facts.ts:6` | Imports v5 pipeline’s shared site/cutoff helpers | Retained layer-3 helpers | L · 4 |
| `build/engine/run-facts.ts:7` | Imports cutoff from v5 pipeline | Retained layer-3 cutoff | L · 4 |
| `build/compiler/entry.ts:5,50,65` | `compile.js` exposes `compileFirstFrame` | Call `compileStructureV6` here for structures. Expose the inputs/entry for the run head separately | H · 5 |
| `read/structure/atom-identity.ts:12,71,78` | Converts a v5 scene point ID/index back to a point/ref | Keep file identity and ref helpers; put keyed scene lookup in model/draw/selection according to consumer | H · 2 |
| `view/scene/read.ts:88,99,110` | JSON/gzip, version check and shallow `primitives` test | Runtime v6 validation on bytes, file and embedded JSON; keep version/recompile diagnostics | H · 6 |
| `view/scene/fetch.ts:5` | URL/gist returns `Scene` | Validated `SceneV6` from the reader | L · 6 |
| `view/scene/compiler.ts:1` | Loads the compiler/worker bundle exposed to the page | New entry types; same lazy loading boundary | L · 6 |
| `main.ts:19,27` | Parses embedded v5 document | Route embedded JSON through the v6 reader, then normal load | L · 13 |
| `app/shell/show-tab.ts:33,81` | Dispatches embedded, live, URL and file scenes | Pass validated `SceneV6` through the same tab entry | L · 10 |
| `app/shell/loader.ts:101,109` | Opens/reloads an indirect scene payload | Carry v6 load result and errors | L · 10 |
| `app/tab/read-input.ts:9` | `Loaded.doc` is `Scene` | `SceneV6` head/static document | L · 9 |
| `app/tab/structure-load.ts:282,308,327` | Builds first v5 doc and caller warnings | v6 structure or run-head document; preserve source classification and caller notes | H · 9 |
| `app/tab/structure-model.ts:41,47` | Calls compiler’s v5 frame entry | Carry v6 result and run inputs keyed by source kind | L · 9 |
| `build/config/files.ts:90,143` | Detects scene sidecar via `schema_version` | Continue routing scene files to scene opener | 0 · 3 |
| `view/scene/drop.ts:47` | Routes standalone scene files | Same routing to v6 reader | 0 · 6 |
| `view/scene/bounds.ts:4,18,30` | Bounds from primitive positions, radii and cell | Compute with keyed points and records; stable run framing so folds do not refit the camera | H · 6 |
| `view/scene/load.ts:32,38,61,105,148,179` | Builds v5 meshes, pick ranges and outlines | Build static `SceneV6` or a native run draw layout; attach owner keys; include clusters and resolved arrows; update reusable outlines | H · 6 |
| `view/draw-data/placements.ts:58,81,121,130,236` | Walks nested atoms/bonds/arrows by ID; emits pieces and material groups | Keyed endpoint/arrow inputs and stable slot ownership; reserve layouts for payload changes | H · 5 |
| `view/draw-data/instancing.ts:4,12` | v5 atom/bond ownership in instance groups | Group keyed pieces and retain per-slot owner identity | H · 5 |
| `view/draw-data/polyhedra.ts:16,30,54,77` | Merged solids from v5 topology IDs and global point indices | Polyhedra and clusters by owner and local topology keys; stable mesh ranges per drawable payload | H · 5 |
| `view/draw-data/hard-edges.ts:6,47` | Reads `Topology.point_ids` | `TopologyV6.points` and local face indices | L · 5 |
| `view/state.ts:6,23,44,56` | Stores v5 primitives in mesh targets, `MotionMap`, position buffer and break lengths | Loaded static/run layout, keyed mesh targets, and the committed revision/sample binding | H · 5 |
| `view/render/draw.ts:6,253` | `Scene["materials"]` | Neutral material table type | L · 6 |
| `view/render/materials.ts:2` | Shared `Material` | Neutral material type | L · 6 |
| `view/camera/view-state.ts:6` | Shared `Projection` | Neutral projection type | L · 5 |
| `view/camera/view.ts:9` | Shared `Projection` | Neutral projection type | L · 5 |
| `view/camera/viewhash.ts:8` | Shared `Projection` | Neutral projection type | L · 5 |

### D. Page motion, worker, derived nodes, playback, and presenter

Paths are relative to `web/src/`. This includes the bake implementation and its production importers outside the two motion folders that consume its protocol or results.

| File and evidence | v5/bake use today | v6 destination | Size / layer |
|---|---|---|---|
| `build/motion/entry.ts:40,59,76,145` | Starts read and bake sink; retunes retained bake | Worker entry owns run compile requests, accepted-end flush, revisions, and cancellation | H · 4 |
| `build/motion/protocol.ts:29,84,98,107,132,153` | `BakeRules`, `PageFrame`, baked pairs, retune/release | Normalized `Frame` handoff and generation/revision-scoped run request/result/error | H · 4 |
| `build/motion/bake.ts:39,90,115,150` | Batch search spec, Baker candidates, pass 2 and encoding | Worker engine driver, stage reuse and `RunScene` publication; delete Baker | H · 4 |
| `build/motion/bake-sink.ts:23,44,70,115,218` | Inline/nested Baker, queueing/fallback, transfers | Replace with run compile lifecycle and explicit frame buffer ownership | H · 4 |
| `build/motion/bake-worker.ts:19,24` | Nested bake protocol | Retire if running the engine in the existing outer worker; otherwise use a native run-worker entry | L · 4 |
| `build/motion/parse-batch.ts:7` | Optional old pass 1 on independent unwrap | Decode/normalize; remove old candidate pack from initial cut | H · 4 |
| `build/motion/parse-worker.ts:6` | Consumes `BatchSpec` and emits optional candidates | Normalized frame batches | L · 4 |
| `build/motion/pool-protocol.ts:5,54` | Typed `BatchSpec`/`BatchCandidates` transport | Frame-oriented parse protocol | L · 4 |
| `build/motion/pool.ts:6` | Passes candidate spec through parse pool | Keep parse scheduling and ordered handoff; drop bake option | L · 4 |
| `build/motion/transfer.ts:1` | Transfer helper | Keep for new payload ownership where useful | 0 · 4 |
| `build/motion/frame-count.ts:1` | Streaming estimate | Same count logic independent of `RunScene` | 0 · 4 |
| `build/trajectory/read-job.ts:9–12,105,141,291,324` | Projects out `Frame`, tidies batch candidates, forwards bake and page batches; old far notes | Carry normalized frames with origin and unwrap; flush on EOF or accepted-prefix failure; use engine-rule far notes | H · 4 |
| `read/structure/normalize/normalize.ts:116,134,157,206` | Converts normalized frames to `TrajectoryFrame` in two batch paths | Preserve `Frame` through independent and carried batches, adjusting unwrap flags as needed | H · 2 |
| `read/structure/neighbors.ts:33,71,137,211,239` | Static fastatoms source and bake’s batch wrapper | Provide a fastatoms `pairs`/`far` implementation assignable to `PairSearch` at the worker entry; keep type dependency pointing down | H · 2 |
| `core/model/frames.ts:16,27,36` | `Frame` projected to origin-less `TrajectoryFrame` | Native `Frame` contract; retire obsolete projection after callers move | L · 0 |
| `build/trajectory/frames.ts:1` | Documents/exports trajectory frame shapes | Normalized frame types | L · 4 |
| `build/trajectory/store.ts:10,20,26,50,102` | Relative Float32 `PageFrame`, base, mutable translation, progress | Resident normalized sampling frames and progress. Translation comes from the run | H · 4 |
| `build/engine/run.ts:37,106,148,165` | Inactive engine always runs stages from source | Worker entry for final and one-frame runs; add native stage-reuse inputs | H · 4 |
| `build/engine/run-candidates.ts:64,265,282` | Search injection and cache primitives already exist | Use real generation, candidate-class hash, covered range, and reach for worker caching | H · 4 |
| `build/engine/run-machines.ts:146–158` | Builds fresh candidate cache internally, then machines | Consume worker-owned candidates and expose the settled machine result for downstream reuse | H · 4 |
| `build/engine/transform.ts:108,123` | Pure interval stepping/effective sample | Precompute step flags per lattice interval for main-thread playback | L · 4 |
| `build/engine/sample.ts:83,109,160` | Pure segment-to-document sampling | Share its geometry/effective-sample math with draw buffers; sample the committed v6 document when a consumer needs it | H · 4 |
| `build/derived/effects.ts:24,33,39,47` | Frames, BakedPairs and bake effect interfaces | Normalized frames, run revision, worker compile and style effects | H · 5 |
| `build/derived/nodes.ts:77,115,154,181,213,231` | Frame 1, bake rules, pairs, wander scan, whole scene | Run head, settled run and style revisions; retain prior valid publication while a matching replacement is pending | H · 5 |
| `build/session/edit-class.ts:17,23,50,68` | Current normalization/topology/tuning/paint dispatch | Route §5.1 candidate, tuning, assembly and paint invalidation; visibility/coverage belong to assembly where specified | H · 5 |
| `view/scene/motion-client.ts:18,34,73,104` | Worker read, bake, retune, release and error routing | Run/revision messages and stale-result handling; retain first/binary transport | H · 6 |
| `app/tab/trajectory-request.ts:11` | Read request context | Add native run input/revision handoff, including resolved labels/vectors/config | L · 9 |
| `app/tab/trajectory-effects.ts:7,77` | Bake compatibility, retune and sliced whole-run effect | Request worker work by invalidation class; accept matching run/style results | H · 9 |
| `app/tab/trajectory-load.ts:12,114,130,178,222` | Worker request, streaming v5 motion, read/bake outcomes | Publish run head while reading, pass normalized frames/progress, install settled revision or retain valid head on failure | H · 9 |
| `app/tab/trajectory-session.ts:11,166` | `AliveTable`, bake rules, `Whole` and `ShownRun` adapter | Own accepted frames, run/style revisions and the shown-run snapshot | H · 9 |
| `app/tab/sliced-run.ts:1,3` | Runs old stepped assembly on main | Delete once its last motion caller migrates | L · 9 |
| `app/stage/shown-run.ts:6,10,15–20` | `Scene`, `CompiledScene`, `AliveTable`, frames and config | Read-only head/settled-run binding with frames and matching revision metadata | H · 8 |
| `app/stage/trajectory-motion.ts:24,35,42,52,74` | MotionMap, positions, break lengths, `drawnScene()` | Compute effective sample; update geometry and publish committed sample atomically | H · 8 |
| `app/stage/presenter.ts:7,41,58,88` | Picks head time, swaps scene, attaches motion and rebinds selection | Present matching run/style revision and resolve entity against the sample that landed; full pure-sink refactor is 4f | H · 8 |
| `view/playback/model.ts:12,224,241` | Imports `lastFrame` from v5 motion | Playback-local time/index helper and available sample range | L · 5 |
| `view/playback/present-rules.ts:12,55,67` | Frame/share and card gate | Decisions from effective drawn sample and revision identity | H · 5 |
| `view/draw-data/motion-frame.ts:54,102,124,161,173,263,296` | MotionMap, AliveTable, provisional bond-break override and SVG scene filtering | Segment-slot gating, keyed positions, dynamic faces/edges/normals/outlines. `sampleRun` supplies export document | H · 5 |
| `view/scene/drawn.ts:13,19,25` | Converts v5 indexed motion buffer to point position and fractions | Keyed committed geometry or committed `SceneV6`; eliminate independent interpolation | L · 6 |
| `view/render/animate.ts:11,28,48` | Uploads dynamic matrices and solid buffers | Reuse buffer uploads; update ranges/bounds and box line vertices for segment draws | H · 6 |
| `app/react/player-bar.tsx:18` | Imports `lastFrame` from v5 motion | Playback helper | L · 12 |
| `app/react/style-panel/motion-nodes.ts:12` | Tuning cap tied to old connectivity constant | Bind UI policy to engine tuning/reach contract | L · 12 |

The following files under `web/src/build/motion-compile/` are individual delete assignments in Motion. The replacement column names the new owner of their responsibility.

| File and evidence | v5/bake responsibility | v6 destination | Size / layer |
|---|---|---|---|
| `baked.ts:19,33` | Rules, `BakedPairs`, AliveTable | Worker run policy and `RunScene.segments` | L · 4 |
| `candidates.ts:24` | Batch search and fixed far rule | `engine/run-candidates.ts` | L · 4 |
| `connectivity.ts:10,19` | Hysteresis, debounce, link spans | `engine/machines/` | L · 4 |
| `frame-shifts.ts:11` | Writes centering into frames | Run translation | L · 4 |
| `motion-bonds.ts:17,23` | v5 bonds, rule symbols and alive runs | Run bond segments | L · 4 |
| `motion-box-runs.ts:16` | Box visibility runs | Engine run images and sampled outlines | L · 4 |
| `motion-images.ts:17,53` | v5 point-to-image map | Run point keys/image data | L · 4 |
| `motion-molecules.ts:13` | Moving-molecule scan | Engine groups/fragments | L · 4 |
| `motion-points.ts:16,41` | Scene-to-motion map | Run points plus normalized frames | L · 4 |
| `motion-polyhedra.ts:63,76` | v5 hulls and alive lists | Epoch/hull keys and topology segments | L · 4 |
| `motion-rules.ts:23,95` | Bake rule shape, v5 primitive break lengths | Engine config and settled machines | L · 4 |
| `motion-runs.ts:6` | Old interval lists | Engine runs | L · 4 |
| `motion-topology.ts:32,73,101` | Whole-run scene append, bake, v5 primitives | `compileRun` and `sampleRun` | L · 4 |
| `motion-wander.ts:26,119,178` | Finds and adds later v5 images | Engine image runs and pulls | L · 4 |
| `motion.ts:12,24` | MotionMap, head math, displaced positions | Playback helpers plus engine sample math | L · 4 |
| `pair-trace.ts:26` | Packed distance trace | Engine candidate/machine inputs | L · 4 |
| `pairs.ts:10` | Candidate-pair transport | Engine candidates | L · 4 |
| `slice.ts:5` | Main-thread stepped computation type | Worker compilation | L · 4 |

### E. Page selection, card, and export (4e.2)

Paths are relative to `web/src/` unless stated. `build/selection` is already the pure 4e.1 seam. It uses collection plus entity, returns the exact decoded instance, and translates rule indices using the IDs from the revision that produced the document. `docs/plans/phase-4-contract.md:645–666,693–717`

| File and evidence | v5 use today | v6 destination | Size / layer |
|---|---|---|---|
| `build/selection/address.ts:28,50` | Already native v6; implements frozen legacy address syntax | Use exact stored point refs and canonical bond endpoint order for links | 0 · 5 |
| `build/selection/locate.ts:12,17,36,44,53,71,80` | Already native v6; lookup and key conversion | Resolve collection/entity and preferred instance with committed rule IDs | 0 · 5 |
| `build/session/config-history.ts:11,29,36,41` | Keeps config revisions only | Snapshot config and per-kind rule IDs together across edit/undo/redo | H · 5 |
| `app/tab/tab-runtime.ts:46,94,99,164,255,272` | v5 doc and config history, applied/on-stage distinction | `SceneV6` head plus revision metadata retained until drawn; assign rule IDs through edits and publish with revision | H · 9 |
| `app/stage/picking.ts:27,97,108,177,194` | Mesh target objects, rebind by address-like key | Hit → collection/instance; live entity with session IDs; skip inactive slots, update highlight as sample changes | H · 8 |
| `app/stage/selection-key.ts:12,23,29` | Builds/locates v5 selection string from mesh data | `build/selection` plus stage binding | H · 8 |
| `app/stage/selection-rules.ts:9,20,47,53,74` | V5 point/primitive matching and double-click rule | Retire matcher; retain click timing in picking or a pure click helper | H · 8 |
| `app/stage/stage.ts:54,59,74,94,178` | Restores memory/address against v5 scene and swaps whole scene | Decode address against committed v6; keep entity for live/memory selection; install revision with appropriate bounds | H · 8 |
| `app/stage/share.ts:26,69,97` | Writes address from current v5 mesh target | Write selected instance’s stored refs from committed sample | H · 8 |
| `app/stage/readout.ts:71,98,121,139,153,170` | Looks up v5 point IDs, host/centroid inference and drawn-frame positions | Keyed records, cluster vs. hull distinction, committed position/fractions, explicit “not drawn” state | H · 8 |
| `app/stage/readout-center.ts:16,20,24,31,39` | Centers/axis-views from v5 target fields | Selected committed keyed geometry and lattice; handle absent instance | L · 8 |
| `app/tab/style-pick.ts:5,12,21` | Reads `RULE_INDEX`, avoids stale index by withholding pick | Translate sampled rule index to its session ID, find that ID in current config | H · 9 |
| `app/react/style-panel/style-target.ts:6` | Index-keyed reveal folders | Resolve current folder by session rule ID; existing display fold keys can stay local to panel | L · 12 |
| `app/react/selection-card.tsx:29,67,175` | Renders current v5-derived readout and actions | Keep selected entity’s card and show “not drawn” when absent; gate geometry actions | H · 12 |
| `app/shell/export.ts:7,89,128,188,227,240` | PNG canvas, filtered v5 `shownScene` + drawn positions for SVG, CLI command | Capture the committed revision at invocation. SVG reads sampled v6; add raw `Scene (scene.json)` action; PNG uses the corresponding canvas draw | H · 10 |
| `app/react/export-menu.tsx:32,41,45` | Existing action list | Add scene download action | L · 12 |
| `view/export/view.ts:6` | Reads v5 cell/bounds for exported view | Committed v6 boxes/bounds and current camera | L · 7 |
| `view/export/settings.ts:5` | Shared `Projection` | Neutral projection type | L · 7 |
| `view/trace/objects.ts:7,32,58,136` | V5 geometry, point-order positions, polyhedron index and default arrow material | Trace the keyed records of one sample with resolved materials and both solid collections | H · 7 |
| `view/trace/traced.ts:11,145,153,307,343` | V5 topology IDs/point IDs, separate drawn overlay | Sampled `SceneV6` point keys, local faces and current outlines | H · 7 |
| `docs/ui.md`, “Selection in the address” | Permits positional point-ID fallback | Document stored refs, canonical bond order and no centroid address | L · docs |

### F. Tests, goldens, and integration guards

Paths in this table are repo-relative. `T` denotes test/support and `G` denotes generated golden. For tests that compare both versions today, capture v5 parity before the switch. The final test tree can assert v6 invariants and named behavior fixtures directly.

| File and evidence | v5/bake coverage | v6 destination | Size / layer |
|---|---|---|---|
| `tests/base/test_model_twins.py:34,40,57` | V5 shape twin and symbol exception | V6 twins plus neutral shared shapes | L · T |
| `tests/base/test_scene_v6.py:14,48` | Shared construction import and intentional wrong-version fixture | Neutral constructor; keep rejection case | L · T |
| `web/test/base/scene-v6.test.ts:33,52` | Shared v6 fixtures and legacy-version rejection | Keep; exercise active reader too | L · T |
| `tests/fixtures-v6/invalid/schema-version.json:2` | Intentional version 5 | Keep as a rejection fixture | 0 · T |
| `tests/fixtures-v6/expected-errors.json:11` | Expected version rejection | Keep | 0 · T |
| `tests/py-config/test_schema_scene.py:71,128,161` | V5 validation and golden loaders | Active v6 validator/load with required keys, references, rules and topology checks | H · T |
| `tests/py-config/test_serialization.py:8,93` | V5 dataclasses, save/load round trip | Keyed v6 round trip | H · T |
| `tests/py-config/test_shared_constants.py:16,126` | V5 version in viewer constants | Shared v6 version | L · T |
| `tests/py-compile/test_v6_parity.py:96` | Already runs keyed Python/TS parity | Keep production cases and R18.7 hull/facet comparison | L · T |
| `tests/py-compile/test_assemble_frame.py:16,187,199` | V6 cases plus v5 ref parity | Keep v6 assertions and pinned behavior; remove v5 pipeline dependency | H · T |
| `tests/py-compile/test_compile_stages.py:12,308,346` | Old point table/assembler and whole placement | Keyed assembly and active placement; preserve stage tests still testing shared helpers | H · T |
| `tests/py-compile/test_golden.py:18,50,87,111,168,209` | Exact v5 goldens, ring-as-polyhedron, material IDs | Production keyed goldens; explicit cluster/topology and material assertions | H · T |
| `tests/py-compile/test_scene.py:33,83,149,197,230` | Compiled primitive bags and IDs | V6 collections and point/owner keys | H · T |
| `tests/py-compile/test_completion.py:50,109,150` | V5 bond/ligand completion | Keyed endpoints, ligands and completion | H · T |
| `tests/py-compile/test_displacements.py:45,61,114` | V5 displacements | V6 arrows and resolved style | L · T |
| `tests/py-compile/test_far_atoms.py:17,97,108` | Far exclusion/notes | V6 point/atom exclusions and caller note | L · T |
| `tests/py-compile/test_highlight.py:22,45,74` | V5 hull colors and ghosts | Keyed hull/cluster owners and material lookup | L · T |
| `tests/py-compile/test_labels.py:13,39,102` | V5 point/atom label fields | Join labels/elements through keyed points | L · T |
| `tests/py-compile/test_open_axes.py:10,24,77` | Static cell/window and v5 scene | v6 outline/made-up markers and change 19 | H · T |
| `tests/py-compile/test_point_ref.py:21,54` | Ref vs. positional point ID | Stored ref vs. instance key | L · T |
| `tests/py-compile/test_selection.py:5,17,58` | V5 selected primitives and shells | Keyed v6 selection/shell records | L · T |
| `tests/cli/test_cli_colors.py:32,38,64` | Reads CLI’s v5 JSON | Keyed atom/bond material joins | L · T |
| `tests/cli/test_datafile.py:12` | File compile entry and sidecars | Same file entry producing v6 | L · T |
| `tests/cli/test_examples.py:12,42,58` | Compiles examples and inspects primitives | Inspect v6 collections | L · T |
| `tests/cli/test_runner.py:12,44,75,294,359` | V5 typed fixture and backend calls | V6 keyed fixture; exercise colors, arrows, clusters and topology | H · T |
| `tests/cli/test_settings.py:13` | Generic constructor imported from v5 model | Neutral constructor | L · T |
| `tests/cli/test_wheel_smoke.py:20,53–56` | Installed compile/view round trip | Check v6 wire version and package lookup | L · T |
| `tests/cli/test_blender_launch.py:44,56` | Passes rocksalt golden to Blender launch | Same path, v6 golden | 0 · T |
| `tests/py-render/test_blender.py:13,43,144,248,301` | Loads/builds v5 data and inline variations | V6 renderer scenes and topology/arrow cases | H · T |
| `tests/py-render/test_materialspec.py:3,54` | V5 scene/solid fixtures | Keyed v6 materials and solid owners | L · T |
| `tests/camera/test_view_export.py:24,111,328,387` | V5 framing, viewer export, Blender bridge | Sampled v6 geometry/boxes at both ends | H · T |
| `tests/serve/test_serve.py:82,120,149,221` | Live and fixed v5 JSON plus compile reload | V6 wire fixtures and live generation assertions | H · T |
| `tests/serve/test_site.py:206,263,314` | Hosted and gzipped scene fixtures | V6 hosted payload | L · T |
| `tests/serve/test_view.py:14,47,119,139` | Embedded/fixed v5 viewer scene | V6 embed/load fixtures | L · T |
| `tests/serve/test_view_share.py:27,34` | Inline schema-5 scene | V6 scene fixture | L · T |
| `tests/ts_compile_parity.py:12,57,172,220,360` | V5 fixture indexing, cross-language comparators and validation | Retain case discovery, port helpers to v6 or use existing v6 parity | H · T |
| `tests/compile/test_ts_compile.py:51,155,247,273,351` | V5 fixture parity/explicit shape assertions | Keyed active compiler and pinned v6 results | H · T |
| `tests/compile/test_bond_ends.py:44` | V5 JSON endpoints | V6 point keys | L · T |
| `tests/compile/test_cluster_selection.py:36` | V5 solids under selection | Separate v6 cluster collection | L · T |
| `tests/compile/test_whole_molecules.py:58,181` | Static v5 and whole-run test entry | Active v6 structure and sampled run | H · T |
| `tests/config/test_ts_config_edit.py:540,560,626` | V5 compile probes after config edits | V6 sampled geometry and material checks | L · T |
| `tests/detect/test_ts_default_rules.py:187,272,625,1001` | Default-rule integration checks v5 scene payloads | Join keyed v6 records; retain detection tests | H · T |
| `tests/rules/test_ts_bonds.py:30,435,458` | Golden-driven cases and v5 bond records | Keep discovery; key endpoints | L · T |
| `tests/rules/test_ts_materials.py:99` | Shared material definition from v5 module | Neutral material definition | L · T |
| `tests/motion/test_ts_motion_points.py:1` | MotionMap position differential | Sample/buffer parity for keyed points and centroids | H · T |
| `tests/motion-compile/test_ts_differential.py:1` | Bake vs. static differential | Retire through frame-k-without-history coverage | L · T |
| `tests/motion-compile/test_whole_run_golden.py:3,60` | V5 whole-run golden probe | Replace remaining unique cases with native segment/sample assertions | H · T |
| `tests/motion-compile/test_3c_bake.py:36,65,103` | Bake probes and parked hidden center | Retire legacy probes after engine and restored browser coverage | H · T |
| `tests/diff_cases.py:1,264` | V5 differential cases | Preserve unique input cases in engine tests; retire v5 result path | L · T |
| `tests/whole_run_text.py:1,40` | Synthetic input and nested v5 primitive lookup | Keep useful inputs, use sampled keyed points/atoms | L · T |
| `web/test/support/compile-fixture.ts:16,26,116` | V5 fixture compile beside v6 helper | Use v6 helper at live fixture entry; keep fixture I/O | H · T |
| `web/test/support/scene-normalize.ts:6,93,123,214` | V5/v6 parity normalization and rule symbol | Retire v5 half; retain needed v6 comparison helpers | H · T |
| `web/test/support/shapes.ts:2,7` | V5 solid/material lookup | Keyed polyhedra and clusters | L · T |
| `web/test/support/bake-harness.ts:4,10,114` | Baker and packed pairs | Run worker fixtures and native candidate/machine checks | H · T |
| `web/test/support/bake-rules.ts:1,3` | Bake matches/ranges | Engine config and candidate policy | L · T |
| `web/test/support/candidate-search.ts:2,3` | Batch candidate wrapper | Engine `PairSearch`/run candidate harness | H · T |
| `web/test/support/candidates.ts:2` | Old batch search fake | Native `PairSearch` fake where needed | L · T |
| `web/test/support/connectivity-helpers.ts:1,2` | Legacy `bondRuns` | Engine machine fixture | L · T |
| `web/test/support/motion-map.ts:4,5,17` | V5 motion map/shift and first frame | Normalized frames and sample fixtures | H · T |
| `web/test/support/motion-share.ts:3` | Motion `lastFrame` | Playback helper | L · T |
| `web/test/support/motion-topology-harness.ts:11–22,113,359` | Whole-run scene, baked links, v5 IDs and motion shifts | Run scene/sample fixture; reuse engine tests for history | H · T |
| `web/test/support/page-frames.ts:5,6` | Inline pool and `PageFrame` protocol | Normalized frames and inline parse executor | L · T |
| `web/test/support/pair-trace.ts:1–3` | Packed legacy pair search/intervals | Engine candidates and machines where scenarios survive | L · T |
| `web/test/support/pool-harness.ts:5–17` | Pool plus pass 1/Baker | Parse/ordered acceptance and normalized-frame handoff | H · T |
| `web/test/support/read-pipeline.ts:1–3` | Fake `BakeSink` and worker protocol | Native read-to-run sink and messages | H · T |
| `web/test/support/read-spy.ts:6–8` | Worker pool and bake/read spies | Read/run protocol spies | L · T |
| `web/test/support/run-steps.ts:3` | Legacy sliced computation helper | Retire with sliced assembly | L · T |
| `web/test/support/session-stories.ts:11–13,141` | First-frame compiler, bake and worker stubs | V6 entry, native run replies and revision fixtures | H · T |
| `web/test/support/verify-bake.ts:1,6,24` | V5 bake probe | Retire or rewrite surviving engine invariants | H · T |
| `web/test/support/verify-runtime.ts:4–7` | Nested bake/parse failure probes | Retain worker failure, cancel and stale-result coverage with new messages | H · T |
| `web/test/entries/compile.ts:26` | Exports live v5 fixture compile to Python | Export v6 fixture compile | L · T |
| `web/test/entries/config.ts:10,284` | V5 fixture/shape coloring | V6 compile and material joins | L · T |
| `web/test/entries/colors.ts:23,51–59` | V5 atom/bond IDs and label mapping | V6 points map and material halves | L · T |
| `web/test/entries/engine.ts:7` | Already native v6 fixture export | Keep | 0 · T |
| `web/test/entries/geometry.ts:8,22,31` | V5 render data probes | V6 records and keyed draw data | L · T |
| `web/test/entries/differential.ts:1,15–22,233,282` | V5 static and whole-run/bake compare | Retire old entry with differential | L · T |
| `web/test/entries/motion.ts:10–16,37,106` | V5 maps, shifts, positions and primitives | Native run/sample probes or retire redundant exports | H · T |
| `web/test/entries/topology.ts:6,37` | Old baked pair/topology probes | Run segment/sample entry for surviving cross-language cases | H · T |
| `web/test/entries/trajectory.ts:3` | Read probes used by old bake tests | Keep decode/acceptance probes with native frames | L · T |
| `web/test/compile/atom-identity.test.ts:11,69,174` | V5 point-ID lookups | Instance keys, stored refs and normalized frame indices | H · T |
| `web/test/compile/cascade-compile.test.ts:8,60,103` | V5 visibility and material cascade | Keyed records and v6 resolved style | L · T |
| `web/test/derived/graph-trajectory.test.ts:5,12,146` | Bake handles, frame compile and old graph reuse | Candidate/machine/assembly/paint invalidation and revision publication | H · T |
| `web/test/draw-data/motion-audit.test.ts:8` | MotionMap interpolation | Committed draw/sample parity | H · T |
| `web/test/draw-data/motion-topology.test.ts:25,37,62` | Whole-run and AliveTable probes | Move domain cases to engine fixtures; keep native draw slot tests | H · T |
| `web/test/draw-data/render-instancing.test.ts:45,173,244` | V5 instanced fixture including split colors and arrows | V6 keyed placements, split ordering, run payload variants | H · T |
| `web/test/draw-data/trace-dashes.test.ts:8,17` | V5 drawn scene with dashed bonds | Sampled v6 trace | L · T |
| `web/test/engine/assemble-frame.test.ts:9,98` | V5 comparator beside engine fixtures | Keep v6 assembly cases; retire v5 comparator | L · T |
| `web/test/engine/behavior-half-open-centers.test.ts:7,23` | Compares v5 vs. keyed placement | Keep pinned keyed behavior | L · T |
| `web/test/engine/behavior-infinite-components.test.ts:9,24` | V5 vs. keyed winding placement | Keep pinned keyed behavior | L · T |
| `web/test/engine/behavior-residues-per-atom.test.ts:8,24` | V5 vs. keyed residue fallback | Keep pinned keyed behavior | L · T |
| `web/test/engine/machines.test.ts:2,167` | Cross-checks against old connectivity | Preserve hand-worked/history invariants and capture old parity before deletion | H · T |
| `web/test/engine/parity.test.ts:9` | N=1 v5↔v6 parity | Finish comparison before cut; active v6 golden/parity thereafter | H · T |
| `web/test/engine/run-assemble.test.ts:14` | Shared v5 material type | Neutral material | L · T |
| `web/test/engine/scene-normalize.test.ts:5,162,312` | Synthetic v5/v6 comparator fixtures | Keep v6 comparison coverage only where used | H · T |
| `web/test/motion-compile/candidates.test.ts:1` | Batch candidates | Engine candidate policy tests | L · T |
| `web/test/motion-compile/connectivity.test.ts:1` | Legacy machine tests | Engine machine tests | L · T |
| `web/test/motion-compile/far-atoms-batch.test.ts:1,4` | Fixed bake far rule | Engine static-cutoff far policy | L · T |
| `web/test/motion-compile/motion-math.test.ts:1,4` | Motion point, time/share and cell math | Playback helper and engine transform/sample tests | H · T |
| `web/test/motion-compile/motion-style-rules.test.ts:14,58` | Baked style resolution | Native run assembly and style-revision behavior | H · T |
| `web/test/motion-compile/rule-links.test.ts:6,8,162` | Legacy links and `RULE_INDEX` | Directed engine links and keyed rule identity | H · T |
| `web/test/motion/bake.test.ts:1` | Baker push/finish/retune | Worker compile/reuse tests | H · T |
| `web/test/motion/pass-one.test.ts:1,7` | Parse-pass candidates | Native accepted-frame and worker candidate-policy tests | H · T |
| `web/test/motion/pool.test.ts:1` | Parse pool and bake coordination | Parse pool ordering/failures with normalized frames | H · T |
| `web/test/motion/read.test.ts:5,6` | Pool and old protocol | Read native frame contract and accepted-prefix flush | L · T |
| `web/test/motion/runtime-3c.test.ts:8,9` | Bake worker/parse runtime | Native worker lifecycle and stale-result handling | H · T |
| `web/test/motion/frame-count.test.ts:1,5` | Imports count helper | Same helper | 0 · T |
| `web/test/playback/trajectory-browser-rules.test.ts:4` | Bake bond visibility along playback | Same story with segment visibility | H · T |
| `web/test/render/motion-frame.test.ts:10,103,185,394` | Synthetic v5 scene, AliveTable and matrices | Segment payload slots, buffers, stepping and outline updates | H · T |
| `web/test/scene/binary-trajectory.test.ts:14` | Pool and old frame route | Native binary frame/worker handoff | L · T |
| `web/test/scene/chemfiles.test.ts:78,87` | V5 atom labels/elements | V6 point fields through atom keys | L · T |
| `web/test/scene/dense-structure.test.ts:53` | V5 atom count | V6 atom count | L · T |
| `web/test/scene/files.test.ts:29,95` | V5 scene-sidecar literal | V6 sample and version-based routing | L · T |
| `web/test/scene/first-frame.test.ts:12,95,104` | V5 frame-1 agreements | Structure vs. provisional run-head fixtures | H · T |
| `web/test/scene/scene-compiler.test.ts:5` | Compiler and worker bundle loader | Same URL/error route with new bundle entry contract | L · T |
| `web/test/scene/scene-share.test.ts:38,114,129,137` | V5 plain/gzip and wrong-version parsing | V6 plain/gzip acceptance and strict invalid-data/version tests | H · T |
| `web/test/selection/fixture.ts:4,18` | Already native v6; v5 material type import | Neutral material; reuse keyed fixtures | L · T |
| `web/test/shell/live-reload.test.ts:6` | Live v5 scene | Live v6 document | L · T |
| `web/test/shell/tab-close.test.ts:5` | V5 scene tab fixture | V6 scene tab fixture | L · T |
| `web/test/stage/drawn-scene.test.ts:7,118,280,320` | V5 playhead geometry/visibility, export representation | Committed v6 sampling and buffer agreement | H · T |
| `web/test/stage/presenter-rebind.test.ts:10,76` | V5 object/address rebinding | Entity follows collection, correct rule ID and preferred instance | H · T |
| `web/test/stage/presenter-rules.test.ts:6` | V5 targets and decision inputs | Revision/sample-based presentation | L · T |
| `web/test/stage/readout.test.ts:99,100` | V5 primitive fixture and computed-center inference | Committed keyed readout and absent selection | H · T |
| `web/test/stage/selection-rules.test.ts:6` | V5 rule symbol and address matcher | `build/selection` cases and stage integration | H · T |
| `web/test/stage/shown-scene-break.test.ts:8,67,75` | Provisional break lengths and old export masks | Replace with run-head and committed-segment assertions | H · T |
| `web/test/tab/edit-routing.test.ts:10,184` | V5 compile/whole scene and retune requests | Native worker invalidation and current revision on stage | H · T |
| `web/test/tab/slice.test.ts:1,6` | `Steps`/main-thread sliced assembly | Retire | L · T |
| `web/test/tab/tab-edit.test.ts:10,71` | V5 first-frame effect | V6 compile effect and rule-history assertions | H · T |
| `web/test/tab/tab-read.test.ts:9,113,200` | V5 scene and read fixtures | Native v6 docs and frames | L · T |
| `web/test/tab/whole-gate.test.ts:8,31` | Bake shape and stale whole-run gating | Generation and run/style revision gating | H · T |
| `web/test/trajectory/far-atom-late.test.ts:7–10` | Baker and old far note | Normalized frames and engine cutoff/mask note | H · T |
| `web/test/trajectory/keep-centered.test.ts:7` | v5 shifted-frame positions | Engine translation and committed sample | H · T |
| `web/test/trajectory/trajectory-handoff.test.ts:8,9` | Parse pool and old worker handoff | Frame origin, flags, ordering and accepted prefix | H · T |
| `web/test/export/camera-export.test.ts:28,66` | V5 bounds and camera fixture | V6 document bounds | L · T |
| `web/src/app/shell/test-hooks.ts:13,16–18,111,160–202` | Worker hold plus v5 shown primitives and old coordinates | Test hooks expose committed v6 sample/progress and keyed geometry | H · 10 |
| `web/e2e/followview.spec.ts:112,165,190` | Highlight tracks v5 atom, SVG and address restore | Parked hidden-center/highlight case, folded entity, sampled export and exact link | H · T |
| `web/e2e/trajectory.spec.ts:552,884,924,939` | Bake swap, paused selection, rebake/failure | Restore both parked paused-selection cases; run swap, stable rule ID across deletion, tuning without reread | H · T |
| `web/e2e/trace.spec.ts:1` | Dashed export of motion frame | Export while playing matches committed draw | H · T |
| `web/e2e/show.spec.ts:380,409,452,482` | Toggle visibility, arrows and SVG pickability | Preserve controls on keyed geometry | L · T |
| `web/e2e/cell.spec.ts:256,287,314` | Box and made-up unit-cell defaults | Validate sampled changing outlines and made-up marker behavior | H · T |
| `web/e2e/moving-quality.spec.ts:288` | Waits for bake before scrub | Wait for settled run | L · T |
| `web/e2e/binary.spec.ts:72` | Binary worker read/hold | Native normalized handoff and release | L · T |
| `web/e2e/keep-centered.spec.ts:4,37` | V5 trajectory positions and box | Sampled positions and moving box | L · T |
| `web/bench/motion-bench.ts:10–14,30–32` | Batch search, bake and whole-scene timing | Worker candidates, compile, native layout and per-frame draw/sample timings | H · benchmark |
| `web/build.mjs:60,69` | `compile.js` and `motion.js` entry bundles | Keep bundle names and flip entries in switch | L · build |
| `tests/areas.toml:118,130,160,254,282` | Old motion-compile and source/test dependencies | Replace old area edges with engine/run/render dependencies | L · integration |
| `tests/always/test_ts_boundaries.py:59,122,130,143` | Legacy public area, globs and band checks | Update for retired modules and the selected worker/sampler exports | L · integration |
| `tests/always/test_affected.py:117,135` | Expected motion dependencies in affected map | Update graph expectations | L · integration |
| `tests/always/test_import_boundaries.py:94,122` | Python module naming and synthetic import example | Keep checks; update fixtures if common module is moved | L · integration |
| `docs/architecture.md:34,75,105,149,227,241,269` | Bake pipeline, public modules, layer and exception edges | Describe native worker/run/sample handoff and remove every dead exception | L · integration |
| `tests/fixtures/benzene/scene.golden.json:2` | V5 document | Regenerate keyed v6 | L · G |
| `tests/fixtures/box/scene.golden.json:2` | V5 document | Regenerate keyed v6 | L · G |
| `tests/fixtures/chair-cyclohexane/scene.golden.json:2` | V5 document | Regenerate keyed v6 | L · G |
| `tests/fixtures/corner_poly/scene.golden.json:2` | V5 document | Regenerate keyed v6 | L · G |
| `tests/fixtures/far-atoms/scene.golden.json:2` | V5 document | Regenerate keyed v6 | L · G |
| `tests/fixtures/flat_poly/scene.golden.json:2` | V5 document | Regenerate keyed v6 | L · G |
| `tests/fixtures/hydroxide/scene.golden.json:2` | V5 document | Regenerate keyed v6 | L · G |
| `tests/fixtures/labels/scene.golden.json:2` | V5 document | Regenerate keyed v6 | L · G |
| `tests/fixtures/naphthalene/scene.golden.json:2` | V5 document | Regenerate keyed v6 | L · G |
| `tests/fixtures/rocksalt/scene.golden.json:2` | V5 document | Regenerate keyed v6 | L · G |
| `tests/fixtures/select_shell/scene.golden.json:2` | V5 document | Regenerate keyed v6 | L · G |
| `tests/fixtures/wrap/scene.golden.json:2` | V5 document, including alternate-POSCAR equality | Regenerate keyed v6; retain alternate-POSCAR equality check | L · G |

## 1. Worker boundary and invalidation

Use the **existing outer motion worker** for the first integration. Keep the parse pool for decoding. Today, pass 1 runs on accepted batches through the inline or nested `BakeSink`, and the parse pool can supply candidates from an independently normalized batch if the read can reconcile its unwrap. `retune` runs pass 2 over retained candidates. The page subsequently runs the wander scan and whole-run assembly in derived nodes. Moving the whole compile to the worker removes that production geometry job from the UI thread. `web/src/build/motion/entry.ts:40,76,145`; `web/src/build/motion/bake-sink.ts:44,82,113`; `web/src/build/trajectory/read-job.ts:248–277,324–342`; `web/src/build/derived/nodes.ts:213–247`.

- **Inject `PairSearch` in the worker after fastatoms is ready.** Its `pairs` and `far` methods consume Cartesian points in the supplied lattice/PBC. Let the engine own folding, cutoff policy, mapping subset indices back to file indices, and unwrapped-basis shifts. The worker constructs the functions locally. Config edits and frame messages carry data. `web/src/build/engine/run-candidates.ts:64–67,184–247`; `web/src/read/structure/neighbors.ts:33–71,135–144,211–240`.
- **Normalize once, then flush the accepted prefix.** The v6 run and sampler both require `Frame` with origin, lattice, normalized fractions and image flags. Keep that representation through both parse paths. Retain worker access for edits and main-thread access for sampling, with explicit ownership of transferred or copied buffers. Give a trajectory its run-rule frame-1 view even when only one frame is accepted. On EOF or a later read error, settle the accepted prefix and carry the read error alongside the result. `web/src/core/model/frames.ts:4–22,27–48`; `web/src/read/structure/normalize/normalize.ts:116–157`; `docs/plans/phase-4-contract.md:16–18,252–261,291–293,374–376`.
- **Land cache wiring as engine work, not just message renaming.** The current `compileRun` calls `stagesOf`, which calls `machinesOf`, which creates a fresh cache with generation `0`. The cache predicate exists but this path does not use it. Candidate changes search resident frames; tuning reuses covered candidates at sufficient reach; assembly edits reuse settled machine runs; paint produces a style revision without geometry recompilation. The paint path also needs to resolve styles for records throughout the run, including their later payloads. This is the main additional work for change 6. Verify that a paint edit leaves search, machines and topology untouched, including when a previous revision is still on screen. `web/src/build/engine/run.ts:106–159`; `web/src/build/engine/run-machines.ts:146–158`; `web/src/build/engine/run-candidates.ts:265–288`; `docs/plans/phase-4-contract.md:263–280,469–471`.

Optional v6 candidate precomputation during ingestion can be added behind the same worker cache if profiling warrants it. The initial switch can search the settled frames in the worker at accepted end. That avoids carrying the old batch candidate policy into the new path.

## 2. Drawing a run from segments

Today's renderer builds meshes from a union `Scene`, then indexes `AliveTable` by primitive array position. Motion updates instance matrices and merged solid buffers. Arrows are always alive, and the provisional view has a separate bond-break test. `web/src/view/scene/load.ts:38–83`; `web/src/view/draw-data/motion-frame.ts:29–41,54–118,124–185`.

In v6, **build slots once per loaded run layout**, with stable ownership by collection, instance key and drawable payload variant. At frame `k`, the active segment is the one whose half-open interval contains `k`. A record can have several separated intervals or a payload change while it stays present. Radius, line style, material, arrow anchor, and face layout can require different slots or draw ranges. Allocate those variants at install time, share slots when their layouts permit it, and update matrices, vertices, normals, edges and active ranges in place. A fold selects different image keys. An adaptive hull can select a different epoch/hull instance. Clusters, ring fans and arrows get the same segment treatment as atoms and bonds. `docs/plans/phase-4-contract.md:329–345,367–371,433–448`; `web/src/build/engine/run-types.ts:25–75,92–111`.

For each draw, compute `k` and `alphaEff` once. Segment membership and payload come from `k`. Point positions use interpolated unwrapped fractions, translation and lattice, plus the image’s `n`; computed points are centroids of the sampled member positions. Stepping intervals use `alphaEff = 0`. Recompute the display outline from visible sphere positions on uncut axes and update the unit-cell outline from the effective lattice. Keep the source origin as data. Share this math with `sampleRun` so buffer updates and document exports agree. The hot draw can use keyed buffers without sorting and materializing a full document every animation tick. `docs/plans/phase-4-contract.md:92–105,344–345,517–523`; `web/src/build/engine/sample.ts:109–131,160–183`; `web/src/build/engine/transform.ts:108–123`.

`view/scene/load.ts`, `view/state.ts` and draw-data own the layout; `view/draw-data/motion-frame.ts` and `view/render/animate.ts` own updates; `app/stage/trajectory-motion.ts` publishes `{topologyRevision, styleRevision, k, alphaEff}` after applying them. Bind that token to the exact run, frames and rule-ID snapshot. Picking rejects inactive slots, the card can retain an entity while it is absent, and SVG/scene JSON sample the same committed binding at invocation. Restore address links by exact stored refs, including a link to a later periodic copy. Use the sampled revision’s ID lists to resolve a rule and the current revision’s IDs to find its panel row. `web/src/build/engine/types.ts:66–71`; `docs/plans/phase-4-contract.md:495–523,654–666,695–717`.

## 3. Green staging and the atomic switch

1. **Extract shared helpers with v5 still live.** Move common model shapes, projection/constants, Python strict construction, and compile inputs used by both engines. Keep the v5 producers and consumers active during these mechanical commits. This removes the dependency from `scene_v6.py` to `scene_file.py` and lets both keyed engines survive removal of positional assembly. `src/gemmy/model/scene_v6.py:17`; `src/gemmy/compile/frame_facts.py:27`; `web/src/build/engine/frame-facts.ts:6`.
2. **Land native inactive code in disjoint files.** Python can get a validated v6 file writer/reader and backend runner entry with direct tests. The page can get a v6 file loader, keyed render layout and buffer updater, a run worker driver/protocol with native `Frame`, candidate and machine reuse, a style revision path, and pure rule-ID history. Test all of them with native v6 inputs. The existing engine and 4e.1 are the precedent. A v6 document goes directly to a v6 consumer. `docs/plans/phase-4-contract.md:556–566,618–630,638–667`.
3. **Pin parity and behavior before deleting the comparison path.** Keep the v5↔v6 parity normalizer in test support while both compilers exist. Run both Python/TS v6 parity and engine frame-k-without-history. Prepare the paint and config-error fixtures, the stable rule ID test with an older sample still drawn, the fold/export cases and the three parked tests. The parked cases are the moving highlight in `followview.spec.ts` and paused selection after recompile and retune in `trajectory.spec.ts`; their acceptance should cover disappearance of a ligand held only by a hidden center’s hull. `docs/plans/phase-4-contract.md:529–547,674–685,695–699`; `docs/plans/release-2.md:1387–1393`.
4. **Land one switch commit.** Flip Python compile/view/serve/Blender and browser embedded/fetch/drop/compiler/worker entries, wire the page and 4e.2 to committed samples, activate changes 6 and 19, update production goldens, remove v5 models, old assembly and bake consumers, and repair boundary manifests. Preserve the frozen address decoder as required by §6.3. The old scene-document version should fail the active readers’ version checks. Keep 4f’s presenter refactor for the next step. The gate is full checks plus browser tests, with every golden delta traced to a pinned behavior. `docs/plans/phase-4-contract.md:546–573,648–667`; `docs/architecture.md:119–124,351–353`.

## 4. Planning line counts

Estimates are **hand-edited lines added or rewritten**, excluding existing 4b/4d/4e.1/4g work, mechanical deletions and generated JSON. Split Motion and Tests into smaller assignments if staffing allows. The largest variation is whether the first switch needs multiple style/layout variants in the same GPU group or can use separate preallocated groups.

| Area | Estimated lines | Main driver |
|---|---:|---|
| A. Python writer/CLI/view/serve | 180–320 | V6 load/save boundary, caller notes, config errors and shared-type extraction |
| B. Blender | 140–250 | Keyed traversal, cluster/arrow handling and box/material behavior |
| C. Page scene load/draw data | 430–700 | V6 ingress, keyed layout, mesh targets and structure entry |
| D. Motion worker/reader/engine reuse | 500–850 | Native frames, worker protocol, accepted-prefix flush, stage cache and paint |
| D. Motion derived/playback/presenter/buffers | 430–730 | Revision routing, segment updates and committed publication |
| E. Selection/card/export | 440–740 | Rule ID history, exact-instance address restore, entity resolution and v6 trace/export |
| F. Tests and integration guards | 800–1,500 | Worker/renderer regressions, converted fixtures, browser scenarios and boundary changes |
| **Total hand-edited** | **2,920–5,090** | **About 2,120–3,590 production lines before deletions** |

The checkout has **2,604 lines of TypeScript in `motion-compile/`** alone. The 600-line TS and 576-line Python `pipeline` files contain both deletable assembly and shared helpers, so counting both as full deletions would overstate the net savings. The 12 v5 golden files currently contain **14,671 generated JSON lines**. Review their v6 changes by geometry, references, topology and materials. `web/src/build/compile/pipeline.ts:55,105`; `src/gemmy/compile/pipeline.py:177,332,549`; `docs/plans/phase-4-contract.md:546–547,572–573`.

This was a read-only source audit. No files changed and no test suites ran.