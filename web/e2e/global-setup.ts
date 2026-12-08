// Builds, once per run, everything the browser tests open: the pages the old tests/test_browser.py (deleted, git history) built (by their old names,
// PAGES in run-state.ts), the drop files they drop, and the nacl hosted site the scheme and smoke tests use. Everything
// goes under the run's output folder, which one server serves on a free local port. global-teardown.ts stops the server
// and removes the folder. The watched folder (~/Downloads) is recorded here and checked there. Python builds the sites
// only (`uv run gemmy`, scripts/build_site.sh); the drop files are written here.
import { execFile } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Server } from "node:http";
import { type AddressInfo } from "node:net";
import path from "node:path";
import { promisify } from "node:util";
import { chromium } from "@playwright/test";
import { chromeLaunchOptions } from "./chrome";
import { RUN_STATE, type RunState, runDir, watchedFolder } from "./run-state";
import { RAW_DIR } from "./support/coverage";
import { COVERAGE_ENABLED } from "./support/coverage-flag";

const execute = promisify(execFile);
const WEB = path.resolve(__dirname, "..");
const ROOT = path.resolve(WEB, "..");
const EXAMPLES = path.join(ROOT, "examples");
// The committed examples the pages are built from (never examples/private/).
const STISHOVITE = path.join(EXAMPLES, "stishovite");
const C60 = path.join(EXAMPLES, "c60");
const ICE_IH = path.join(EXAMPLES, "ice-ih");
const NACL = path.join(EXAMPLES, "nacl");
const DUMP = path.join(ROOT, "tests", "fixtures", "structures", "two-types", "two-types.dump");

// The files the scheme tests drop (web/e2e/scheme.spec.ts), by the name they have in nacl-site/drop/.
const SCHEME_DROP: Record<string, string> = {
  "small.pdb": "tests/fixtures/browser-drop/small.pdb",
  "water.pdb": "tests/fixtures/browser-drop/water.pdb",
  "benzene.pdb": "tests/fixtures/browser-drop/benzene.pdb",
  "rocksalt.poscar": "tests/fixtures/rocksalt/POSCAR",
  "silica.poscar": "tests/fixtures/mixed-labels/silica/POSCAR",
  "stishovite.poscar": "examples/stishovite/POSCAR",
};

// The config with a key the config format does not have: the drop names the file and the key.
const BAD_CONFIG = "no_such_key = 1\n";
// The LAMMPS data files the drops scenario drops: two atom types with masses that no element has, so the reader asks for
// their labels (a file whose masses name an element is read without asking). Synthetic: the atoms of the fixture
// lammps-masses/mgo-masses.data with other masses. Once to teach the form, then as the files that auto-apply.
const MASSES_FILES = [
  "masses-types.data",
  "masses-auto.data",
  "masses-third.data",
  "masses-fourth.data",
  "masses-fifth.data",
  "masses-sixth.data",
];
const MASSES_DATA = [
  "LAMMPS data, MgO with masses and no type names (synthetic)",
  "",
  "8 atoms",
  "2 atom types",
  "",
  "0.0 4.2 xlo xhi",
  "0.0 4.2 ylo yhi",
  "0.0 4.2 zlo zhi",
  "",
  "Masses",
  "",
  "1 3.31",
  "2 7.77",
  "",
  "Atoms # atomic",
  "",
  "1 1 0.0 0.0 0.0",
  "2 2 2.1 0.0 0.0",
  "3 2 0.0 2.1 0.0",
  "4 1 2.1 2.1 0.0",
  "5 2 0.0 0.0 2.1",
  "6 1 2.1 0.0 2.1",
  "7 1 0.0 2.1 2.1",
  "8 2 2.1 2.1 2.1",
  "",
].join("\n");

