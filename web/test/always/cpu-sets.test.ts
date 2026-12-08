// The browser phase's CPU sets (web/e2e/support/cpu-sets.ts): the detected layouts of a hybrid desktop, a plain SMT
// machine and a machine too small to pin, read from fake /sys contents passed in through `read`.
import { describe, expect, it } from "vitest";
import {
  formatCpuList,
  type PlanInput,
  parseCpuList,
  planCpuSets,
  type ReadFile,
  renderPlan,
} from "../../e2e/support/cpu-sets";

// A fake /sys: a map from absolute path to file text. Missing paths read as undefined, as a real missing file does.
function fakeSys(files: Record<string, string>): ReadFile {
  return (file) => files[file];
}

// The SMT siblings of CPU n in pairs (0,1), (2,3), ... up to `threads`; CPUs from `from` on have no sibling.
function siblingFiles(threads: number, paired: number): Record<string, string> {
  const files: Record<string, string> = {};
  for (let cpu = 0; cpu < threads; cpu++) {
    const pairs = cpu < paired;
    const first = pairs ? Math.floor(cpu / 2) * 2 : cpu;
    const text = pairs ? `${first},${first + 1}` : `${cpu}`;
    files[`/sys/devices/system/cpu/cpu${cpu}/topology/thread_siblings_list`] = text;
  }
  return files;
}

// The desktop: 8 P-cores with SMT (CPUs 0-15), 12 E-cores (16-27), no SMT on the E-cores.
const HYBRID_DESKTOP = fakeSys({
  "/sys/devices/system/cpu/online": "0-27",
  "/sys/devices/cpu_core/cpus": "0-15",
  "/sys/devices/cpu_atom/cpus": "16-27",
  ...siblingFiles(28, 16),
});

// A non-hybrid SMT machine: 8 cores, 16 threads, all in pairs.
const PLAIN_SMT = fakeSys({
  "/sys/devices/system/cpu/online": "0-15",
  ...siblingFiles(16, 16),
});

// A non-hybrid machine with 40 physical cores (no SMT): the default set's worker count is capped at 16.
const WIDE = fakeSys({
  "/sys/devices/system/cpu/online": "0-39",
  ...siblingFiles(40, 0),
});

function input(overrides: Partial<PlanInput>): PlanInput {
  return { platform: "linux", env: {}, hasTaskset: true, read: HYBRID_DESKTOP, ...overrides };
}

describe("CPU list text", () => {
  it("parses ranges and single CPUs, and formats them back as ranges", () => {
    expect(parseCpuList("0-3,8, 10")).toEqual([0, 1, 2, 3, 8, 10]);
    expect(formatCpuList([0, 1, 2, 3, 8, 10, 11])).toBe("0-3,8,10-11");
    expect(formatCpuList(parseCpuList("8-27"))).toBe("8-27");
  });

  it("rejects text that is not a CPU list, naming it", () => {
    expect(() => parseCpuList("3-1")).toThrow('not a CPU list: "3-1"');
    expect(() => parseCpuList("a")).toThrow("not a CPU list");
  });
});

describe("detected sets", () => {
  it("pins the desktop's hybrid layout: timing on the first four P-cores, the rest on everything else", () => {
    const plan = planCpuSets(input({}));
    expect(renderPlan(plan)).toBe("TIMING_CPUS=0-7 DEFAULT_CPUS=8-27 TIMING_WORKERS=4 DEFAULT_WORKERS=16 PIN=1");
  });

  it("pins a plain SMT machine by physical cores, with two timing cores when only eight exist", () => {
    const plan = planCpuSets(input({ read: PLAIN_SMT }));
    expect(renderPlan(plan)).toBe("TIMING_CPUS=0-7 DEFAULT_CPUS=8-15 TIMING_WORKERS=4 DEFAULT_WORKERS=4 PIN=1");
  });

  it("caps the default set's workers at 16 physical cores", () => {
    const plan = planCpuSets(input({ read: WIDE }));
    expect(plan.timingWorkers).toBe(4);
    expect(plan.defaultWorkers).toBe(16);
  });

  it("does not pin a machine with fewer than four physical P-cores", () => {
    const small = fakeSys({ "/sys/devices/system/cpu/online": "0-2", ...siblingFiles(3, 0) });
    expect(renderPlan(planCpuSets(input({ read: small })))).toBe(
      "TIMING_CPUS= DEFAULT_CPUS= TIMING_WORKERS= DEFAULT_WORKERS= PIN=0",
    );
  });
});

describe("environment overrides", () => {
  it("replaces the detected sets and worker counts", () => {
    const plan = planCpuSets(
      input({
        env: {
          GEMMY_TIMING_CPUS: "0-3",
          GEMMY_BROWSER_CPUS: "4-27",
          GEMMY_TIMING_WORKERS: "2",
          GEMMY_BROWSER_WORKERS: "6",
        },
      }),
    );
    expect(renderPlan(plan)).toBe("TIMING_CPUS=0-3 DEFAULT_CPUS=4-27 TIMING_WORKERS=2 DEFAULT_WORKERS=6 PIN=1");
  });

  it("takes the default set as the rest of the machine when only the timing set is given", () => {
    const plan = planCpuSets(input({ env: { GEMMY_TIMING_CPUS: "0-1" } }));
    expect(renderPlan(plan)).toBe("TIMING_CPUS=0-1 DEFAULT_CPUS=2-27 TIMING_WORKERS=1 DEFAULT_WORKERS=16 PIN=1");
  });

  it("turns pinning off with GEMMY_PIN=0, leaving the worker counts to the environment", () => {
    expect(renderPlan(planCpuSets(input({ env: { GEMMY_PIN: "0" } })))).toBe(
      "TIMING_CPUS= DEFAULT_CPUS= TIMING_WORKERS= DEFAULT_WORKERS= PIN=0",
    );
    expect(renderPlan(planCpuSets(input({ env: { GEMMY_PIN: "0", GEMMY_BROWSER_WORKERS: "3" } })))).toBe(
      "TIMING_CPUS= DEFAULT_CPUS= TIMING_WORKERS= DEFAULT_WORKERS=3 PIN=0",
    );
  });

  it("refuses overlapping sets", () => {
    expect(() => planCpuSets(input({ env: { GEMMY_TIMING_CPUS: "0-7", GEMMY_BROWSER_CPUS: "6-27" } }))).toThrow(
      "overlap on 6-7",
    );
  });

  it("refuses a worker count that is not a whole number", () => {
    expect(() => planCpuSets(input({ env: { GEMMY_TIMING_WORKERS: "two" } }))).toThrow("GEMMY_TIMING_WORKERS");
  });
});

describe("machines that cannot pin", () => {
  it("prints PIN=0 on macOS, where there is no taskset", () => {
    const plan = planCpuSets(input({ platform: "darwin", hasTaskset: false, read: () => undefined }));
    expect(renderPlan(plan)).toBe("TIMING_CPUS= DEFAULT_CPUS= TIMING_WORKERS= DEFAULT_WORKERS= PIN=0");
  });

  it("throws when GEMMY_PIN=1 is asked of a machine that cannot pin", () => {
    expect(() => planCpuSets(input({ platform: "darwin", hasTaskset: false, env: { GEMMY_PIN: "1" } }))).toThrow(
      "GEMMY_PIN=1 needs Linux",
    );
  });
});
