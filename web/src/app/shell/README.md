# shell/: the page shell: loading, the tab list, keys and export

Layer 10, the top of the page's own code. What puts tabs on the page and what the page does around them: loading and presenting
each tab (`show-tab.ts`), the tab list (`loader.ts`), the start screen's state, the keyboard, export, the serve page's live
status and capture mode's facade. It opens, closes and wires the tabs (`tab/`) and draws nothing: React (`web/src/app/react/`,
layer 12) draws the bar, the start screen and the menus from the signals here. For the whole page see `web/README.md`;
for the rules of every panel see `docs/ui.md` (its contents list names each panel's section).

## Owns

- **Loading and tabs.** `loader.ts` (the tab list: the live reloads, choosing and closing a tab, `startTabs`, `openSources`),
  `show-tab.ts` (loading and presenting one tab: its source's load, its progress, the stage and its notes),
  `tab-model.ts` (the tab list as plain data), `tab-bar.ts`, `open-files.ts`, `openers.ts` (the file openers),
  `cell-box.ts` (the unit cell's box across loads), `load-note.ts` (the note a load shows once: its warnings and a saved
  type map with its Undo).
- **The start screen and help.** `home.ts` (the start screen's state: the card's error, the examples gallery, what an
  address typed in the Open card means), `help.ts`.
- **Keys and export.** `keyboard.ts`, `history-keys.ts` (the undo and redo keys), `export.ts` (the exports the Export
  menu starts), `capture-api.ts` (the `window.gemmy` facade of capture mode; the capture mode itself is
  `web/src/view/page/capture.ts`).
- **The serve page.** `live.ts` (`gemmy serve`'s status events, the follow note, the new versions that reload the live tab).
- **Test hooks (in e2e).** `web/e2e/support/viewer-hooks.ts` holds the `window.__gemmy*` hooks the browser tests drive the
  page through; only the browser test entry (`web/e2e/viewer.ts`) installs them, and only when the test sets
  `window.__gemmyTest` before load.

## Rules

- **UI rules live in `docs/ui.md`.** Read the section for your panel first; a change of rule edits that file first.
- **Plain TypeScript does not look up a React element by id.** When a DOM step must wait for React, set a request signal
  that the component takes (the address box's focus in `home.ts`).
- **The shell calls down.** A tab's read and session belong to the tab; the shell starts, stops and closes them through the
  tab's functions and never reads their internals.
- **Test-only hooks exist only when the test sets the flag before load.**
- **Only the Tweakpane files import Tweakpane** (`tests/always/test_ts_boundaries.py`); the shell has none.

## Tests

- The `shell` area in [`tests/areas.toml`](../../../../tests/areas.toml) lists its files: the Vitest tests in `web/test/shell/`
  (`history-keys.test.ts`, `live-reload.test.ts`, `scene-home.test.ts`, `tab-close.test.ts`) and the Playwright specs
  `web/e2e/binary.spec.ts`, `format.spec.ts`, `load-progress.spec.ts`, `pdb.spec.ts` and `trace.spec.ts`.
  `scripts/check.sh --affected` reads that map; a new test file needs a row there or its folder's glob.
- The pure parts of `stage/`, `tab/` and `shell/` are Vitest tests in `web/test/stage/`, `web/test/tab/` and
  `web/test/shell/`.
- Headless Chrome (`scripts/check.sh --browser`): the specs listed under `e2e` for the `shell` and `stage` areas.

## Twin

None. The viewer's UI has no Python counterpart. The style panel's config edits mirror the config schema, which is
held equal by `tests/config/test_ts_config_edit.py`; see `web/src/build/compile/README.md`.
