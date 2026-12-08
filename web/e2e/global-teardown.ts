// Stops the site server, removes the run's site and state, and fails the run when the watched folder (~/Downloads, or
// GEMMY_WATCH_DOWNLOADS) changed during it: a test run writes nothing outside its output folder (docs/plans/release-2.md
// D8). The files are named, not removed.
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { type Server } from "node:http";
import path from "node:path";
import { RUN_STATE, type RunState, runDir, watchedFolder } from "./run-state";

export default async function globalTeardown(): Promise<void> {
  const server = (globalThis as { __gemmyServer?: Server }).__gemmyServer;
  if (server !== undefined) {
    server.closeAllConnections();
    await new Promise<void>((closed) => server.close(() => closed()));
  }

  const stateFile = existsSync(RUN_STATE) ? (JSON.parse(readFileSync(RUN_STATE, "utf8")) as RunState) : null;
  const changed = stateFile === null ? [] : newOrChanged(stateFile.downloads);
  rmSync(runDir(), { recursive: true, force: true });

  if (changed.length > 0) {
    throw new Error(
      `the test run wrote to ${watchedFolder()} (${changed.length} new or changed): ${changed.join(", ")}. ` +
        "Tests must save downloads under testInfo.outputPath() instead.",
    );
  }
}

// The entries of the watched folder that are new, or whose modification time moved, since the setup recorded it.
function newOrChanged(before: Record<string, number>): string[] {
  const folder = watchedFolder();
  if (!existsSync(folder)) return [];
  return readdirSync(folder).filter((name) => {
    const was = before[name];
    return was === undefined || was !== statSync(path.join(folder, name)).mtimeMs;
  });
}
