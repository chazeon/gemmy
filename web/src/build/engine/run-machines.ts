import { type ClusterRule, type SceneConfig } from "@/build/config/config";
import { bondMatches } from "@/build/rules/bonds";
import { isLigand, namesCenter } from "@/build/rules/polyhedra";
import { isExcepted, ruleNames, type Site } from "@/build/rules/sites";
import { MachineBank } from "./machines/bank";
import { grown } from "./machines/grow";
import { type MachineOptions } from "./machines/hysteresis";
import { PairTable } from "./machines/pair-table";
import { type FrameCandidates, type FramePairs } from "./run-candidates";

// What a machine is: a bond rule on its pair, a cluster rule on its pair, or a polyhedron rule's link on its pair, forward
// (the pair's i the center) or back (its j the center).
export enum Kind {
  Bond,
  Cluster,
  Forward,
  Back,
}

// The machines of a run: the bank, and for each machine its pair, its kind and its rule; for each pair its machines (a
// consecutive block of ids).
export class MachineSet {
  readonly bank: MachineBank;
  readonly pairs = new PairTable();
  private firstOfPair = new Int32Array(64);
  private countOfPair = new Int32Array(64);
  pairOf = new Int32Array(64);
  kindOf = new Uint8Array(64);
  ruleOf = new Int32Array(64);

  private readonly config: SceneConfig;
  private readonly sites: Site[];

  // `frameCount` is N for a whole run, and Infinity for a stream, whose bank publishes its runs as events.
  constructor(run: {
    config: SceneConfig;
    sites: Site[];
    options: MachineOptions;
    frameCount: number;
    publish?: boolean;
    measureBand?: (machine: number, pair: number, frame: number) => void;
  }) {
    this.config = run.config;
    this.sites = run.sites;
    const { measureBand } = run;
    this.bank = new MachineBank(run.options, run.frameCount, {
      publish: run.publish,
      measureBand: measureBand && ((machine, frame) => measureBand(machine, this.pairOf[machine], frame)),
    });
  }

  // The machines of pair p of a frame's list on frame k, at its distance; its rules are bound when the pair is new.
  step(k: number, list: FramePairs, p: number): void {
    this.stepPair(k, this.intern(list, p), list.distance[p]);
  }

  intern(list: FramePairs, p: number): number {
    const before = this.pairs.size;
    const id = this.pairs.intern(list, p);
    if (this.pairs.size > before) this.bind(id);
    return id;
  }

  stepPair(k: number, id: number, distance: number): void {
    const first = this.firstOfPair[id];
    const end = first + this.countOfPair[id];
    for (let machine = first; machine < end; machine++) this.bank.step(k, machine, distance);
  }

  // Binds the rules that name a new pair: its bond rules, its cluster rules, then each polyhedron rule's link both ways.
  private bind(id: number): void {
    if (id >= this.firstOfPair.length) {
      this.firstOfPair = grown(this.firstOfPair, id + 1);
      this.countOfPair = grown(this.countOfPair, id + 1);
    }
    const { config, sites, pairs } = this;
    const a = sites[pairs.i[id]];
    const b = sites[pairs.j[id]];
    this.firstOfPair[id] = this.bank.count;
    config.bonds.forEach((rule, r) => {
      if (rule.visible && bondMatches(rule, a, b))
        this.addMachine({ pair: id, kind: Kind.Bond, rule: r, window: rule });
    });
    config.clusters.forEach((rule, r) => {
      if (rule.visible && clusterNames(rule, a, b))
        this.addMachine({ pair: id, kind: Kind.Cluster, rule: r, window: rule });
    });
    config.polyhedra.forEach((rule, r) => {
      if (rule.visible && namesCenter(rule, a) && isLigand(rule, b))
        this.addMachine({ pair: id, kind: Kind.Forward, rule: r, window: rule });
    });
    config.polyhedra.forEach((rule, r) => {
      if (rule.visible && namesCenter(rule, b) && isLigand(rule, a))
        this.addMachine({ pair: id, kind: Kind.Back, rule: r, window: rule });
    });
    this.countOfPair[id] = this.bank.count - this.firstOfPair[id];
  }

  private addMachine(machine: {
    pair: number;
    kind: Kind;
    rule: number;
    window: { min_distance: number; max_distance: number };
  }): void {
    const { pair, kind, rule, window } = machine;
    const id = this.bank.add({ min: window.min_distance, max: window.max_distance });
    if (id >= this.pairOf.length) {
      this.pairOf = grown(this.pairOf, id + 1);
      this.kindOf = grown(this.kindOf, id + 1);
      this.ruleOf = grown(this.ruleOf, id + 1);
    }
    this.pairOf[id] = pair;
    this.kindOf[id] = kind;
    this.ruleOf[id] = rule;
  }
}

function clusterNames(rule: ClusterRule, a: Site, b: Site): boolean {
  if (isExcepted(rule.except, a) || isExcepted(rule.except, b)) return false;
  return ruleNames(rule.match, rule.atoms, a) && ruleNames(rule.match, rule.atoms, b);
}

// The far atoms of a frame as a mask over the atoms (1 when far).
export function farMaskOf(frame: FrameCandidates, atomCount: number): Uint8Array {
  const mask = new Uint8Array(atomCount);
  for (const atom of frame.far) mask[atom] = 1;
  return mask;
}
