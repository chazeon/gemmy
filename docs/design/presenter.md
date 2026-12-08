# Presenter

The presenter is the viewer's page thread: it takes a dropped file through tabs, loader, store and playback until its atoms
are on the canvas, then draws every frame after that. Its code lives in [`web/src/app/stage/`](../../web/src/app/stage) (layer 8), [`web/src/app/tab/`](../../web/src/app/tab) (layer 9) and [`web/src/app/shell/`](../../web/src/app/shell) (layer 10), [`web/src/view/playback/`](../../web/src/view/playback),
[`web/src/build/trajectory/`](../../web/src/build/trajectory), [`web/src/view/scene/`](../../web/src/view/scene), [`web/src/view/render/`](../../web/src/view/render) and [`web/src/view/draw-data/`](../../web/src/view/draw-data). The graph engine is in [`web/src/core/graph/`](../../web/src/core/graph) (layer 0), and the tab's derived nodes are in [`web/src/build/derived/`](../../web/src/build/derived) (layer 5; [session.md](session.md), [graph.md](graph.md)).

## Threads and bundles

The page thread owns the DOM, the signals, the three.js scene and the frame loop. Work that reads bytes or searches
neighbors in bulk runs elsewhere, so the page only plays.

| Where | What runs | Code |
|---|---|---|
| page thread, `viewer.js` | tabs, the loader, the stage, the presenter, the frame loop, the overlay | [`web/src/main.ts`](../../web/src/main.ts) and everything it imports |
| page thread, `compile.js` | the structure compiler: a module script the page fetches, checks and runs from a blob URL, so it shares the page's thread. It registers `__gemmyCompiler` | [`web/src/build/compiler/entry.ts`](../../web/src/build/compiler/entry.ts), loaded by [`web/src/view/scene/compiler.ts`](../../web/src/view/scene/compiler.ts) (`loadCompiler`) |
| read worker, `motion.js` | reads a trajectory file in batches and runs `RunDriver`, streaming packed drawing frames, exact range blocks, and coordinate windows | [`web/src/build/motion/entry.ts`](../../web/src/build/motion/entry.ts), started by [`web/src/view/scene/motion-client.ts`](../../web/src/view/scene/motion-client.ts) |
| pool workers | the same `motion.js` bundle started under `PARSE_WORKER_NAME`: batch parsing, candidate search, and disposable fragment assembly lanes over direct `MessagePort`s | [`build/motion/pool.ts`](../../web/src/build/motion/pool.ts), [`build/motion/compile-pool.ts`](../../web/src/build/motion/compile-pool.ts) |

What each bundle may import ([`web/build.mjs`](../../web/build.mjs), [`docs/architecture.md`](../architecture.md)):

| Bundle | May import | Must not |
|---|---|---|
| `viewer.js` | every layer; the compiler only as an erased type ([`view/scene/compiler.ts`](../../web/src/view/scene/compiler.ts)) | the compiler's code, `fastatoms` |
| `compile.js` | the layer-5 compiler entry, the build and read code it uses through layer 4, and its own vendored `fastatoms` | `stage`, `tab`, `shell`, `render`, `react`, three.js |
| `motion.js` | the layer-4 motion entry, and the trajectory, reader and run-compile code it uses (`structure`, `binary`, `scan`, `trajectory`, `engine`) | the DOM, [`state.ts`](../../web/src/view/state.ts), `stage`, `tab`, `shell` |

`compile.js` and `motion.js` load only on a page with a `gemmy-compiler` or `gemmy-motion` meta. A single-file page from
`gemmy view` has neither, so it can show a scene document but cannot open a structure or trajectory.

## Components

