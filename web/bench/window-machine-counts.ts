import { type SceneConfig } from "@/build/config/config";
import { type Ligand } from "@/build/engine/run-epochs";
import { Kind } from "@/build/engine/run-machines";
import { type RunMeasurement } from "@/build/engine/run-measurement";

interface Machine {
  kind: Kind;
  rule: number;
  transitions: number[];
}

interface BandStreak {
  last: number;
  length: number;
}

interface EpochStart {
  frame: number;
  ligands: string;
}

export class MachineCounts implements RunMeasurement {
  readonly machines = new Map<number, Machine>();
  readonly epochs = new Map<string, EpochStart[]>();
  readonly longestBand = new Map<number, number>();
  epochCount = 0;
  hullCount = 0;
  readonly band?: RunMeasurement["band"];

  constructor(readonly fullHistory: boolean) {
    if (!fullHistory) return;
    const streaks = new Map<number, BandStreak>();
    this.band = (machine, pair, frame) => {
      let streak = streaks.get(machine);
      if (streak === undefined) {
        streak = { last: -2, length: 0 };
        streaks.set(machine, streak);
      }
      streak.length = frame === streak.last + 1 ? streak.length + 1 : 1;
      streak.last = frame;
      if (streak.length > (this.longestBand.get(pair) ?? 0)) this.longestBand.set(pair, streak.length);
    };
  }

  transition(machine: number, kind: Kind, rule: number, frame: number): void {
    let known = this.machines.get(machine);
    if (known === undefined) {
      known = { kind, rule, transitions: [] };
      this.machines.set(machine, known);
    }
    known.transitions.push(frame);
  }

  epoch(frame: number, center: number, rule: number, ligands: readonly Ligand[]): void {
    const owner = `${center}#${rule}`;
    const runs = this.epochs.get(owner) ?? [];
    runs.push({ frame, ligands: ligands.map(({ atom, shift }) => `${atom}:${shift.join(",")}`).join(";") });
    this.epochs.set(owner, runs);
    this.epochCount += Number(ligands.length > 0);
  }

  hull(): void {
    this.hullCount += 1;
  }
}

// Time in the XOR of two streams of on/off transitions for the same machine.
function differentFrames(a: readonly number[], b: readonly number[], frameCount: number): number {
  let i = 0;
  let j = 0;
  let previous = 0;
  let changed = 0;
  for (;;) {
    const at = Math.min(a[i] ?? frameCount, b[j] ?? frameCount);
    if ((i + j) % 2 === 1) changed += at - previous;
    if (at === frameCount) return changed;
    previous = at;
    if (a[i] === at) i++;
    if (b[j] === at) j++;
  }
}

function ruleRows(length: number) {
  return Array.from({ length }, (_, rule) => ({ rule, machineFrames: 0, machines: 0 }));
}

export function machineDifferences(config: SceneConfig, baseline: MachineCounts, next: MachineCounts, frames: number) {
  const bonds = ruleRows(config.bonds.length);
  const clusters = ruleRows(config.clusters.length);
  const links = ruleRows(config.polyhedra.length);
  // Candidate binding depends on the search and rule names. The five passes use identical candidates and machine ids.
  for (const id of new Set([...baseline.machines.keys(), ...next.machines.keys()])) {
    const a = baseline.machines.get(id);
    const b = next.machines.get(id);
    const { kind, rule } = (a ?? b)!;
    const row = (kind === Kind.Bond ? bonds : kind === Kind.Cluster ? clusters : links)[rule];
    const difference = differentFrames(a?.transitions ?? [], b?.transitions ?? [], frames);
    row.machineFrames += difference;
    row.machines += Number(difference > 0);
  }
  return { bonds, clusters, links };
}

function spans(runs: readonly EpochStart[], frames: number): Set<string> {
  return new Set(
    runs.flatMap(({ frame, ligands }, i) =>
      ligands === "" ? [] : [`${frame}/${runs[i + 1]?.frame ?? frames}/${ligands}`],
    ),
  );
}

export function epochDifferences(baseline: MachineCounts, next: MachineCounts, frames: number) {
  let removed = 0;
  let added = 0;
  for (const owner of new Set([...baseline.epochs.keys(), ...next.epochs.keys()])) {
    const before = spans(baseline.epochs.get(owner) ?? [], frames);
    const after = spans(next.epochs.get(owner) ?? [], frames);
    for (const epoch of before) removed += Number(!after.has(epoch));
    for (const epoch of after) added += Number(!before.has(epoch));
  }
  return { removed, added };
}