// A LAMMPS data file with no masses and no type names: 1,234 atoms of type 1 and 7 of type 2 (synthetic). The prompt's
// counts show one grouped number and one singular "atom".
function countsData(): string {
  const header = [
    "LAMMPS data, two types with counts (synthetic)",
    "",
    "1241 atoms",
    "2 atom types",
    "",
    "0.0 4.2 xlo xhi",
    "0.0 4.2 ylo yhi",
    "0.0 4.2 zlo zhi",
    "",
    "Atoms # atomic",
    "",
  ].join("\n");
  const rows: string[] = [];
  for (let k = 1; k <= 1241; k++) {
    const type = k <= 1234 ? 1 : 2;
    const x = ((k % 40) * 0.1).toFixed(2);
    const y = ((Math.floor(k / 40) % 40) * 0.1).toFixed(2);
    rows.push(`${k} ${type} ${x} ${y} 0.0`);
  }
  return `${header}\n${rows.join("\n")}\n`;
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".gz": "application/gzip",
};

// The run's folder as static files: a request outside it is refused.
function serve(root: string): Server {
  return createServer((request, response) => {
    const pathname = decodeURIComponent(new URL(request.url ?? "/", "http://127.0.0.1").pathname);
    const file = path.join(root, pathname.endsWith("/") ? `${pathname}index.html` : pathname);
    if (!file.startsWith(root + path.sep) || !existsSync(file) || !statSync(file).isFile()) {
      response.writeHead(404).end();
      return;
    }
    const type = TYPES[path.extname(file)] ?? "application/octet-stream";
    response.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" });
    response.end(readFileSync(file));
  });
}

// Name and modification time of each entry in the watched folder (empty when the folder does not exist).
function downloadsNow(): Record<string, number> {
  const folder = watchedFolder();
  if (!existsSync(folder)) return {};
  const entries: Record<string, number> = {};
  for (const name of readdirSync(folder)) entries[name] = statSync(path.join(folder, name)).mtimeMs;
  return entries;
}

// Runs the project's gemmy (uv's environment), with its output hidden unless it fails.
async function gemmy(args: string[]): Promise<void> {
  await execute("uv", ["run", "gemmy", ...args], { cwd: ROOT });
}

// The view page of stishovite (the single-file page `gemmy view` writes) and the scene the drops test compiles from.
async function buildViewPages(out: string): Promise<void> {
  const scene = path.join(out, "stishovite.json");
  await gemmy(["compile", path.join(STISHOVITE, "config.toml"), "--out", scene]);
  await gemmy(["view", scene, "--out", path.join(out, "view-stishovite.html")]);
}

// The ice-ih scene the drops test drops as scene.json (and that the driver reads as the dropped scene).
async function buildDroppedScene(out: string): Promise<void> {
  await gemmy(["compile", path.join(ICE_IH, "config.toml"), "--out", path.join(out, "dropped.json")]);
}

// The hosted gallery site under site/ (the start screen's examples), with the viewer already built.
async function buildGallery(out: string): Promise<void> {
  await execute("bash", [path.join(ROOT, "scripts", "build_site.sh")], {
    cwd: ROOT,
    env: {
      ...process.env,
      OUT: path.join(out, "site"),
      GEMMY: `uv run --project ${ROOT} gemmy`,
      GEMMY_VIEWER_BUILT: "1",
    },
  });
}

// The hosted site of the nacl example (the scheme tests drop on it; the smoke test opens its scene by ?scene=).
async function buildNaclSite(out: string): Promise<void> {
  const scene = path.join(out, "nacl.json");
  await gemmy(["compile", path.join(NACL, "config.toml"), "--out", scene]);
  await gemmy(["view", "--hosted", scene, "--out", path.join(out, "nacl-site")]);
}

