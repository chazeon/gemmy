# Graph

A tab's static state and run inputs are a graph of derived values. Inputs are what the user or the file gives; every other node is computed from named parents, and recomputed only when a parent changes. Graph nodes discard aborted jobs through `job.signal`. The trajectory run itself lives outside the graph in `PageRun`/`ExactRun` (`app/tab/trajectory-run.ts`, `exact-run.ts`) and the motion worker's `RunDriver` (`build/motion/run-driver.ts`), which use stage-input digests and sequence numbered revisions. Tab presentation also checks the show generation (`startShow`).

## Why

Release 1's audit fixes and phase 3's first steps kept rebuilding the same mechanism by hand: per-result version
counters (`configVersion`, `pairsVersion`, `wholeRun`), job generations and stale-result checks, "inputs unchanged, reuse
the result" checks (`sameBakeRules`, `sameExceptTuning`, `sameFrames`, `cellKey`, `wanderKey`), status flags (`owed`,
`arrived`), an edit classifier, and read and compile machines that duplicated the runtime's state. About a quarter of
release 1's audit fixes were derived state with no single owner. This page names the mechanism once.

## Shape

```mermaid
flowchart LR
  source[(source)] --> structure["structure (read graph)"]
  answers[(answers:<br/>format, type map,<br/>label elements)] --> structure

  authored[(authored config)] --> config
  structIn[(structure)] --> config
  structIn --> neighbors
  structIn --> firstFrame
  structIn --> runInputs
  config --> neighbors
  config --> readKey
  config --> firstFrame
  ids[(rule ids)] --> runInputs
  neighbors --> firstFrame["firstFrame<br/>(frame-1 compile)"]
  config --> runInputs
  readKey -.->|"restartRead"| run["trajectory run<br/>(PageRun / RunDriver)"]
  runInputs -.->|"PageRun.edit"| run
```

The config stays one document for the user, export and undo. The graph sets the authored config and `ids` (`RuleIds`) in one batch. Its nodes project the inputs they read (`build/derived/nodes.ts`). `firstFrame` compiles frame 1 for static structures (and as the failure fallback for trajectories); once a trajectory has an installed publication, `TabRuntime.apply` unsubscribes from `firstFrame` (`stopPresenting`). `readKey` triggers `restartRead` when resolved periodic axes or `input.convention` change, and `runInputs` feeds every config change into `PageRun.edit`, which applies visibility masks in place, restyles `ExactStore` blocks on the page for paint edits, or sends `run-edit` to the motion worker's `RunDriver`. Detection settings feed only the Detect action.

## Three layers

| Layer | Holds | Imports |
|---|---|---|
| **Spec** | the nodes: name, parents, key, run, equal; plain data and pure functions | no reactive library, no DOM |
| **Port** | `Graph`: `set(input, value)`, `batch(update)`, `read(node)`, `subscribe(node, fn)`, `dispose()` | the spec's types |
| **Engine** | evaluates a spec behind the port | `SignalsEngine` imports `@preact/signals-core`; nothing else in `graph/` does |

The engine is `web/src/core/graph/`, at layer 0 beside `lib`: it imports nothing above layer 0. The tab's nodes, their config projections and the compiler effects they take from outside (`compileStructure`, `neighborSource`, `runFiles`) are `web/src/build/derived/`, at layer 5, and the engine runs them. Nothing in `graph/` names a node.

Consumers (the presenter, the panel, the prompt card, export) call the port only. Engines:
- `SignalsEngine`, the page's: inputs are signals, sync nodes are `computed`, async nodes are a thin wrapper (below).
- `ReferenceEngine`: a plain pull evaluator with a deterministic scheduler; the test-only oracle in
  `web/test/support/reference-engine.ts`.
- A remote engine later (server holds the graph; the client subscribes): possible because of the spec rules below.