```mermaid
flowchart LR
  drop["drop / open<br/>openers.ts, open-files.ts"] --> tabs["tabs<br/>loader.ts, tab-model.ts"]
  tabs --> loader["load<br/>structure-load.ts, read/structure/head.ts"]
  loader -->|"NeedsInput (a question)"| cards["cards: format, types, labels<br/>home.ts, show-tab.ts askCard"]
  cards -->|"answer, read again (types: resume)"| tabs
  loader --> compile["compile frame 1<br/>compile.js"]
  compile --> model["StructureModel<br/>structure-model.ts"]
  model --> scene["scene on show<br/>state.ts loaded, view/scene/load.ts"]
  scene --> presenter["presenter<br/>presenter.ts"]
  presenter --> renderer["renderer<br/>view/render/loop.ts, draw.ts"]

  tabs -->|"tab shown"| session["trajectory session<br/>trajectory-session.ts, trajectory-load.ts"]
  session --> worker["motion + pool workers<br/>motion.js, run-driver.ts"]
  worker -->|"decoded frames, run-range"| run["PageRun + ExactRun<br/>trajectory-run.ts, exact-run.ts"]
  run -->|"DecodedCoordinates, ExactStore"| install["installPublication<br/>app/stage/run-install.ts"]
  install --> scene
  session -->|"counts, timesteps"| store["FrameStore<br/>build/trajectory/store.ts"]
  run -->|"exact blocks"| playback["Playback<br/>view/playback/model.ts"]
  store --> playback
  playback --> presenter
  loop["frame loop<br/>view/render/loop.ts"] -->|"playback.advance(seconds)"| playback
  loop --> presenter
  overlay["overlay (React)<br/>react/"] -.->|"signals"| playback
  overlay -.->|"plain calls"| tabs
```

[`main.ts`](../../web/src/main.ts) wires it in order: mount the overlay, wire picking, keys and the stage, give the frame loop its presenter
(`startFrames(() => presentFrame(presenter))`, so [`render/`](../../web/src/view/render) does not import [`stage/`](../../web/src/app/stage), [`tab/`](../../web/src/app/tab) or [`shell/`](../../web/src/app/shell)), then `startTabs`.

## Tabs and loading

A tab (`Tab` in [`web/src/app/shell/show-tab.ts`](../../web/src/app/shell/show-tab.ts)) holds its label and its `TabRuntime`
([`app/tab/tab-runtime.ts`](../../web/src/app/tab/tab-runtime.ts)). The runtime holds the tab's source ([`view/scene/source.ts`](../../web/src/view/scene/source.ts): `embedded`, `live`, `url`,
`gist`, `file`, `structure`, `page-structure` or `home`), its read, the notes already told, its panel state, the view and
selection it was left with (`FileMemory`, [`app/stage/stage.ts`](../../web/src/app/stage/stage.ts)), its config history, its trajectory session and its graph. The list of tabs
is plain data with no DOM ([`app/shell/tab-model.ts`](../../web/src/app/shell/tab-model.ts): `addTab`, `closeTab`, `chooseLeaving`,
`openTabs`, `uniqueLabel`); [`app/shell/tab-bar.ts`](../../web/src/app/shell/tab-bar.ts) draws it. The loader's `state` records the tab list, the tab on the stage
(`shown`), and the live loads, which run one after another (`liveTurn`).

A load flows `openSources` or `choose` to `showCurrent`, which does the same for every source:

1. Stop the trajectory of the tab before (`stopTrajectory`), keep the file's view and selection (`memoryOfStage`), clear
   the prompts and the message line.
2. `beginLoad` starts the progress ([`view/page/load-progress.ts`](../../web/src/view/page/load-progress.ts)): under the toolbar when the tab is already on the stage, else
   in the start card after `SHOW_AFTER_MS`.
