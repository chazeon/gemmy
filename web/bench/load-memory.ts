// Loads one big LAMMPS dump into the built viewer in headless Chrome and measures the load: time per stage from the drop,
// Chrome's total RSS (every process of the Chrome this run launched, sampled with ps every 100 ms), the JS heap and
// ArrayBuffer backing of every page and worker target, and the longest stall of the page's main thread. One markdown table.
//
//   node load-memory.mjs <dump> --site <hosted site folder> [--repeat N] [--settle SECONDS] [--timeout SECONDS]
//
// Bundled and run by scripts/bench_load_memory.sh (esbuild, platform node, playwright external); not a test, nothing here
// asserts a number. The dump is opened as a user opens it: the page's file input gets the dump and a config sidecar (written
// to a temporary folder here: the type map 1 Al, 2 O, 3 H, an O-H bond rule 0.8 to 1.2 A and an Al polyhedron rule with O
// ligands 1.6 to 2.3 A). The dump is only read from where it is. The page is the hosted site with the test hooks set
// (window.__gemmyTest, web/e2e/support/viewer-hooks.ts); the stages are read from those hooks by a sampler inside the page, which
// stamps each stage the first time it is seen (every 20 ms), so the times are the page's own signals, from the drop.
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { type Server } from "node:http";
import { type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { type BrowserContext, chromium, type Page } from "@playwright/test";
import { chromeLaunchOptions } from "../e2e/chrome";
import { CONTENT_TYPES, serve } from "../e2e/support/serve";

const execute = promisify(execFile);
const MB = 1024 * 1024;
const RSS_INTERVAL_MS = 100;
const SAMPLER_INTERVAL_MS = 10;

// The config that travels with the dump (the page takes any .toml dropped with a structure as its config).
const CONFIG = `[types]
1 = "Al"
2 = "O"
3 = "H"

[[bonds]]
a = "O"
b = "H"
min = 0.8
max = 1.2
radius = 0.1
material = "covalent"

[[polyhedra]]
name = "AlO"
center = "Al"
ligands = ["O"]
min = 1.6
max = 2.3
`;

// ---- the arguments ----
interface Options {
  dump: string;
  site: string;
  repeat: number;
  settleS: number;
  timeoutS: number;
}

function parseArguments(argv: string[]): Options {
  const options: Options = { dump: "", site: "", repeat: 1, settleS: 30, timeoutS: 300 };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--site") options.site = argv[++i];
    else if (arg === "--repeat") options.repeat = Number(argv[++i]);
    else if (arg === "--settle") options.settleS = Number(argv[++i]);
    else if (arg === "--timeout") options.timeoutS = Number(argv[++i]);
    else if (options.dump === "") options.dump = arg;
    else throw new Error(`unexpected argument ${arg}`);
  }
  if (options.dump === "" || options.site === "")
    throw new Error("usage: load-memory <dump> --site <folder> [--repeat N]");
  return options;
}

