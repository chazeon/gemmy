// Steps the numeric machines and holds their finalized transitions until the stage readers consume them.
import { type SceneConfig } from "@/build/config/config";
import { type Site } from "@/build/rules/sites";
import { type Vec3 } from "@/core/model/ids";
import { type StageChanges } from "./interval-mirror";
import { type MachineOptions } from "./machines/hysteresis";
import { type FrameCandidates, type SkinSearch } from "./run-candidates";
import { Kind, MachineSet } from "./run-machines";
import { type RunMeasurement } from "./run-measurement";

// A polyhedron link that starts or ends: the center, the ligand and the ligand's shift from the center.
export interface LinkHold {
  machine: number;
  center: number;
  ligand: number;
  shift: Vec3;
  rule: number;
  on: boolean;
}

type FrameHolds = Pick<StageChanges, "bonds" | "clusters"> & { links: LinkHold[] };

export class StreamMachines {
  private readonly set: MachineSet;
  touched = 0;
  emitted = 0;
  private readonly holds = new Map<number, FrameHolds>();

  constructor(
    config: SceneConfig,
    sites: Site[],
    private readonly options: MachineOptions & { measurement?: RunMeasurement },
  ) {
    const { measurement } = options;
    this.set = new MachineSet({
      config,
      sites,
      options,
      frameCount: Infinity,
      publish: true,
      measureBand: measurement?.band,
    });
  }

  get finalThrough(): number {
    return this.set.bank.finalThrough;
  }

  step(k: number, candidates: FrameCandidates, skin?: SkinSearch): void {
    const { pairs } = candidates;
    this.touched += pairs.distance.length;
    for (let p = 0; p < pairs.distance.length; p++) {
      const row = skin?.rows[p] ?? p;
      let bound = skin === undefined ? 0 : skin.pairIds[row];
      if (bound === 0) {
        bound = this.set.intern(pairs, p) + 1;
        if (skin !== undefined) skin.pairIds[row] = bound;
      }
      this.set.stepPair(k, bound - 1, pairs.distance[p]);
    }
    this.set.bank.endFrame(k);
    this.collect();
  }

  finish(count: number): void {
    this.set.bank.finish(count);
    this.collect();
  }

  take(k: number): FrameHolds | undefined {
    const holds = this.peek(k);
    this.holds.delete(k);
    return holds;
  }

  peek(k: number): FrameHolds | undefined {
    return this.holds.get(k);
  }

  private collect(): void {
    const { bank, pairs, pairOf, kindOf, ruleOf } = this.set;
    this.emitted += bank.eventCount;
    for (let e = 0; e < bank.eventCount; e++) {
      const machine = bank.eventMachine[e];
      const frame = bank.eventFrame[e];
      const on = bank.eventOn[e] === 1;
      const pair = pairOf[machine];
      const i = pairs.i[pair];
      const j = pairs.j[pair];
      const S: Vec3 = [pairs.shift[3 * pair], pairs.shift[3 * pair + 1], pairs.shift[3 * pair + 2]];
      let holds = this.holds.get(frame);
      if (holds === undefined) {
        holds = { bonds: [], clusters: [], links: [] };
        this.holds.set(frame, holds);
      }
      const kind = kindOf[machine] as Kind;
      const rule = ruleOf[machine];
      this.options.measurement?.transition(machine, kind, rule, frame, on);
      if (kind === Kind.Bond || kind === Kind.Cluster) {
        const hold = { machine, i, j, S, rule, on };
        (kind === Kind.Bond ? holds.bonds : holds.clusters).push(hold);
      } else {
        const forward = kind === Kind.Forward;
        const shift: Vec3 = forward ? S : [-S[0], -S[1], -S[2]];
        holds.links.push({ machine, center: forward ? i : j, ligand: forward ? j : i, shift, rule, on });
      }
    }
    bank.clearEvents();
  }
}