3. `TabRuntime.open()` returns the tab's kept scene, or its held question, or starts the read (`restart()`). A live scene is read again each time.
4. For a structure, `loadStructure` ([`app/tab/structure-load.ts`](../../web/src/app/tab/structure-load.ts)) loads `compile.js`, reads the file and its sidecars, resolves
   LAMMPS types (`type-resolution.ts`), takes the config (a dropped one, else the defaults), checks budgets
   (`load-budgets.ts`) and compiles frame 1 through `compileModel` (`structure-model.ts`). A file's head is read first
   (`readHead`, [`read/structure/head.ts`](../../web/src/read/structure/head.ts)): two frames opened by the scanner make it a trajectory, whose first frame stands for the
   structure and whose rest is a `TrajectoryRequest` kept on the result.
5. `showLoaded` puts the scene on the stage (`openScene`), shows the model's panel (`TabRuntime.presentModel`), tells the load's notes
   once, and calls `startTrajectory` for a trajectory.

The read is the runtime's ([`app/tab/tab-runtime.ts`](../../web/src/app/tab/tab-runtime.ts)), a graph of its own
([`app/tab/read-graph.ts`](../../web/src/app/tab/read-graph.ts), [session.md](session.md)). A stale read (a newer one, or a closed tab) shows nothing.
`startShow` does the same for show requests: only the latest one presents.

Questions. A load that lacks an answer throws a `Needs` that carries a `NeedsInput` (`app/tab/read-input.ts`): the read node
fails with the question. A types question holds its paused read (`paused`): the node keeps it, and the card's answer
(the answers input) resumes it with the map, so the file is not read again. A format or label-elements answer sets the
answers and the read runs again from them. `askCard` (`app/shell/show-tab.ts`) draws the card ([`app/shell/home.ts`](../../web/src/app/shell/home.ts), drawn
by [`app/react/type-map-form.tsx`](../../web/src/app/react/type-map-form.tsx), `format-form.tsx`, `labels-form.tsx`). Closing the tab or
declining the card releases a held read. Saved maps apply on a later load (`type-preset-store.ts`).

Reloads. Choosing the tab again returns its kept scene. A trajectory restarts from its first frame on every show
(`startTrajectory` stops the old session first). A live tab reloads in place when the server's version changes
(`reloadLive`, [`app/shell/loader.ts`](../../web/src/app/shell/loader.ts)). The reload is a read of the shown tab, with its progress under the toolbar. The
new scene goes on the stage, and the version is stamped, only when the read succeeds and the tab is still shown. A failed
reload keeps the scene on show and leaves a note with a Retry action (`RELOAD_FAILED`); the view and selection are kept.

## Frame store and playback

The stores. `FrameStore` ([`web/src/build/trajectory/store.ts`](../../web/src/build/trajectory/store.ts), extended by `playbackFrames` in [`view/playback/model.ts`](../../web/src/view/playback/model.ts)) owns the trajectory's bookkeeping: per-frame timesteps, the count (`exact` from the index or an `estimate` while streaming), how many frames have loaded, the arrival log, `kind`, and `reading`. [`app/tab/trajectory-load.ts`](../../web/src/app/tab/trajectory-load.ts) writes it from `onRun`, `onIndex`, and `onDone`; nothing else sets its counts. Packed drawing coordinates live in `DecodedCoordinates` ([`view/draw-data/decoded-coordinates.ts`](../../web/src/view/draw-data/decoded-coordinates.ts)), which stores 16-bit `DrawingPacket`s ([`build/trajectory/drawing-frames.ts`](../../web/src/build/trajectory/drawing-frames.ts)) within a byte budget, keeps checkpoints every 16 frames when windowed through `FrameWindow` ([`build/engine/frame-window.ts`](../../web/src/build/engine/frame-window.ts)), and decodes a small LRU of `Frame`s on demand. Compiled exact geometry lives in `ExactStore` ([`view/draw-data/exact-store.ts`](../../web/src/view/draw-data/exact-store.ts)) as compact typed columns ([`exact-columns.ts`](../../web/src/view/draw-data/exact-columns.ts), [`exact-names.ts`](../../web/src/view/draw-data/exact-names.ts)).