// ---- the page's sampler, injected before the page loads ----
// Stamps (epoch ms) the first time each stage is seen, and keeps the longest main-thread stalls: long tasks, and the
// worst lateness of a 10 ms timer.
function pageSampler(intervalMs: number): void {
  const at = (): number => performance.timeOrigin + performance.now();
  const bench = {
    stamps: {} as Record<string, number>,
    longTaskMs: 0,
    timerLagMs: 0,
    lastView: null as null | { stage: string; atoms: number | null },
    sawView: false,
  };
  (window as unknown as { __bench: typeof bench }).__bench = bench;
  const stamp = (name: string): void => {
    if (bench.stamps[name] === undefined) bench.stamps[name] = at();
  };
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) bench.longTaskMs = Math.max(bench.longTaskMs, entry.duration);
  }).observe({ entryTypes: ["longtask"] });
  let expected = performance.now() + 10;
  setInterval(() => {
    const now = performance.now();
    bench.timerLagMs = Math.max(bench.timerLagMs, now - expected);
    expected = now + 10;
  }, 10);
  let readStarted = false;
  setInterval(() => {
    const hooks = window as unknown as {
      __gemmyLoad?: { view: () => { stage: string; atoms: number | null } | null };
      __gemmyPlaybackState?: () => { frameCount: number; exactCount: boolean; loadedFrames: number; reading: boolean };
      __gemmyMotion?: { runSettled?: () => boolean; bakeShown?: () => boolean };
    };
    const view = hooks.__gemmyLoad?.view() ?? null;
    if (view !== null) {
      bench.sawView = true;
      bench.lastView = { stage: view.stage, atoms: view.atoms };
      stamp(`stage: ${view.stage}`);
    } else if (bench.sawView) stamp("frame 1 drawn (load indicator gone)");
    const supply = hooks.__gemmyPlaybackState?.();
    if (supply !== undefined) {
      if (supply.loadedFrames >= 1) stamp("frame 1 in the store");
      if (supply.reading) readStarted = true;
      if (readStarted && !supply.reading && supply.exactCount) stamp("read end");
    }
    // v5's terminal event was the installed bake. Use the run's terminal publication on the streaming build.
    if (hooks.__gemmyMotion?.runSettled?.() ?? hooks.__gemmyMotion?.bakeShown?.()) stamp("run settled");
  }, intervalMs);
}

// ---- Chrome's processes ----
interface Row {
  pid: number;
  ppid: number;
  rssKb: number;
}

async function processTable(): Promise<Row[]> {
  const { stdout } = await execute("ps", ["-axo", "pid=,ppid=,rss="]);
  return stdout
    .trim()
    .split("\n")
    .map((line) => {
      const [pid, ppid, rssKb] = line.trim().split(/\s+/).map(Number);
      return { pid, ppid, rssKb };
    });
}

// The root and everything below it, in MB of RSS.
function treeRssMb(table: Row[], root: number): number {
  const inTree = new Set([root]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const row of table) {
      if (!inTree.has(row.pid) && inTree.has(row.ppid)) {
        inTree.add(row.pid);
        grew = true;
      }
    }
  }
  return table.filter((row) => inTree.has(row.pid)).reduce((sum, row) => sum + row.rssKb, 0) / 1024;
}

// The Chrome this run launched: the one process of the table with our user-data folder and no --type (the browser process).
async function browserPid(userData: string): Promise<number> {
  const { stdout } = await execute("ps", ["-axo", "pid=,command="], { maxBuffer: 64 * MB });
  for (const line of stdout.split("\n")) {
    if (line.includes(`--user-data-dir=${userData}`) && !line.includes("--type="))
      return Number(line.trim().split(/\s+/)[0]);
  }
  throw new Error("the launched Chrome's process was not found");
}

// Chrome's RSS from the drop on, the largest sample of each half second, as "timeline <s> <MB>" lines.
function logTimeline(
  samples: readonly { t: number; mb: number }[],
  dropped: number,
  log: (line: string) => void,
): void {
  const bins = new Map<number, number>();
  for (const { t, mb } of samples) {
    if (t < dropped) continue;
    const bin = Math.floor((t - dropped) / 500);
    bins.set(bin, Math.max(bins.get(bin) ?? 0, mb));
  }
  for (const [bin, mb] of bins) log(`timeline ${(bin / 2).toFixed(1)} ${mb.toFixed(0)}`);
}

class RssSampler {
  samples: { t: number; mb: number }[] = [];
  private running = true;
  private done: Promise<void>;
  constructor(root: number) {
    this.done = (async () => {
      while (this.running) {
        this.samples.push({ t: Date.now(), mb: treeRssMb(await processTable(), root) });
        await new Promise((resolve) => setTimeout(resolve, RSS_INTERVAL_MS));
      }
    })();
  }
  peak(): number {
    return Math.max(...this.samples.map((s) => s.mb));
  }
  at(t: number): number {
    return this.samples.reduce((best, s) => (Math.abs(s.t - t) < Math.abs(best.t - t) ? s : best)).mb;
  }
  async stop(): Promise<void> {
    this.running = false;
    await this.done;
  }
}