```ts
interface NodeDef<P extends readonly NodeRef[], K, T> {
  name: string;
  parents: P;
  key: (parents: ValuesOf<P>) => K;
  run: (key: K, job: Job<T>, previous?: Kept) => T | Promise<T>;
  equal?: (a: T, b: T) => boolean;          // early cutoff: an equal result leaves children valid
  where?: "anywhere" | "client";            // drawn instances and the view are client only
}

type Result<T> =
  | { status: "pending"; growing?: Growing<T>; stale?: T }   // partial output so far; the last ready value
  | { status: "ready"; value: T }
  | { status: "failed"; reason: Failure };        // Failure includes { needs: "types" | "format" | "label-elements" }

interface Job<T> {
  signal: AbortSignal;                      // aborted when the key changes or the graph is disposed
  grow(partial: Growing<T>): void;          // publish partial output (frames so far)
  keep(state: Kept): void;                  // resumable state for the next run (a held paused read)
}
```

`node` and `asyncNode` accept a `NodeDef<P, K, T>`, with optional `equal`, `partial`, `resume` and `where`, and return a `NodeSpec<T, K>`.

## Evaluation

- **Revisions.** Every input value carries a `Rev`: a numeric counter. A node's key is built from its parents'
  revisions and values, so it means the same thing in another process.
- **Pull.** The frame loop reads the stage and playback state; only what is read is computed. A tab that is not shown has no live engine: its
  graph is disposed on leave (aborting its jobs) and rebuilt on show.
- **Async nodes.** The key is a `computed`; when it changes, the running job's `AbortController` is aborted and a new run starts. An aborted run cannot write: `grow` and its resolution check `signal.aborted`. On the page, `app/tab/read-graph.ts` uses `asyncNode` for `structure` (passing `job.signal` to the source reader). Tab presentation still checks the show generation (`startShow`).
- **Early cutoff.** A recompute that yields an `equal` value does not touch its children: a normalization edit that leaves resolved periodic axes unchanged leaves `neighbors` valid, and one that changes `types` or `labels.elements` without moving `periodic` or `convention` leaves `readKey` equal.
- **Partial output.** `grow` publishes `(watermark, value)` immediately to `partial: true` children (`core/graph/run.ts`). The core supports and tests it, though no current page node calls `grow`: streaming trajectory fragments are delivered directly from `RunDriver`/`RunBatches` to `ExactRun`/`ExactStore`.
- **Resume.** A run may `keep` state; the next run of the same node receives it as `previous` and resumes when only an
  answer changed (a types answer resumes the held `PausedRead`), else releases it.
- **Failure.** A failed parent blocks its children (`pending` without a run). A question is a failure with a reason;
  answering sets the `answers` input.

## Choices made in the core (G1, 2026-12-03)

- Sync or async is declared by the helper (`node()`, `asyncNode()`), since a returned Promise cannot be known before a run.
- Resume is the node's own `resume(previousKey, nextKey)`: true hands the kept state to the next run as `previous`,
  false releases it.
- A pending parent holds its child's key and any running job: if the parent settles to an equal value the child is not
  touched (early cutoff through async nodes); a failed parent aborts the child, which reads pending.
- A child sees a parent's partial output only when it declares `partial: true`; it re-keys at each watermark.
- A thrown `Needs(need, question)` inside `run` becomes a failure `{ needs, question }`; any other throw becomes `{ error }`.
- Early cutoff applies when a run settles: an equal value keeps the last ready result.
- A pending result carries `stale`, the node's last ready value, so a consumer keeps drawing it while a new value is computed; a failed result carries none. (For trajectories, `ExactRun` holds per-frame coverage outside the graph and keeps previously compiled blocks on screen while a new revision's focused fragment wave replaces them block by block.)
- `Rev` is a counter for now; a content hash comes with a remote engine.
- The shared run logic (gathering parents, settling, the job) is in `core/graph/run.ts`, used by both engines.

## Rules for the spec

1. Keys are values built from revisions, never object identity.
2. Results are serializable: plain data and typed arrays.
3. `run` takes its effects (workers, fetch, decoders) as captured arguments, never by import.
   `trajectoryNodes(effects, initial)` receives them explicitly.
4. `Job` is the whole async contract: `signal`, `grow`, `keep`.
5. Partial output is (watermark, value) revisions.
6. A node says where it may run.

