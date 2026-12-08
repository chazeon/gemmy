# Session

Who owns a tab's state, and what an edit or a finished job runs again. One tab is one session; nothing about a tab lives
anywhere else. What is derived from the config and the file is a graph ([graph.md](graph.md)); this page is who holds
the graph and what feeds it.

## Ownership

```mermaid
flowchart TD
  page["page<br/>(loader: the tab list, the shown tab)"] --> tab1["tab"]
  page --> tab2["tab"]
  tab1 --> runtime["TabRuntime<br/>app/tab/tab-runtime.ts (layer 9)"]
  runtime --> read["the read: its own graph<br/>(structure node; held question)"]
  runtime --> tabGraph["one graph per tab on show<br/>(SignalsEngine + derived nodes)"]
  runtime --> trajectory["trajectory session<br/>(worker, PageRun, ExactRun)"]
  runtime --> panel["panel state,<br/>config history (undo)"]
  tabGraph -->|"readKey, runInputs"| trajectory
  tabGraph -->|"firstFrame (static)"| stage["the stage<br/>(show / installPublication)"]
  trajectory -->|"RunPublication"| stage
```

- **The tab runtime** holds the tab's source, the cards' answers, its read ([`app/tab/read-graph.ts`](../../web/src/app/tab/read-graph.ts)),
  its panel state and config history, its trajectory session, and its graph. Its view and selection are still page values
  saved per tab in its `FileMemory` (see "Page state and tab state").
- **The read** is a graph of its own (`TabRead`): the inputs are the tab's source and the answers, and one async node,
  `structure`, runs the page's reader. A question is a thrown `Needs` that carries the question the card draws, so the
  node fails with `{ needs, question }`; for a types question, `job.keep` stores a resume function for the `PausedRead` and a release callback that cancels it. Setting the
  answers input re-keys the node: when only the types answer changed (`resume`) the next run gets the held read and
  finishes it (the file is not read again), otherwise the held read is released and the read runs again from the answers.
  The graph lives as long as one read of the tab, not only while the tab is shown, so a hidden tab keeps its question.
  A restart, a declined question and a close stop it (`stop` aborts the run and releases the held read); a stale answer
  (a question that is not the one asked now) does nothing. The card is drawn from the failed result of the shown tab.
- **The graph** is built when a structure is shown (`presentModel`) and disposed when the tab is left (`leave`). All of its nodes are synchronous (`build/derived/nodes.ts`). Showing the tab builds it again from the config as the user left it; the scene it was last compiled from is handed back without a second compile (`app/tab/trajectory-effects.ts`). While an exact trajectory publication is active, `TabRuntime.apply` unsubscribes from `firstFrame` (`stopPresenting`) so edits do not recompile the static head; `failTrajectory` calls `resumePresenting` to fall back to frame 1. A tab that is left stops presenting and stops its trajectory at once, and its graph is disposed when the next tab's scene is shown (`leave`).
- **The trajectory session** ([`app/tab/trajectory-session.ts`](../../web/src/app/tab/trajectory-session.ts)) holds what is not derived: the `TrajectoryRequest` and `ReadContext`, the read progress, the motion worker (`MotionHandle`), the page's `PageRun` (owning `DecodedCoordinates` and `ExactRun`/`ExactStore`), any superseded worker during a read restart, the `shown` `RunPublication`, and its subscriptions to `playback.drawTime`, `nodes.readKey`, and `nodes.runInputs`. A tab's worker ends with its session and with no other.
- **The page** keeps the list of tabs and which one is shown; closing a tab disposes its graph and drops its panel state.

## Page state and tab state

There is one page and one canvas, showing one tab at a time. State belongs to one or the other:

| Owner | State | Where |
|---|---|---|
| **Page** | the stage's drawn scene (meshes, pick targets) | `loaded`, `state.ts` |
| **Page** | the camera rig, lens, projection, fit | `state.ts`, `camera/` |
| **Page** | the Show toggles, outlines, outline scale | `state.ts`, `page/` |
| **Page** | theme, capture mode, layout | `page/` |
| **Page** | the message line (its clock and timer), the load progress | `view/page/message.ts`, `view/page/load-progress.ts` |
| **Page** | keyboard, fly and pointer input in progress | `app/shell/keyboard.ts`, `view/camera/fly.ts`, `app/stage/pivot.ts` |
| **Page** | scratch buffers reused by drawing | `draw-data/`, `engine/` |
| **Tab** | source, answers, the read graph, the trajectory session and graph | `TabRuntime` |
| **Tab** | config and its history, panel state | `TabRuntime`, `app/tab/panel-state.ts` |
| **Tab, saved on leave and restored on show** | selection (its key) and the camera view (where the camera looked) | `runtime.memory`: saved by `memoryOfStage`, restored by `openScene` (`app/stage/stage.ts`) |
| **Page pointer to the shown tab** | the shown structure model | `activeModel`, `app/tab/structure-model.ts`, set when a tab is shown |
| **Reset on show, by design** | the play head and playback state | `view/playback/model.ts`; a revisited tab restarts at frame 1 (phase 3 contract, decision 6) |