// ---- per-target heap through CDP ----
// The browser's own debugging socket (the port Chrome wrote to DevToolsActivePort): every page and worker target is attached
// and asked for Runtime.getHeapUsage, whose backingStorageSize is the ArrayBuffer memory.
interface Heap {
  kind: string;
  usedMb: number;
  totalMb: number;
  backingMb: number;
}

async function targetHeaps(userData: string): Promise<Heap[]> {
  const [port, endpoint] = readFileSync(path.join(userData, "DevToolsActivePort"), "utf8").trim().split("\n");
  const socket = new WebSocket(`ws://127.0.0.1:${port}${endpoint}`);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });
  let nextId = 1;
  const waiting = new Map<number, (message: { result?: unknown; error?: { message: string } }) => void>();
  socket.onmessage = (event) => {
    const message = JSON.parse(String(event.data));
    waiting.get(message.id)?.(message);
  };
  const send = <T>(method: string, params: object = {}, sessionId?: string): Promise<T> =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      waiting.set(id, (message) =>
        message.error ? reject(new Error(`${method}: ${message.error.message}`)) : resolve(message.result as T),
      );
      socket.send(JSON.stringify({ id, method, params, sessionId }));
    });
  const { targetInfos } = await send<{ targetInfos: { targetId: string; type: string; url: string }[] }>(
    "Target.getTargets",
  );
  const heaps: Heap[] = [];
  for (const info of targetInfos) {
    if (!["page", "worker", "shared_worker", "service_worker"].includes(info.type)) continue;
    const { sessionId } = await send<{ sessionId: string }>("Target.attachToTarget", {
      targetId: info.targetId,
      flatten: true,
    });
    try {
      const usage = await send<{ usedSize: number; totalSize: number; backingStorageSize?: number }>(
        "Runtime.getHeapUsage",
        {},
        sessionId,
      );
      const name =
        info.type === "page"
          ? "page"
          : `${info.type} ${
              path
                .basename(info.url)
                .replace(/\.[0-9a-f]{6,}\./, ".")
                .split("?")[0] || "(blob)"
            }`;
      heaps.push({
        kind: name,
        usedMb: usage.usedSize / MB,
        totalMb: usage.totalSize / MB,
        backingMb: (usage.backingStorageSize ?? 0) / MB,
      });
    } catch {
      // A target that ended meanwhile has no heap to report.
    }
  }
  socket.close();
  return heaps;
}

// ---- one run ----
interface Run {
  stages: Record<string, number>; // ms from the drop
  peakMb: number;
  settledMb: number;
  longTaskMs: number;
  timerLagMs: number;
  heaps: Heap[];
  final: string;
}

