// What the global setup leaves for the tests and the global teardown: the run's output folder, the server, the pages the
// setup built (by their old names from the old tests/test_browser.py (deleted, git history)) and the drop files. The setup writes RUN_STATE; the tests
// read it through the helpers below (docs/plans/release-2.md D8).
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

const WEB = path.resolve(__dirname, "..");

// The pages the setup builds. `path` is under the server's base URL; `card` is the example a page opens from its start
// screen (null when the page opens on its scene); `scenario` names what the page's test runs on it.
export const PAGES = {
  "view-stishovite": { path: "/view-stishovite.html?open=1", card: null, scenario: "view" },
  "site-front": { path: "/site/index.html", card: "stishovite", scenario: "view" },
  "site-drop": { path: "/site/index.html", card: "stishovite", scenario: "drops" },
  "site-panel": { path: "/site/index.html", card: "stishovite", scenario: "panel" },
  "view-drop": { path: "/view-stishovite.html?open=1", card: null, scenario: "alert" },
  "view-closed": { path: "/view-stishovite.html", card: null, scenario: "closed" },
  "site-example": { path: "/site/index.html", card: "stishovite", scenario: "structure" },
} as const;

export type PageName = keyof typeof PAGES;

export interface RunState {
  // The watched folder at the start of the run: file name -> modification time (ms).
  downloads: Record<string, number>;
  // The run's output folder, which the server serves, and the server's port and base URL.
  root: string;
  port: number;
  base: string;
  // The hosted site of the committed nacl example, with its drop folder (the scheme and smoke tests use it).
  site: string;
  // Each drop file: its path inside the drop folder (for example "c60/POSCAR") -> its absolute path on disk.
  drops: Record<string, string>;
}

// The folder a run must not write to: ~/Downloads, or GEMMY_WATCH_DOWNLOADS (a temporary folder, for the proof that the
// guard fails a run that writes there).
export function watchedFolder(): string {
  const named = process.env.GEMMY_WATCH_DOWNLOADS;
  return named !== undefined && named !== "" ? named : path.join(homedir(), "Downloads");
}

// Everything a run writes lives in this folder (under Playwright's output folder, test-results/). Two runs at once (the
// timing and default projects in scripts/check.sh) each name their own with GEMMY_E2E_RUN_DIR.
export function runDir(): string {
  const named = process.env.GEMMY_E2E_RUN_DIR;
  return named !== undefined && named !== "" ? named : path.join(WEB, "test-results", "e2e-run");
}

export const RUN_STATE = path.join(runDir(), "state.json");

function state(): RunState {
  if (!existsSync(RUN_STATE)) throw new Error(`no run state at ${RUN_STATE}: the global setup did not run`);
  return JSON.parse(readFileSync(RUN_STATE, "utf8")) as RunState;
}

// The address of a page the setup built, by its old name.
export function pageUrl(name: PageName): string {
  return new URL(PAGES[name].path, state().base).href;
}

// The absolute path of a drop file, by its path inside the drop folder (for example "POSCAR" or "c60/POSCAR").
export function dropPath(name: string): string {
  const found = state().drops[name];
  if (found === undefined) throw new Error(`no drop file named ${name}`);
  return found;
}

// The address of the nacl site (the scheme tests drop their files on it, the smoke test opens its scene).
export function siteUrl(): string {
  return new URL("nacl-site/", state().base).href;
}
