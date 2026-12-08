// Test-only: the engine's machines as they were before they went numeric (engine/machines/bank.ts), kept as the reference the
// numeric machines are held to: one Float32 series per pair keyed by a string, each machine run over its whole series by
// holdRuns and debounceRuns (phase-4 contract §5), rules and links named per pair. Slow and simple on purpose.
import { type ClusterRule, type SceneConfig } from "@/build/config/config";
import { type FrameCandidates } from "@/build/engine/run-candidates";
import { type AtomImage, type Run } from "@/build/engine/types";
import { bondMatches } from "@/build/rules/bonds";
import { type Shift } from "@/build/rules/lattice";
import { isLigand, namesCenter } from "@/build/rules/polyhedra";
import { isExcepted, ruleNames, type Site } from "@/build/rules/sites";
import { directedKey, type PairKey, pairKey } from "./machines/distances";
import { type LinkRuns } from "./machines/links";
import { type PairRuns, type RuleWindow } from "./machines/rules";
import { type Machines } from "./oracle/run-machines";

export interface PairSeries {
  readonly frameCount: number;
  readonly distances: ReadonlyMap<PairKey, Float32Array>;
}

export interface Window {
  min: number;
  max: number;
}

export interface Link {
  center: AtomImage;
  ligand: AtomImage;
  rule: RuleWindow;
}

// The raw runs of one machine over a series, half-open and in frame order.
export function holdRuns(distances: Float32Array, window: Window, hysteresis: number, framesInWindow: number): Run[] {
  const min = Math.fround(window.min);
  const max = Math.fround(window.max);
  const low = Math.fround(window.min / (1 + hysteresis));
  const high = Math.fround(window.max * (1 + hysteresis));
  const runs: Run[] = [];
  let open = -1;
  for (let frame = 0; frame < distances.length; frame++) {
    let drawn = false;
    const first = Math.max(0, frame - framesInWindow + 1);
    for (let decision = frame; decision >= first; decision--) {
      const distance = distances[decision];
      if (min <= distance && distance <= max) {
        drawn = true;
        break;
      }
      if (!(low <= distance && distance <= high)) break;
    }
    if (drawn && open < 0) open = frame;
    else if (!drawn && open >= 0) {
      runs.push({ start: open, end: frame });
      open = -1;
    }
  }
  if (open >= 0) runs.push({ start: open, end: distances.length });
  return runs;
}

// Fill, then drop: a gap shorter than m is filled, and a run shorter than m is dropped unless it touches frame 0 or N.
export function debounceRuns(runs: Run[], m: number, frameCount: number): Run[] {
  const joined: Run[] = [];
  for (const run of runs) {
    const previous = joined[joined.length - 1];
    if (previous !== undefined && run.start - previous.end < m) {
      joined[joined.length - 1] = { start: previous.start, end: run.end };
    } else joined.push({ ...run });
  }
  return joined.filter((run) => run.end - run.start >= m || run.start === 0 || run.end === frameCount);
}

export function machineRuns(
  distances: Float32Array,
  window: Window,
  options: { hysteresis: number; debounce: number; window: number },
): Run[] {
  return debounceRuns(
    holdRuns(distances, window, options.hysteresis, options.window),
    options.debounce,
    distances.length,
  );
}

export function pairRuns(
  series: PairSeries,
  rulesOf: (pair: PairKey) => readonly RuleWindow[],
  options: { hysteresis: number; debounce: number; window: number },
): PairRuns[] {
  const found: PairRuns[] = [];
  for (const [pair, distances] of series.distances) {
    for (const rule of rulesOf(pair)) {
      const runs = machineRuns(distances, rule, options);
      if (runs.length > 0) found.push({ pair, rule: rule.rule, runs });
    }
  }
  return found;
}

export function linkRuns(
  series: PairSeries,
  links: readonly Link[],
  options: { hysteresis: number; debounce: number; window: number },
): LinkRuns[] {
  const found: LinkRuns[] = [];
  for (const link of links) {
    const key = directedKey(link.center, link.ligand);
    const distances = series.distances.get(key);
    if (distances === undefined) continue;
    const runs = machineRuns(distances, link.rule, options);
    if (runs.length > 0) {
      found.push({
        key: `${key}#${link.rule.rule}`,
        center: link.center,
        ligand: link.ligand,
        rule: link.rule.rule,
        runs,
      });
    }
  }
  return found;
}

interface Named {
  bonds: Map<PairKey, RuleWindow[]>;
  clusters: Map<PairKey, RuleWindow[]>;
  links: Link[];
}

