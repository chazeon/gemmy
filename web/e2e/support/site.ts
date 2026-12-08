// The hosted site a spec builds for itself: the stishovite scene compiled and built into a folder of its own, served on a
// local port, with a drop folder beside its pages. The URL of the site the run serves (GEMMY_SITE_URL) is SITE.
import { mkdirSync, rmSync } from "node:fs";
import { type Server } from "node:http";
import { type AddressInfo } from "node:net";
import path from "node:path";
import { execute, ROOT, STISHOVITE } from "./repo";
import { CONTENT_TYPES, serve } from "./serve";

// The base URL of the hosted site the run serves ("" when the run has none).
export const SITE = process.env.GEMMY_SITE_URL ?? "";

export interface Site {
  drop: string;
  base: string;
  server: Server;
}

// Builds the site under `out` (the stishovite scene, hosted), lets `fillDrop` write the files of its drop folder, and serves
// it on a local port.
export async function startSite(out: string, fillDrop: (drop: string) => void): Promise<Site> {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const scene = path.join(out, "stishovite.json");
  const root = path.join(out, "site");
  await execute("uv", ["run", "gemmy", "compile", path.join(STISHOVITE, "config.toml"), "--out", scene], { cwd: ROOT });
  await execute("uv", ["run", "gemmy", "view", "--hosted", scene, "--out", root], { cwd: ROOT });
  const drop = path.join(root, "drop");
  fillDrop(drop);
  const server = serve(root, CONTENT_TYPES);
  await new Promise<void>((listening) => server.listen(0, "127.0.0.1", listening));
  const port = (server.address() as AddressInfo).port;
  return { drop, base: `http://127.0.0.1:${port}/`, server };
}