async function oneRun(options: Options, base: string, files: string[], log: (line: string) => void): Promise<Run> {
  const userData = mkdtempSync(path.join(tmpdir(), "gemmy-bench-chrome-"));
  let context: BrowserContext | undefined;
  let sampler: RssSampler | undefined;
  let root = 0;
  try {
    const launch = chromeLaunchOptions();
    context = await chromium.launchPersistentContext(userData, {
      ...launch,
      headless: true,
      viewport: { width: 1280, height: 800 },
      args: [...(launch.args ?? []), "--remote-debugging-port=0"],
    });
    root = await browserPid(userData);
    log(`chrome pid ${root}`);
    sampler = new RssSampler(root);
    const page: Page = context.pages()[0] ?? (await context.newPage());
    await page.addInitScript(() => {
      (window as unknown as { __gemmyTest: boolean }).__gemmyTest = true;
    });
    await page.addInitScript(pageSampler, SAMPLER_INTERVAL_MS);
    await page.goto(base);
    await page.waitForFunction(
      () => document.documentElement.dataset.mode === "wide" && !document.body.classList.contains("booting"),
    );
    // Let the start page settle, so the baseline is not the page's own boot.
    await new Promise((resolve) => setTimeout(resolve, 1500));

    const dropped = Date.now();
    await page.locator("#scene-file").setInputFiles(files);
    // A name that says no format (traj.atom) gets the format card, with LAMMPS dump preselected from the file's first lines:
    // the user presses Open (web/e2e/format.spec.ts). Both moments are stamped from the drop.
    const nodeStages: Record<string, number> = {};
    const open = page.locator('[data-testid="format-open"]');
    try {
      await open.waitFor({ state: "visible", timeout: 20_000 });
      nodeStages["format card shown"] = Date.now();
      await open.click();
      nodeStages["Open pressed on the format card"] = Date.now();
    } catch {
      log("no format card: the name says the format");
    }

    const deadline = dropped + options.timeoutS * 1000;
    // GEMMY_BENCH_TIMELINE=1 also takes each page and worker's heap once mid-read (5 s from the drop), where the peak builds.
    let midReadTaken = !process.env.GEMMY_BENCH_TIMELINE;
    while (Date.now() < deadline) {
      if (!midReadTaken && Date.now() - dropped >= 5000) {
        midReadTaken = true;
        for (const heap of await targetHeaps(userData)) {
          log(
            `mid-read ${heap.kind}: JS heap ${heap.usedMb.toFixed(0)} MB, ArrayBuffer backing ${heap.backingMb.toFixed(0)} MB`,
          );
        }
      }
      const stamps = await page.evaluate(
        () => (window as unknown as { __bench: { stamps: Record<string, number> } }).__bench.stamps,
      );
      if (stamps["run settled"] !== undefined) break;
      const failed = await page.evaluate(() => document.querySelector('[data-testid="type-map"]') !== null);
      if (failed) throw new Error("the page asks for a type map: the config did not carry the types");
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    const bench = await page.evaluate(
      () => (window as unknown as { __bench: { stamps: Record<string, number> } }).__bench,
    );
    const stamps = bench.stamps;
    const last = Math.max(...Object.values(stamps));
    if (stamps["run settled"] === undefined) {
      log("the run did not settle before the timeout");
      log(
        await page.evaluate(
          () =>
            `hooks ${typeof (window as unknown as { __gemmyLoad?: unknown }).__gemmyLoad}; page text: ${(document.body.textContent ?? "").slice(0, 300).replace(/\s+/g, " ")}`,
        ),
      );
    }
    log(`stages seen: ${Object.keys(stamps).join(", ")}`);

    // Settled memory: 30 s after the last stage.
    const waitMs = last + options.settleS * 1000 - Date.now();
    if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs));
    const final = await page.evaluate(() => {
      const state = (window as unknown as { __gemmyPlaybackState?: () => object }).__gemmyPlaybackState?.();
      return JSON.stringify(state);
    });
    const heaps = await targetHeaps(userData);
    const after = await page.evaluate(() => {
      const b = (window as unknown as { __bench: { longTaskMs: number; timerLagMs: number } }).__bench;
      return { longTaskMs: b.longTaskMs, timerLagMs: b.timerLagMs };
    });
    const settledMb = sampler.at(Date.now());
    await sampler.stop();
    const stages: Record<string, number> = {};
    for (const [name, t] of Object.entries({ ...stamps, ...nodeStages })) stages[name] = t - dropped;
    // GEMMY_BENCH_TIMELINE=1: Chrome's RSS over the run, one line per half second from the drop, to see when the peak is.
    if (process.env.GEMMY_BENCH_TIMELINE) logTimeline(sampler.samples, dropped, log);
    return { stages, peakMb: sampler.peak(), settledMb, ...after, heaps, final };
  } finally {
    await sampler?.stop();
    await context?.close().catch(() => undefined);
    // Only the browser process this run recorded, and only if it outlived the close.
    if (root !== 0) {
      try {
        process.kill(root, 0);
        process.kill(root, "SIGKILL");
      } catch {
        // It exited with its context.
      }
    }
    rmSync(userData, { recursive: true, force: true });
  }
}

// ---- the table ----
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function row(name: string, values: number[], unit: string, digits: number): string {
  if (values.length === 0) return `| ${name} | not observed | | |`;
  const f = (x: number): string => x.toFixed(digits);
  return `| ${name} | ${f(median(values))} ${unit} | ${f(Math.min(...values))} | ${f(Math.max(...values))} |`;
}