function uniquePairs(candidates: readonly FrameCandidates[]): { i: number; j: number; shift: Shift }[] {
  const seen = new Map<PairKey, { i: number; j: number; shift: Shift }>();
  for (const frame of candidates) {
    const { i, j, shift } = frame.pairs;
    for (let p = 0; p < i.length; p++) {
      const S: Shift = [shift[3 * p], shift[3 * p + 1], shift[3 * p + 2]];
      const key = pairKey(i[p], j[p], S);
      if (!seen.has(key)) seen.set(key, { i: i[p], j: j[p], shift: S });
    }
  }
  return [...seen.values()];
}

function clusterNames(rule: ClusterRule, a: Site, b: Site): boolean {
  if (isExcepted(rule.except, a) || isExcepted(rule.except, b)) return false;
  return ruleNames(rule.match, rule.atoms, a) && ruleNames(rule.match, rule.atoms, b);
}

function linksOf(config: SceneConfig, sites: Site[], center: number, ligand: number, S: Shift): Link[] {
  return config.polyhedra.flatMap((rule, r): Link[] =>
    rule.visible && namesCenter(rule, sites[center]) && isLigand(rule, sites[ligand])
      ? [
          {
            center: { atom: center, n: [0, 0, 0] },
            ligand: { atom: ligand, n: S },
            rule: { rule: r, min: rule.min_distance, max: rule.max_distance },
          },
        ]
      : [],
  );
}

function namedBy(config: SceneConfig, sites: Site[], candidates: readonly FrameCandidates[]): Named {
  const named: Named = { bonds: new Map(), clusters: new Map(), links: [] };
  for (const { i, j, shift } of uniquePairs(candidates)) {
    const a = sites[i];
    const b = sites[j];
    const key = pairKey(i, j, shift);
    const bonds = config.bonds.flatMap((rule, r): RuleWindow[] =>
      rule.visible && bondMatches(rule, a, b) ? [{ rule: r, min: rule.min_distance, max: rule.max_distance }] : [],
    );
    if (bonds.length > 0) named.bonds.set(key, bonds);
    const clusters = config.clusters.flatMap((rule, r): RuleWindow[] =>
      rule.visible && clusterNames(rule, a, b) ? [{ rule: r, min: rule.min_distance, max: rule.max_distance }] : [],
    );
    if (clusters.length > 0) named.clusters.set(key, clusters);
    const back: Shift = [-shift[0], -shift[1], -shift[2]];
    named.links.push(...linksOf(config, sites, i, j, shift), ...linksOf(config, sites, j, i, back));
  }
  return named;
}

function seriesOf(candidates: readonly FrameCandidates[]): PairSeries {
  const distances = new Map<PairKey, Float32Array>();
  const put = (key: PairKey, k: number, distance: number) => {
    const series = distances.get(key) ?? new Float32Array(candidates.length).fill(Number.NaN);
    series[k] = distance;
    distances.set(key, series);
  };
  candidates.forEach((frame, k) => {
    const { i, j, shift, distance } = frame.pairs;
    for (let p = 0; p < distance.length; p++) {
      const S: Shift = [shift[3 * p], shift[3 * p + 1], shift[3 * p + 2]];
      const back: Shift = [-S[0], -S[1], -S[2]];
      put(pairKey(i[p], j[p], S), k, distance[p]);
      put(directedKey({ atom: i[p], n: [0, 0, 0] }, { atom: j[p], n: S }), k, distance[p]);
      put(directedKey({ atom: j[p], n: [0, 0, 0] }, { atom: i[p], n: back }), k, distance[p]);
    }
  });
  return { frameCount: candidates.length, distances };
}

// The reference machines of a run's candidates: what machinesFrom must give, runs and order.
export function referenceMachines(
  config: SceneConfig,
  sites: Site[],
  candidates: readonly FrameCandidates[],
  options: { hysteresis: number; debounce: number; window: number },
): Machines {
  const far = candidates.map((frame) => {
    const mask = new Uint8Array(sites.length);
    for (const atom of frame.far) mask[atom] = 1;
    return mask;
  });
  const series = seriesOf(candidates);
  const named = namedBy(config, sites, candidates);
  return {
    candidates,
    far,
    bonds: pairRuns(series, (pair) => named.bonds.get(pair) ?? [], options),
    clusters: pairRuns(series, (pair) => named.clusters.get(pair) ?? [], options),
    links: linkRuns(series, named.links, options),
  };
}
