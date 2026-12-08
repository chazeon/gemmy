import { type SceneConfig } from "@/build/config/config";
import { type MachineOptions } from "@/build/engine/machines/hysteresis";
import { type FrameCandidates } from "@/build/engine/run-candidates";
import { farMaskOf, Kind, MachineSet } from "@/build/engine/run-machines";
import { type Run } from "@/build/engine/types";
import { type Site } from "@/build/rules/sites";
import { directedKey, pairKey } from "../machines/distances";
import { type LinkRuns } from "../machines/links";
import { type PairRuns } from "../machines/rules";

// The run's machines (§5): each frame's candidates with its far mask, and the settled runs of the bond, cluster and link
// machines under one set of options (h and m).
export interface Machines {
  candidates: readonly FrameCandidates[];
  far: Uint8Array[];
  bonds: PairRuns[];
  clusters: PairRuns[];
  links: LinkRuns[];
}

// Whether a cluster rule names the pair: both atoms match its atoms, and neither is excepted.
// The machines of a run's candidates (§5): the far masks, and every machine's runs under the options' h and m. The runs come
// in the order their pairs first appear (frame by frame, each frame's pairs in its order), a pair's machines in the order
// they are bound.
export function machinesFrom(
  config: SceneConfig,
  sites: Site[],
  candidates: readonly FrameCandidates[],
  options: MachineOptions,
): Machines {
  const machines = new MachineSet({ config, sites, options, frameCount: candidates.length });
  candidates.forEach((frame, k) => {
    for (let p = 0; p < frame.pairs.distance.length; p++) machines.step(k, frame.pairs, p);
    machines.bank.endFrame(k);
  });
  const settled = machines.bank.finish();
  const found: Pick<Machines, "bonds" | "clusters" | "links"> = { bonds: [], clusters: [], links: [] };
  for (let machine = 0; machine < machines.bank.count; machine++) {
    const from = settled.first[machine];
    const to = settled.first[machine + 1];
    if (from === to) continue;
    const runs: Run[] = [];
    for (let run = from; run < to; run++) runs.push({ start: settled.starts[run], end: settled.ends[run] });
    const pair = machines.pairOf[machine];
    const i = machines.pairs.i[pair];
    const j = machines.pairs.j[pair];
    const S: [number, number, number] = [
      machines.pairs.shift[3 * pair],
      machines.pairs.shift[3 * pair + 1],
      machines.pairs.shift[3 * pair + 2],
    ];
    const rule = machines.ruleOf[machine];
    const kind = machines.kindOf[machine] as Kind;
    if (kind === Kind.Bond) found.bonds.push({ pair: pairKey(i, j, S), rule, runs });
    else if (kind === Kind.Cluster) found.clusters.push({ pair: pairKey(i, j, S), rule, runs });
    else found.links.push(linkOf({ i, j, S }, { kind, rule, runs }));
  }
  return { candidates, far: candidates.map((frame) => farMaskOf(frame, sites.length)), ...found };
}

// A link's runs: the center is the pair's i going forward and its j going back, the ligand shifted by S or by -S.
export function linkOf(
  pair: { i: number; j: number; S: [number, number, number] },
  link: { kind: Kind; rule: number; runs: Run[] },
): LinkRuns {
  const { i, j, S } = pair;
  const { kind, rule, runs } = link;
  const forward = kind === Kind.Forward;
  const n: [number, number, number] = forward ? S : [-S[0], -S[1], -S[2]];
  const center = { atom: forward ? i : j, n: [0, 0, 0] as [number, number, number] };
  const ligand = { atom: forward ? j : i, n };
  return { key: `${directedKey(center, ligand)}#${rule}`, center, ligand, rule, runs };
}