Playback. [The playback model](../../web/src/view/playback/model.ts) owns the head, speed, smooth playback, and end
mode. Read frames set the play and seek limit. [Exact coverage](../../web/src/view/playback/exact-blocks.ts) reports
which blocks are installed and lets the page prioritize an uncovered target. The frame loop advances the playback
clock. During streaming, [the clock](../../web/src/view/playback/clock.ts) keeps the head behind the arriving frames.

Positions and records. `sampleAt` ([`app/stage/trajectory-motion.ts`](../../web/src/app/stage/trajectory-motion.ts))
can use different frames for coordinates and records. During playback, a gap in exact coverage borrows records from
the preceding exact block or the opening frame. On a seek, the presenter draws the target's positions with the
current layout before the destination layout takes over. It uses the nearest retained coordinates while an evicted
target is decoded. `drawSlots` uses the sample's coordinate frames for GPU placement and interpolation. Interpolation
stops at stepping intervals, missing coordinates, and exact revision boundaries. The readout, picking, and export
share the committed sample.

The [player bar](../../web/src/app/react/player-bar.tsx) shades the buffered range from the decoded frame count
and its stronger exact spans from the installed block coverage. The primary played fill overlays both.

How a run arrives.

1. When a trajectory opens, `RunDriver` ([`build/motion/run-driver.ts`](../../web/src/build/motion/run-driver.ts)) posts `run-opened` with frame 1's header and head frame. `PageRun` ([`app/tab/trajectory-run.ts`](../../web/src/app/tab/trajectory-run.ts)) builds `DecodedCoordinates`, `ExactRun` ([`app/tab/exact-run.ts`](../../web/src/app/tab/exact-run.ts)), and an opening 1-frame `RunPublication`, and installs it through `installPublication` ([`app/stage/run-install.ts`](../../web/src/app/stage/run-install.ts)).
2. As batches decode, `RunDriver` posts `run-frames-decoded` packets for `DecodedCoordinates` and advances `RunBatches` ([`build/motion/run-batches.ts`](../../web/src/build/motion/run-batches.ts)), which compiles exact frame ranges with a pre-roll ([`build/engine/compile-range.ts`](../../web/src/build/engine/compile-range.ts), [`restart-reach.ts`](../../web/src/build/engine/restart-reach.ts)) on compile worker lanes ([`build/motion/compile-pool.ts`](../../web/src/build/motion/compile-pool.ts)).
3. Compile workers send `run-range` pieces directly to the page over `MessagePort`s, paced by `RangeDelivery` ([`build/motion/range-delivery.ts`](../../web/src/build/motion/range-delivery.ts)) under piece and byte budgets until the page acknowledges installation.
4. `ExactRun` adopts each range into `ExactStore` and updates its `coverage` signal. [The range installer](../../web/src/view/draw-data/range-install.ts)
   runs layout work in 4 ms slices. The active layout can incorporate neighboring blocks in the same window. When
   the last frame releases a replaced block, its columns and checkpoint can leave with it.
5. When the file ends, `RunDriver` finishes the wave and posts `run-settled`, followed by `done`.

