// The CPU sets and worker counts of a check's browser phase (docs/plans/release-2.md, "D8 and D9 status"). The timing
// project gets the first physical P-cores with both their hardware threads; everything else (the default project, the
// main pytest run and Vitest) gets the rest. Plain node with no Playwright import: scripts/check.sh runs
// `node web/e2e/support/cpu-sets.ts` and evaluates the one line it prints, for example
// `TIMING_CPUS=0-7 DEFAULT_CPUS=8-27 TIMING_WORKERS=4 DEFAULT_WORKERS=16 PIN=1`.
// Pinning needs Linux and taskset. Elsewhere (macOS) the line says PIN=0 and the worker counts stay Playwright's.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Reads one file by its absolute path: its text (trimmed), or undefined when it does not exist. The tests pass a fake
// /sys this way; the script passes readSys.
export type ReadFile = (file: string) => string | undefined;

export interface PlanInput {
  platform: string;
  env: Record<string, string | undefined>;
  hasTaskset: boolean;
  read: ReadFile;
}

export interface CpuPlan {
  pin: boolean;
  timingCpus: number[];
  defaultCpus: number[];
  timingWorkers: number | undefined;
  defaultWorkers: number | undefined;
}

// Playwright's default project never runs more workers than this, even on a bigger machine: the browsers share one GPU.
const MAX_DEFAULT_WORKERS = 16;
// The timing project reserves this many physical cores. A machine with fewer P-cores is not pinned.
const TIMING_PHYSICAL_CORES = 4;

// Parses a Linux CPU list ("0-7,9", "16-27"). Throws on anything else, naming the text.
export function parseCpuList(text: string): number[] {
  const cpus = new Set<number>();
  for (const part of text.split(",")) {
    const trimmed = part.trim();
    if (trimmed === "") continue;
    const bounds = trimmed.split("-").map((bound) => Number(bound.trim()));
    const first = bounds[0];
    const last = bounds.length === 2 ? bounds[1] : first;
    if (bounds.length > 2 || !Number.isInteger(first) || !Number.isInteger(last) || first < 0 || last < first) {
      throw new Error(`not a CPU list: "${text}"`);
    }
    for (let cpu = first; cpu <= last; cpu++) cpus.add(cpu);
  }
  return [...cpus].sort((a, b) => a - b);
}

// The CPUs as a compact list ("0-7,9"), the form taskset accepts.
export function formatCpuList(cpus: number[]): string {
  const sorted = [...new Set(cpus)].sort((a, b) => a - b);
  const runs: string[] = [];
  let start = 0;
  while (start < sorted.length) {
    let end = start;
    while (end + 1 < sorted.length && sorted[end + 1] === sorted[end] + 1) end++;
    runs.push(end === start ? `${sorted[start]}` : `${sorted[start]}-${sorted[end]}`);
    start = end + 1;
  }
  return runs.join(",");
}

// The physical cores of a set of CPUs: one group per core, the group being its hardware threads (thread_siblings_list).
// Groups come in order of their lowest CPU; a CPU whose sibling is already in a group joins no new core.
function physicalGroups(cpus: number[], read: ReadFile, all: Set<number>): number[][] {
  const seen = new Set<number>();
  const groups: number[][] = [];
  for (const cpu of [...cpus].sort((a, b) => a - b)) {
    if (seen.has(cpu)) continue;
    const listed = read(`/sys/devices/system/cpu/cpu${cpu}/topology/thread_siblings_list`);
    const siblings = listed === undefined ? [] : parseCpuList(listed).filter((sibling) => all.has(sibling));
    const group = siblings.includes(cpu) ? siblings : [cpu];
    for (const member of group) seen.add(member);
    groups.push(group);
  }
  return groups;
}

// The detected machine: every online CPU, and the first physical P-cores for the timing project (null when the machine
// has fewer than TIMING_PHYSICAL_CORES of them). Hybrid machines list their P-cores in cpu_core and the rest in cpu_atom.
function detect(read: ReadFile): { all: Set<number>; timing: number[] | null } {
  const online = parseCpuList(read("/sys/devices/system/cpu/online") ?? "");
  const core = read("/sys/devices/cpu_core/cpus");
  const atom = read("/sys/devices/cpu_atom/cpus");
  const hybrid = core !== undefined && atom !== undefined;
  const pCpus = hybrid ? parseCpuList(core) : online;
  const all = new Set([...online, ...pCpus, ...(hybrid ? parseCpuList(atom) : [])]);
  const cores = physicalGroups(pCpus, read, all);
  const timing = cores.length < TIMING_PHYSICAL_CORES ? null : cores.slice(0, TIMING_PHYSICAL_CORES).flat();
  return { all, timing };
}

