# tab/: one tab and what it owns

Layer 9. One open view: its source, its read, its panel state, its view, selection and config history, its trajectory
session and its graph. The tab reads through a graph of its own (`read-graph.ts`; the source and the answers are inputs,
`structure` is the async node), asks its questions (`read-input.ts`), and shows its run on the stage by pushing a
run publication (`app/stage/run-install.ts`). It imports the stage and the layers below, never the shell (layer 10), which opens,
closes and wires the tabs. For the whole page see `web/README.md`; for the rules of every panel see `docs/ui.md`.

## Owns

- **A tab's runtime and read.** `tab-runtime.ts` (`TabRuntime`, `editShown`, `undoShown`, `redoShown`: a tab's source, read,
  panel state, view, selection, config history, trajectory session and graph), `read-graph.ts` (a tab's read as a graph:
  `TabRead`), `read-input.ts` (`NeedsInput`, the questions a read asks), `load-budgets.ts`.
- **The scheme this browser remembers.** `color-scheme.ts` seeds a new tab's `[scheme]` table only.
- **A structure tab.** `structure-load.ts` (`loadStructure`), `structure-model.ts`, `type-resolution.ts`.
- **The format, type and label cards.** `type-presets.ts`, `type-presets-file.ts`, `type-preset-store.ts` (the saved type
  maps and their presets, auto-applied on unique informative signatures).
- **A trajectory.** `trajectory-load.ts` (starts and restarts the read), `trajectory-session.ts` (the trajectory on show: its
  read state, its worker and its run), `trajectory-effects.ts` (what the tab's graph takes from the page: the compiler),
  `trajectory-request.ts` (a dropped trajectory's read request), `trajectory-run.ts` (the page's side of the run: its edits,
  revisions and publications), `exact-run.ts` (exact frame coverage across revisions and incremental layout installs),
  `paint-edit.ts` (applying changed paint fields onto retained geometry revisions). See `web/src/build/trajectory/README.md`.
- **Panels and picking.** `panel-state.ts` (one state per tab: folds, drafts, the atoms filter), `style-pick.ts` (the style
  the dock picked, read from the stage's selection).

## Rules

- **A load is a read of the tab's read graph** (`read-graph.ts`, `tab-runtime.ts`). Stopping the read (a restart, a declined
  question, a close) aborts its run, and an aborted run cannot write, so a closed tab shows nothing.
- **Panel state belongs to its tab.** A fold, an unsent draft and the atoms filter are kept per tab (`docs/ui.md`, "Panel
  state belongs to its tab"). Closing a tab drops its state.
- **Each tab's trajectory is its own.** Stopping one tab's trajectory ends its worker only.
- **Exact blocks and edit previews have separate lifetimes.** `ExactRun` owns installed coverage and the active
  layout window. `PageRun` can show a provisional publication for the head while the edited block compiles. Moving
  away drops that preview. Exact blocks replace old coverage incrementally.
- **One owner per piece of state.** The tab's signals have one writer; the stage reads what the tab pushes (`installPublication`
  in `app/stage/run-install.ts`) and never calls into the session.

## Tests

- The `tab` area in [`tests/areas.toml`](../../../../tests/areas.toml) lists its files: the Vitest tests in `web/test/tab/`
  (`exact-ranges.test.ts`, `load-files.test.ts`, `panel-state.test.ts`, `tab-edit.test.ts`, `tab-read.test.ts`,
  `tab-runtime.test.ts`, `trajectory-load.test.ts`, `trajectory-run.test.ts`, `trajectory-tabs.test.ts`,
  `type-presets.test.ts`, `viewer-load.test.ts`). `scripts/check.sh --affected` reads that map; a new test file needs a
  row there or its folder's glob.

## Twin

None. The viewer's UI has no Python counterpart.