Config edits on a trajectory follow [the session's stage-input rules](session.md#what-an-edit-runs-again). A new read
keeps the previous publication on screen until the new opening arrives. A geometry edit starts a focused fragment
wave and can show a provisional publication first. A provisional publication belongs to the shown frame and carries
no exact coverage. The exact revision replaces it when ready. Moving the head away discards it.

## Drawing

What it receives. `presentFrame` ([`web/src/app/stage/presenter.ts`](../../web/src/app/stage/presenter.ts)) runs once per animation frame, before the draw
([`view/render/loop.ts`](../../web/src/view/render/loop.ts)). It fills one reused `Shown` snapshot ([`view/playback/model.ts`](../../web/src/view/playback/model.ts)): the scene on show (`loaded` in [`state.ts`](../../web/src/view/state.ts)),
`t`, `k`, `alpha`, the effective `CommittedSample` from `sampleAt`, `playing`, and `selection`. `decide`
([`view/playback/present-rules.ts`](../../web/src/view/playback/present-rules.ts), pure) turns the snapshot, the last drawn publication and sample (`drawn` in [`app/stage/committed.ts`](../../web/src/app/stage/committed.ts)), whether the controls are held (`stageQuality.held()`), and the clock into four steps; the presenter runs them. Its state is one `PresenterState`, made by [`main.ts`](../../web/src/main.ts) and passed to the frame loop.

Per frame, in this order:

| Step | What | Runs when |
|---|---|---|
| draw sample | `drawSample(publication, shown.sample)` ([`app/stage/trajectory-motion.ts`](../../web/src/app/stage/trajectory-motion.ts): `drawSlots` + `publishDrawn`) and `refreshSelection()` | a publication is installed and its reference, `CommittedSample` (`topologyRevision`, `styleRevision`, `k`, `alphaEff`), or layout visibility mask changed |
| readout | `readoutFrame.value = decision.readout` (gated 160 ms apart while playing by [`readout-gate.ts`](../../web/src/view/playback/readout-gate.ts); null for a static scene) | every tick |
| card | `describeSelection()` ([`app/stage/picking.ts`](../../web/src/app/stage/picking.ts), reading `drawn`) | `cardChanged` (counting source or `topologyRevision` changes, selection, play state, or paused frame/alpha) and not while the controls are held |
| redraw | `requestRender()` | `drawSample` ran |

The loop then draws only when the view is dirty (`takeDirty`), at a level from `stageQuality` (`full`, `moving`,
`moving-low`; [`view/render/moving-quality.ts`](../../web/src/view/render/moving-quality.ts)) that drops cost while the head or camera moves and returns to full after the
settle time.

Instancing. [The slot mesh installer](../../web/src/view/scene/slot-meshes.ts) uses instanced quads for atoms and
bond pieces. The [impostor shader](../../web/src/view/render/impostor.ts) finds the sphere or cylinder surface
per fragment, including the depth and silhouette outline. Arrows use instanced meshes. Polyhedra and clusters use
triangle meshes and edge lines, with outline shells for opaque solids. The [slot layout](../../web/src/view/draw-data/slot-layout.ts)
owns reference and visibility buffers. Each frame, `drawSlots` updates visibility, binds frame position textures,
writes box outlines, and uploads changed buffer spans.

Picking and selection. [`app/stage/picking.ts`](../../web/src/app/stage/picking.ts): a click builds on-demand CPU pick proxies for the committed sample ([`view/scene/slot-pick.ts`](../../web/src/view/scene/slot-pick.ts)), casts a ray against visible atoms, bonds, polyhedra, and clusters, and selects the hit (`select`). The selection is a live entity in a signal (`build/selection/live.ts`), found again in each drawn frame (`refreshSelection`), and drawn as extra highlight meshes copying the picked record's pieces ([`app/stage/highlight.ts`](../../web/src/app/stage/highlight.ts)). The entity survives frames, edits, and scenes; when it is not drawn the card says so.

## Overlay

[`web/src/app/react/overlay.tsx`](../../web/src/app/react/overlay.tsx) mounts the islands: `Home`, `TopBar`, `ExportArea`, `LensRow`, `PlayerBar`, `Inspector`
(the dock, with `style-panel/`), `InspectorToggle`, `SelectionCard`, `CornerButtons`. Data flows one way. Plain TypeScript owns signals
([`state.ts`](../../web/src/view/state.ts), [`view/playback/model.ts`](../../web/src/view/playback/model.ts), [`view/page/panels.ts`](../../web/src/view/page/panels.ts), [`app/shell/home.ts`](../../web/src/app/shell/home.ts), [`view/page/message.ts`](../../web/src/view/page/message.ts), `readoutFrame` in the presenter); a
component reads them through [`app/react/use-signal.ts`](../../web/src/app/react/use-signal.ts) and acts by calling a plain function in [`stage/`](../../web/src/app/stage), [`tab/`](../../web/src/app/tab) or [`shell/`](../../web/src/app/shell). The style panel's
nodes are data ([`app/react/style-panel/pane-model.ts`](../../web/src/app/react/style-panel/pane-model.ts)); its edits go to the shown tab's runtime ([`app/tab/tab-runtime.ts`](../../web/src/app/tab/tab-runtime.ts), `editShown`), which sets the config's slices in the tab's graph ([session.md](session.md))
and puts what the graph derives on the stage. Layout and behavior rules are in [docs/ui.md](../ui.md).

## Trajectory open sequence

```mermaid
sequenceDiagram
  actor U as User
  participant O as openers.ts
  participant L as loader.ts
  participant H as show-tab.ts
  participant S as structure-load.ts
  participant C as compile.js
  participant St as stage.ts / run-install.ts
  participant T as trajectory-load.ts
  participant W as motion.js (run-driver.ts)
  participant R as PageRun / ExactRun
  participant P as presenter.ts

  U->>O: drop file
  O->>L: openSources(sources)
  L->>H: showCurrent: present(tab, openRead)
  H->>H: stopTrajectory, beginLoad
  H->>S: loadStructure(source, answers, signal)
  S->>C: loadCompiler, compileStructure({structure, source, config, files, warnings})
  C-->>S: Scene
  S-->>H: Loaded {doc, model, trajectory}
  H->>St: openScene(doc)
  H->>T: startTrajectory(runtime, request, {showPublication: installPublication, open})
  T->>W: openTrajectory({file, context, head, setup, read}, handlers)
  W-->>R: run-opened (header, head, translation)
  R->>St: installPublication(opening)
  par streaming decode and range compile
    W-->>R: run-frames-decoded (DrawingPacket)
    R->>T: installTimesteps, showStreaming, worker.installed
  and compile pool lanes
    W-->>R: run-range (over MessagePort, paced by RangeDelivery)
    R->>R: ExactStore.adopt, SlotLayout.build (RangeInstaller)
    R->>St: installPublication(publication)
  end
  W-->>T: index (exact count)
  W-->>R: run-settled
  W-->>T: done
  loop each animation frame
    P->>P: presentFrame -> drawSample, readout, describeSelection
  end
```

## Status

Built: phase 3 (tab session, config history, read graph, live reload), phase 4 (unified engine compile, scene schema v6, GPU placement, page-side paint restyling), and the window/fragment trajectory pipeline (coordinate windows, fragments with pre-roll, per-frame exact blocks, compact column store, paced delivery, and focused edits). Still open: revisions as keys in `build/derived/nodes.ts` (large values still enter keys by identity through `by()`).

## See also

- [session.md](session.md): who owns a tab's state, and what an edit runs again.
- [architecture.md](../architecture.md): the layer table and where a change goes.
- [ui.md](../ui.md): the UI rules of each panel.
- [read.md](read.md): the read that feeds the run. [engine README](../../web/src/build/engine/README.md): the unified structure and range compile.
- [data-model.md](data-model.md): the frames and scene the page holds. [cascade.md](cascade.md): the rules behind the style panel's edits.
- [testing.md](../testing.md): how the page is tested.
- [stage](../../web/src/app/stage/README.md), [tab](../../web/src/app/tab/README.md) and [shell](../../web/src/app/shell/README.md) READMEs, [trajectory README](../../web/src/build/trajectory/README.md): the areas' own maps.

## References

- [data-model-transition.md](../plans/data-model-transition.md): the transition; its phase 3 plans the tab session, revisions and the resumable read, and its phase 4 one compile and the scene contract.
- [motion.md](../plans/motion.md): the record of the trajectory playback and bake design.