// Works out the plan from the platform, the environment and the machine (`read`). GEMMY_PIN=0 turns pinning off;
// GEMMY_PIN=1 insists on it and throws when the machine cannot pin. The GEMMY_*_CPUS and GEMMY_*_WORKERS variables win
// over detection.
export function planCpuSets(input: PlanInput): CpuPlan {
  const { platform, env, hasTaskset, read } = input;
  const off = (): CpuPlan => ({
    pin: false,
    timingCpus: [],
    defaultCpus: [],
    timingWorkers: optionalNumber(env.GEMMY_TIMING_WORKERS, "GEMMY_TIMING_WORKERS"),
    defaultWorkers: optionalNumber(env.GEMMY_BROWSER_WORKERS, "GEMMY_BROWSER_WORKERS"),
  });
  const insisted = env.GEMMY_PIN === "1";
  if (env.GEMMY_PIN === "0") return off();
  if (platform !== "linux" || !hasTaskset) {
    if (insisted) throw new Error("GEMMY_PIN=1 needs Linux with taskset");
    return off();
  }

  const { all, timing: detectedTiming } = detect(read);
  const everyCpu = [...all].sort((a, b) => a - b);
  const timing = nonEmpty(env.GEMMY_TIMING_CPUS) ? parseCpuList(env.GEMMY_TIMING_CPUS ?? "") : detectedTiming;
  const browser = nonEmpty(env.GEMMY_BROWSER_CPUS)
    ? parseCpuList(env.GEMMY_BROWSER_CPUS ?? "")
    : timing === null
      ? null
      : everyCpu.filter((cpu) => !timing.includes(cpu));
  if (timing === null || browser === null || timing.length === 0 || browser.length === 0) {
    if (insisted)
      throw new Error("GEMMY_PIN=1: no timing and default CPU sets (set GEMMY_TIMING_CPUS and GEMMY_BROWSER_CPUS)");
    return off();
  }
  const overlap = timing.filter((cpu) => browser.includes(cpu));
  if (overlap.length > 0) throw new Error(`the timing and default CPU sets overlap on ${formatCpuList(overlap)}`);

  const timingWorkers =
    optionalNumber(env.GEMMY_TIMING_WORKERS, "GEMMY_TIMING_WORKERS") ?? physicalGroups(timing, read, all).length;
  const defaultWorkers =
    optionalNumber(env.GEMMY_BROWSER_WORKERS, "GEMMY_BROWSER_WORKERS") ??
    Math.min(MAX_DEFAULT_WORKERS, physicalGroups(browser, read, all).length);
  return { pin: true, timingCpus: timing, defaultCpus: browser, timingWorkers, defaultWorkers };
}

// The one line check.sh evaluates. An unpinned plan leaves the CPU lists empty.
export function renderPlan(plan: CpuPlan): string {
  const cpus = (list: number[]) => (plan.pin ? formatCpuList(list) : "");
  const workers = (count: number | undefined) => (count === undefined ? "" : String(count));
  return [
    `TIMING_CPUS=${cpus(plan.timingCpus)}`,
    `DEFAULT_CPUS=${cpus(plan.defaultCpus)}`,
    `TIMING_WORKERS=${workers(plan.timingWorkers)}`,
    `DEFAULT_WORKERS=${workers(plan.defaultWorkers)}`,
    `PIN=${plan.pin ? 1 : 0}`,
  ].join(" ");
}

function nonEmpty(value: string | undefined): boolean {
  return value !== undefined && value !== "";
}

function optionalNumber(value: string | undefined, name: string): number | undefined {
  if (!nonEmpty(value)) return undefined;
  const count = Number(value);
  if (!Number.isInteger(count) || count < 1)
    throw new Error(`${name} must be a whole number of at least 1, not "${value}"`);
  return count;
}

// Reads a file of /sys: its text, or undefined when it cannot be read.
function readSys(file: string): string | undefined {
  try {
    return readFileSync(file, "utf8").trim();
  } catch {
    return undefined;
  }
}

function onPath(command: string): boolean {
  return (process.env.PATH ?? "")
    .split(path.delimiter)
    .some((dir) => dir !== "" && existsSync(path.join(dir, command)));
}

if (path.resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  const plan = planCpuSets({
    platform: process.platform,
    env: process.env,
    hasTaskset: onPath("taskset"),
    read: readSys,
  });
  console.log(renderPlan(plan));
}