// The drop files of the drops, panel and alert scenarios, in the folder drop/ of the run. Their names are the keys of
// the returned map (`c60/POSCAR` for the cage in its own folder).
function writeDropFiles(out: string): Record<string, string> {
  const drop = path.join(out, "drop");
  const copies: [string, string][] = [
    [path.join(STISHOVITE, "POSCAR"), "POSCAR"],
    [path.join(STISHOVITE, "config.toml"), "config.toml"],
    [path.join(C60, "POSCAR"), "c60/POSCAR"],
    [path.join(C60, "config.toml"), "c60/config.toml"],
    [DUMP, "two-types.dump"],
    [DUMP, "second-types.dump"],
    [path.join(STISHOVITE, "config.toml"), "POSCAR.toml"],
    [path.join(out, "dropped.json"), "scene.json"],
  ];
  const texts: [string, string][] = [
    ["bad-config.toml", BAD_CONFIG],
    ...MASSES_FILES.map((name): [string, string] => [name, MASSES_DATA]),
    ["counts-types.data", countsData()],
  ];
  mkdirSync(path.join(drop, "c60"), { recursive: true });
  for (const [source, name] of copies) copyFileSync(source, path.join(drop, name));
  for (const [name, text] of texts) writeFileSync(path.join(drop, name), text, "utf8");
  return Object.fromEntries(
    [...copies.map(([, name]) => name), ...texts.map(([name]) => name)].map((name) => [name, path.join(drop, name)]),
  );
}

// Copies the scheme tests' files into nacl-site/drop (the folder the hosted nacl site serves).
function writeSchemeDropFiles(site: string): void {
  const drop = path.join(site, "drop");
  mkdirSync(drop);
  for (const [name, source] of Object.entries(SCHEME_DROP))
    copyFileSync(path.join(ROOT, source), path.join(drop, name));
}

// Logs the WebGL 2 renderer of the launch the tests use, once per run. A launch without WebGL 2 fails the run: the
// tests draw the viewer, so they cannot run without it.
async function logRenderer(): Promise<void> {
  const browser = await chromium.launch(chromeLaunchOptions());
  try {
    const renderer = await (await browser.newPage()).evaluate(() => {
      const gl = document.createElement("canvas").getContext("webgl2");
      if (gl === null) return null;
      const info = gl.getExtension("WEBGL_debug_renderer_info");
      return info === null ? "renderer hidden" : String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL));
    });
    if (renderer === null) throw new Error("WebGL 2 did not start (the launch flags are in e2e/chrome.ts)");
    console.log(`WebGL renderer (WEBGL_debug_renderer_info): ${renderer}`);
  } finally {
    await browser.close();
  }
}

export default async function globalSetup(): Promise<void> {
  const started = Date.now();
  const out = runDir();
  // A stale run (one that did not reach its teardown) is cleared, so every build starts from an empty folder.
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  if (COVERAGE_ENABLED) rmSync(RAW_DIR, { recursive: true, force: true });
  const viewer = path.join(out, "viewer");
  await execute("node", [path.join(WEB, "build.mjs"), viewer], {
    env: { ...process.env, GEMMY_TEST_VIEWER: "1" },
  });
  process.env.GEMMY_VIEWER_DIR = viewer;
  const downloads = downloadsNow();

  // Independent steps run at once: each is a `uv run gemmy`, the gallery script or the Chrome launch, none reads
  // another's output. buildViewPages keeps its own order (compile, then view).
  await Promise.all([
    buildViewPages(out),
    buildDroppedScene(out),
    buildGallery(out),
    buildNaclSite(out),
    logRenderer(),
  ]);

  const drops = writeDropFiles(out);
  writeSchemeDropFiles(path.join(out, "nacl-site"));

  const server = serve(out);
  await new Promise<void>((listening) => server.listen(0, "127.0.0.1", listening));
  const port = (server.address() as AddressInfo).port;
  // The teardown runs in the same runner process and stops this server.
  (globalThis as { __gemmyServer?: Server }).__gemmyServer = server;

  const base = `http://127.0.0.1:${port}/`;
  const state: RunState = {
    downloads,
    root: out,
    port,
    base,
    site: path.join(out, "nacl-site"),
    drops,
  };
  writeFileSync(RUN_STATE, JSON.stringify(state, null, 2));
  // The scheme and smoke tests read these two addresses (the nacl site and its scene).
  process.env.GEMMY_SITE_URL = `${base}nacl-site/`;
  process.env.GEMMY_SCENE_URL = `${base}nacl-site/?scene=nacl/scene.json.gz`;
  console.log(`e2e setup: ${((Date.now() - started) / 1000).toFixed(1)} s`);
}