The rule: page state is a single value read wherever it is needed, and that is correct (one stage, one canvas, one
camera rig). Tab state that outlives a tab switch lives in the tab's runtime: it is saved at one moment (leaving the
tab) and restored at one moment (showing it), through one function pair, and no other module keeps a per-tab copy. The
page may hold a pointer to the shown tab's state; that is how it reads it. The live selection and camera stay page
values while a tab is shown: the camera is one rig, and a tab's view is the snapshot of where it looked.

Release 1's tab bugs (a choice undone on revisit, state leaking between tabs) came from per-tab facts kept in several
modules and changed by whoever touched them last; the rule rules that out. The code at e825103e meets it. Counting shared
mutable bindings does not measure it: most of them are page state.

## What an edit runs again

The config is one document for the user, export, and undo. `TabRuntime.edit` updates the panel and sets the authored
config and rule IDs in one graph batch. The static frame node reads its own projected config. For a trajectory,
`PageRun.edit` compares canonical digests of the resolved stage inputs, replacing the old field-to-edit-class table.
Each digest includes the stage's own input projection and those of the stages it reads. See the
[engine README](../../web/src/build/engine/README.md#stage-inputs-and-checkpoints).

| What changed | What runs |
|---|---|
| Visibility or coverage inputs | The page updates masks on the installed layout. |
| Only the look digest | The page repaints installed columns from their style facts. |
| Geometry stage inputs | The worker starts a new exact revision, prioritizes the shown frame, and replaces blocks as they arrive. A provisional frame can show first. |
| Read key, from resolved periodic axes or input convention | The session restarts the read and keeps the previous publication on screen until the new opening arrives. |

The preview can keep compatible image placement, bond and cluster holds, and hulls from rules the edit left alone.
For example, a polyhedron cutoff edit changes link decisions and their dependents. Bonds and images retain their holds
when their projected inputs still match, including a widening of the shared search that leaves site eligibility intact.

## What the page reads from the graph

- `firstFrame`: the frame-1 compile (`scene` and `warnings`). For a static structure it is put on the stage; for a trajectory it is the fallback if the read fails (`failTrajectory`), and `TabRuntime.apply` unsubscribes once a run publication is installed.
- `runInputs`: `{ config, labels, vectors, ids }`. Read when opening a trajectory read (`runInputsOf`), and subscribed to by `trajectory-load.ts` to feed `PageRun.edit` on each config change.
- `config`: the resolved config (`ResolvedConfig`), read by `resolvedConfigOf` for `normalizationChoices` when starting or restarting a read.
- `readKey`: `{ periodic, convention }`. Subscribed to by `trajectory-load.ts`; when it changes, `restartRead` reads the file again.
- Trajectory paint edits restyle `ExactStore` blocks directly (`applyPaint` and `view/draw-data/range-paint.ts`). Static structures recompile `firstFrame` for paint.

## Effects the page gives the graph

The nodes call `app/tab/trajectory-effects.ts` (`TrajectoryEffects` in [`build/derived/effects.ts`](../../web/src/build/derived/effects.ts)), never the compiler or motion client directly. `pageEffects` supplies three functions backed by `model.compiler`: `neighborSource`, `compileStructure`, and `runFiles` (reading label and displacement sidecars for the run). When `periodic` or the `shape` config matches what `model` already compiled, `pageEffects` returns the existing `model.neighbors` or `model.compiled` without recompiling. The motion worker is outside the graph: `app/tab/trajectory-load.ts` and `build/motion/run-driver.ts` own the run, and the graph only derives `readKey` and `runInputs` for it.

## Status

Built: phase 3's steps P3-0 to P3-11, graph steps G1 to G4 ([phase-3-contract.md](../plans/phase-3-contract.md) §4 and §5), phase 4's unified run and session rule IDs, and the window/fragment trajectory pipeline. The tab runtime holds one `SignalsEngine` graph for the authored config, `firstFrame`, `readKey`, and `runInputs`; the read is its own graph (`app/tab/read-graph.ts`), with a types question keeping its `PausedRead` for resume. Trajectory execution moved out of the graph into `PageRun`/`ExactRun` and the motion worker's `RunDriver`, where stage digests distinguish page-side paint restyles from focused worker fragment waves. Visibility stays a page-side mask. Panel state per tab, `ConfigHistory` with stable rule IDs (`build/session/config-history.ts`, `rule-ids.ts`), the presenter's single state object, and in-place live reload with Retry are built.

## See also

- [graph.md](graph.md): the nodes, their keys and the engines.
- [presenter.md](presenter.md): the page's components, tabs and loading, the frame store.
- [cascade.md](cascade.md): geometry and style rules, and why a look is paint.
- [engine README](../../web/src/build/engine/README.md): the unified structure and run compile.
- [docs/ui.md](../ui.md): "Panel state belongs to its tab", "Selection in the address".

## References

- [data-model-end-state.md](../plans/data-model-end-state.md) §7: the earlier target this page replaces.
- [phase-3-contract.md](../plans/phase-3-contract.md): the audit's findings and the decisions of 2026-12-03.
