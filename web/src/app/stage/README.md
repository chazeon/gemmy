# stage/: what draws the shown tab

Layer 8. The canvas's state and the page's input on it: mounting scenes, the stage's pointer, picking and the
selection highlight, the presenter (the one sink of what a trajectory shows), the readout's state, the views and the
pivot, the view address and the Copy link note. It reads the shown tab through the run publication the tab pushes
(`run-install.ts`); it never imports the tab's session. React (`web/src/app/react/`, layer 12) reads this state through signals
and calls plain functions here. For the whole page see `web/README.md`; for the rules of every panel see `docs/ui.md`
(its contents list names each panel's section).

## Owns

- **The stage.** `stage.ts` (mounting scenes, `swapScene`, `updateScene`, `memoryOfStage`), `views.ts`, `pivot.ts`,
  `picking.ts`, `highlight.ts`, `click.ts`, `committed.ts`.
- **The shown run.** `run-install.ts` (`installPublication`): the tab pushes a run publication; a delta refreshes the slots
  in place, a new read reframes the camera from the new bounds, anything else swaps the scene. `committed.ts` publishes what is
  drawn.
- **A trajectory on the stage.** `presenter.ts` (the one sink of what a trajectory shows), `trajectory-motion.ts` (the
  scene's motion). See `web/src/build/trajectory/README.md`.
- **Readout and address.** `readout.ts`, `readout-center.ts`, `share.ts` (the view address, written about 200 ms after the
  camera and the selection stop changing), `copy-link-note.ts` (the note Copy link leaves).
- **The selection.** A live entity (`build/selection/live.ts`: collection, entity, instance), found again in each drawn frame
  by `picking.ts` and `selection-sample.ts` (which also samples the selected record's readout scene from the committed store);
  `highlight.ts` lights its pieces; `committed.ts` publishes the sample the last frame drew (the exports' input);
  `view/scene/scene-text.ts` keeps the exact text of a loaded scene. The address (`sel=`, format frozen) is
  `build/selection/address.ts`.

## Rules

- **UI rules live in `docs/ui.md`.** Read the section for your panel first; a change of rule edits that file first.
- **Signals are the source of truth** (`@preact/signals-core`). A module-level signal has one writer; other modules read
  it or call the owner. No flag that guesses who changed a signal. A component acts by calling a plain function here.
- **Plain TypeScript does not look up a React element by id.** When a DOM step must wait for React, set a request signal
  that the component takes (`inspector`'s `focus` field in `view/page/panels.ts`, set by `revealFolder`).
- **One index space per atom set:** the file index is the atom's index everywhere (the file index is preserved in the
  structure and every frame; an atom far on frame 1 has no compile site, and one that becomes far later is excluded
  from pair search on the affected frames), and the point id and ref are converted in one module
  (`read/structure/atom-identity.ts`), not at each use.
- The look of a control follows `docs/ui.md` "Principles" and "Accent" (stock shadcn/ui, neutral palette, one focus
  ring, one popup at a time). Measure layout changes in the real DOM at 1280 x 800 and 393 x 852.
- Tests find elements by `data-testid`, not by visible copy, row order or Tweakpane's classes.

## Tests

- The `stage` area in [`tests/areas.toml`](../../../../tests/areas.toml) lists its files: the Vitest tests in `web/test/stage/`
  (`cell-share.test.ts`, `click.test.ts`, `presenter-rules.test.ts`, `readout.test.ts`, `selection-sample.test.ts`) and the Playwright spec `web/e2e/keep-centered.spec.ts`.
  `scripts/check.sh --affected` reads that map; a new test file needs a row there or its folder's glob.

## Twin

None. The viewer's UI has no Python counterpart.