Enforced by a conformance suite run against every engine (abort on key change, a late result dropped, early cutoff,
grow order, keep and resume, dispose, a failed parent blocking children) and by a boundary test over `graph/`: only
`signals-engine.ts` imports `@preact/signals-core`.

## What it replaces

| Today | In the graph |
|---|---|
| `classifyEdit` and the edit-class table | node input projections and trajectory stage digests in `build/engine/restart-reach.ts` |
| `configVersion`, `pairsVersion`, `wholeRun`, the read's generation | input revisions |
| job generations, `isCurrent`, `assertCurrent`, stale checks | abort in the async node |
| `sameBakeRules`, `sameExceptTuning`, `sameFrames`, `cellKey`, `wanderKey` | `equal` early cutoff |
| `owed`, `arrived`, `bakedRules`, retune/rebake decisions | numbered `configRevision`/`styleRevision` and per-frame exact coverage in `PageRun`/`ExactRun` and `RunDriver` |
| the read machine, the compile machine and their types | node status |
| the per-tab copies in `TabRuntime`, `sceneRecompiled`'s branches | one graph per tab; `config.set` |

Kept outside the graph: the playback machine (time and user intent, not derived data), the scanners (the read's hot
path), and the config history (undo sets the config input).

## Libraries

The synchronous half (dependency tracking, glitch-free recomputation, early cutoff, dispose) is `@preact/signals-core`,
already in the page. The asynchronous half (cancellation, partial output, resume together) is hand-rolled, about 150
lines in `SignalsEngine`, because no library offers the three without a second state system (Jotai's async atoms abort
but have neither partial output nor resume; RxJS streams and cancels but is push-based and a large dependency; TanStack
Query is a fetch cache; Effect-TS is a whole runtime). XState is not used: the machines it would hold become node
status, and the two machines that stay are tiny or on a hot path.

## Status

Decided by the owner on 2026-12-03, with the page held at 35,000 to 40,000 production lines. The plan and its steps are
in [phase-3-contract.md](../plans/phase-3-contract.md) §5.

- G1 (the core), G2 (the trajectory nodes), G3 (the trajectory path runs on the graph) and G4 (the read) are built.
  A tab's read is a graph of its own (`app/tab/read-graph.ts`; the source and the answers are inputs, `structure` is an async node),
  a question is a thrown `Needs` that carries what the card draws (the failure is `{ needs, question }`), and a types
  question's `PausedRead` is the run's kept state, resumed when only the types answer changed. the read machine and
  its types are deleted, and `ReferenceEngine` moved to `web/test/support/` (only tests use it). The read graph is separate
  from the trajectory graph because a hidden tab keeps its question (the trajectory graph is disposed on leave); the head
  read has its own inputs. Resolved periodic axes and the input convention key the trajectory frame read.
- G3 and phase 4/window updates: a tab's runtime holds one `SignalsEngine` graph, built when a structure is shown and disposed when the tab is left ([session.md](session.md)). An edit sets the authored config and `ids` (`RuleIds`) in one batch, and the page reads `firstFrame`, `config`, `readKey`, and `runInputs` through the port. Compile warnings ride on `firstFrame`'s result. A `readKey` change restarts the trajectory read (`restartRead` in `app/tab/trajectory-load.ts`), keeping the old publication on show until the new read opens. Trajectory execution itself moved out of the graph into `PageRun`/`ExactRun` and the motion worker's `RunDriver`, using resolved stage digests to distinguish page-side restyles from worker compilation. Visibility masks use their own inputs.

Still open: keys hold large values by identity through `by()` thunks. Revising those values would let keys carry the revision alone.

## See also

- [session.md](session.md): the tab, its runtime, and what an edit runs again.
- [cascade.md](cascade.md): why the config splits into these slices.
- [data-model.md](data-model.md): the types the nodes carry.

## References

- Prior art: build systems (Shake's rules and early cutoff; Snakemake's rules and triggers), incremental compilers
  (Salsa's revisions and durability), spreadsheets.
- [audit-recent-819bb3d7.md and the release-1 fix analysis] in the side-session notes (2026-12-03): the hand-rolled
  mechanisms this page replaces.