function table(runs: Run[], options: Options, dumpName: string): string {
  const size = statSync(options.dump).size / 1e6;
  const lines = [
    `Load and memory of \`${dumpName}\` (${size.toFixed(0)} MB), ${runs.length} run(s), median with min and max. Times are seconds from the drop; headless Chrome, ${process.platform}.`,
    "",
    "| metric | median | min | max |",
    "|---|---:|---:|---:|",
  ];
  const stageNames = [...new Set(runs.flatMap((run) => Object.keys(run.stages)))].sort(
    (a, b) => median(runs.map((r) => r.stages[a] ?? Infinity)) - median(runs.map((r) => r.stages[b] ?? Infinity)),
  );
  for (const name of stageNames) {
    const seen = runs.flatMap((run) => (run.stages[name] === undefined ? [] : [run.stages[name] / 1000]));
    lines.push(
      row(`${name}${seen.length < runs.length ? ` (seen in ${seen.length} of ${runs.length})` : ""}`, seen, "s", 2),
    );
  }
  lines.push(
    row(
      "Chrome RSS, peak",
      runs.map((r) => r.peakMb),
      "MB",
      0,
    ),
  );
  lines.push(
    row(
      `Chrome RSS, ${options.settleS} s after the last stage`,
      runs.map((r) => r.settledMb),
      "MB",
      0,
    ),
  );
  lines.push(
    row(
      "longest main-thread stall (long task)",
      runs.map((r) => r.longTaskMs / 1000),
      "s",
      2,
    ),
  );
  lines.push(
    row(
      "longest main-thread stall (10 ms timer lateness)",
      runs.map((r) => r.timerLagMs / 1000),
      "s",
      2,
    ),
  );
  const kinds = [...new Set(runs.flatMap((run) => run.heaps.map((h) => h.kind)))];
  for (const kind of kinds) {
    const sum = (run: Run, field: "usedMb" | "totalMb" | "backingMb"): number =>
      run.heaps.filter((h) => h.kind === kind).reduce((total, h) => total + h[field], 0);
    const counts = runs.map((run) => run.heaps.filter((h) => h.kind === kind).length);
    lines.push(
      row(
        `${kind} x${median(counts)}: JS heap used`,
        runs.map((r) => sum(r, "usedMb")),
        "MB",
        0,
      ),
    );
    lines.push(
      row(
        `${kind} x${median(counts)}: ArrayBuffer backing`,
        runs.map((r) => sum(r, "backingMb")),
        "MB",
        0,
      ),
    );
  }
  lines.push(
    row(
      "all targets: JS heap used",
      runs.map((r) => r.heaps.reduce((t, h) => t + h.usedMb, 0)),
      "MB",
      0,
    ),
  );
  lines.push(
    row(
      "all targets: ArrayBuffer backing",
      runs.map((r) => r.heaps.reduce((t, h) => t + h.backingMb, 0)),
      "MB",
      0,
    ),
  );
  return lines.join("\n");
}

async function main(): Promise<void> {
  const options = parseArguments(process.argv.slice(2));
  const work = mkdtempSync(path.join(tmpdir(), "gemmy-bench-"));
  mkdirSync(work, { recursive: true });
  const config = path.join(work, "config.toml");
  writeFileSync(config, CONFIG);
  const server: Server = serve(path.resolve(options.site), CONTENT_TYPES);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/index.html`;
  const runs: Run[] = [];
  try {
    for (let n = 1; n <= options.repeat; n++) {
      const log = (line: string): void => console.error(`[run ${n}/${options.repeat}] ${line}`);
      const run = await oneRun(options, base, [options.dump, config], log);
      log(`peak ${run.peakMb.toFixed(0)} MB, final playback ${run.final}`);
      runs.push(run);
    }
  } finally {
    server.close();
    rmSync(work, { recursive: true, force: true });
  }
  // The name is the file's own; the table says nothing of its contents beyond what the run measured.
  console.log(table(runs, options, path.basename(options.dump)));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
