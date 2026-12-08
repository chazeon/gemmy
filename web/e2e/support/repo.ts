// The repository the specs read from and run in: its root, the stishovite example, and the commands (run with uv in the root).
import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";

export const execute = promisify(execFile);

// The repository root (this file is web/e2e/support/repo.ts).
export const ROOT = path.resolve(__dirname, "..", "..", "..");
export const STISHOVITE = path.join(ROOT, "examples", "stishovite");
export const POSCAR = path.join(STISHOVITE, "POSCAR");

// Runs `uv run gemmy` with these arguments, in the repository root.
export async function gemmy(args: string[]): Promise<void> {
  await execute("uv", ["run", "gemmy", ...args], { cwd: ROOT });
}
