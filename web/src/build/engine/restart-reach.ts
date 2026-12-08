import { type SceneConfig, withPbc } from "@/build/config/config";
import { keepCenteredOf, wholeMoleculesOf } from "@/build/config/config-kind";
import { bondCutoff } from "@/build/rules/bonds";
import { limitsOf, windowFor } from "./frame-facts";
import { machineOptionsOf, type RunOptions, type StreamSource } from "./run";
import { candidatePolicyOf } from "./run-candidates";
import { maxDistanceOf } from "./run-facts";
import { assemblyInputs, heldRule, lookInputs, machineInputs, siteInputs } from "./stage-inputs";
import { imageHoldLength } from "./window";

type Source = Omit<StreamSource, "search">;
type Reach = { lead: number; ahead: number };
type Modes = {
  fragments: boolean;
  centered: boolean;
  hulls: boolean;
  bonds: boolean;
  anchorLead?: number;
  pairs?: boolean;
  clusters?: boolean;
  links?: boolean;
  whole?: boolean;
};
type Timing = Modes & { windowLead: number; debounceLead: number };
export type Stage = keyof typeof stages;
export type StageDigests = Readonly<Record<Stage, string>>;
type Inputs = ReturnType<typeof resolveInputs>;
type Row = {
  input: (inputs: Inputs) => unknown;
  reads: (timing: Modes) => readonly string[];
  reach?: (timing: Timing) => readonly [number, number];
  waits?: (timing: Modes) => readonly string[];
};

export function hasDashAnchors(config: SceneConfig, options: RunOptions): boolean {
  const bonds = config.bonds.filter((r) => r.visible);
  return (
    bonds.length > 0 &&
    (options.paintAnchors !== false ||
      bonds.some((r) => r.style !== "solid") ||
      config.bond_styles.some((r) => r.style !== "solid"))
  );
}

function modesOf({ config, structure }: Source, options: RunOptions, from?: number): Modes {
  const centered = keepCenteredOf(config, structure);
  const whole = wholeMoleculesOf(config, structure);
  return {
    whole,
    fragments: options.history && config.bonds.length > 0 && (centered || whole),
    centered: options.history && centered,
    hulls: options.history && config.polyhedra.some((rule) => rule.visible && rule.topology_mode === "topology_locked"),
    bonds: options.history && hasDashAnchors(config, options),
    anchorLead: from === undefined ? undefined : from % config.motion.window,
    pairs: config.bonds.some((r) => r.visible),
    clusters: config.clusters.some((r) => r.visible),
    links: config.polyhedra.some((r) => r.visible),
  };
}

function resolveInputs(source: Source, options: RunOptions, farCutoff: number) {
  const { structure, labels, vectors } = source;
  const config = withPbc(source.config, structure);
  const timing = machineOptionsOf(config, options);
  const box = windowFor(config, config.cell.periodic);
  return {
    config,
    timing,
    farCutoff,
    labels,
    vectors,
    box,
    history: options.history,
    ...modesOf(source, options),
    kept: keepCenteredOf(config, structure),
  };
}

const machineReach = ({ windowLead, debounceLead }: Timing) =>
  [windowLead + 2 * debounceLead, 2 * debounceLead] as const;
function row(input: Row["input"], reads: Row["reads"] | readonly string[], reach?: Row["reach"]): Row {
  return { input, reads: typeof reads === "function" ? reads : () => reads, reach };
}

function machine(input: Row["input"], active: keyof Modes): Row {
  return row(input, ["sites"], (timing) => (timing[active] === false ? [0, 0] : machineReach(timing)));
}

const stages = {
  // Search reach is an implementation detail. The far cutoff and site names are shared inputs to the decisions.
  sites: row(({ config, labels, farCutoff }) => [siteInputs({ config, labels }), farCutoff], []),
  search: row(
    ({ config, timing }) => candidatePolicyOf(config, [], config.cell.periodic, timing.hysteresis),
    ["sites"],
  ),
  bonds: machine(({ config, timing }) => [timing, config.bonds.map(machineInputs.bonds)], "pairs"),
  links: machine(({ config, timing }) => [timing, config.polyhedra.map(machineInputs.links)], "links"),
  clusters: machine(({ config, timing }) => [timing, config.clusters.map(machineInputs.clusters)], "clusters"),
  groups: row(({ config }) => config.bonds.map(heldRule.bonds), ["sites"]),
  partition: {
    ...row(
      ({ timing, fragments }) => fragments && [timing.window, timing.debounce],
      ({ fragments }) => (fragments ? ["groups", "bonds"] : ["groups"]),
      ({ fragments, windowLead, debounceLead }) => (fragments ? [windowLead + debounceLead, debounceLead] : [0, 0]),
    ),
    // The banks advance under one watermark, even where a stage reads only bond decisions.
    waits: ({ fragments }: Modes) => (fragments ? ["links", "clusters"] : []),
  },
  centering: row(
    ({ kept, box, timing, config }) => kept && [box, timing.window, config.cell.eps],
    ({ centered }) => (centered ? ["partition"] : []),
    ({ centered, windowLead }) => [centered ? windowLead : 0, 0],
  ),
  images: row(
    ({ config, timing, box, whole }) => [
      box,
      config.cell.eps,
      timing.window,
      timing.debounce,
      imageHoldLength(timing.hysteresis, maxDistanceOf(config)),
      whole,
    ],
    ({ whole, fragments }) => ((whole ?? fragments) ? ["sites", "partition", "centering"] : ["sites", "centering"]),
    machineReach,
  ),
  placement: row(({ config }) => [limitsOf(config), config.cell.periodic, config.cell.eps], ["images", "centering"]),
  epochs: row(
    ({ config, history, timing }) => [
      history,
      config.polyhedra.map((r) => [
        r.min_coordination,
        r.max_coordination,
        r.topology_mode,
        r.topology_mode === "topology_locked" && timing.window,
      ]),
    ],
    ["links"],
    ({ hulls, windowLead }) => (hulls ? [windowLead, windowLead] : [0, 0]),
  ),
  assembly: row(assemblyInputs, ["bonds", "clusters", "placement", "epochs"]),
  anchors: row(
    ({ bonds, timing }) => bonds && timing.window,
    ({ bonds }) => (bonds ? ["assembly"] : []),
    ({ bonds, anchorLead, windowLead }) => [bonds ? (anchorLead ?? windowLead) : 0, 0],
  ),
  look: row(({ config }) => lookInputs(config), ["assembly", "anchors"]),
};
const stageOrder = Object.keys(stages) as Stage[];

export function restartReach({ window, debounce }: { window: number; debounce: number }, modes: Modes): Reach {
  const timings = {
    ...modes,
    clusters: modes.clusters ?? modes.pairs,
    windowLead: window - 1,
    debounceLead: Math.max(0, debounce - 1),
  };
  const reaches = new Map<Stage, Reach>();
  for (const stage of stageOrder) {
    const { reads, reach, waits } = stages[stage];
    const inputs = reads(modes).map((input) => reaches.get(input as Stage)!);
    const aheadOnly = (waits?.(modes) ?? []).map((input) => reaches.get(input as Stage)!.ahead);
    const [lead, ahead] = reach?.(timings) ?? [0, 0];
    reaches.set(stage, {
      lead: lead + Math.max(0, ...inputs.map((input) => input.lead)),
      ahead: ahead + Math.max(0, ...inputs.map((input) => input.ahead), ...aheadOnly),
    });
  }
  return reaches.get("look")!;
}

export function runReach(source: Source, options: RunOptions, from?: number): Reach {
  return restartReach(machineOptionsOf(source.config, options), modesOf(source, options, from));
}

// Exact canonical keys with each ancestor included once in table order. Keys are scoped to one read.
export function stageDigests(
  source: Source,
  options: RunOptions = { ...source.config.motion, history: true },
  farCutoff = bondCutoff(source.config),
): StageDigests {
  const inputs = resolveInputs(source, options, farCutoff);
  // Digests track centering inputs even when a one-frame compile bypasses history.
  const dependenciesOf = { ...inputs, centered: inputs.kept };
  const local = new Map<Stage, unknown>();
  const dependencies = new Map<Stage, Set<Stage>>();
  const digests = {} as Record<Stage, string>;
  for (const stage of stageOrder) {
    const { input, reads } = stages[stage];
    local.set(stage, input(inputs));
    const keys = new Set([stage, ...reads(dependenciesOf).flatMap((dep) => [...dependencies.get(dep as Stage)!])]);
    dependencies.set(stage, keys);
    digests[stage] = JSON.stringify(
      [...local].filter(([name]) => keys.has(name)),
      (_, value) =>
        value && typeof value === "object" && !Array.isArray(value)
          ? Object.fromEntries(
              Object.keys(value)
                .sort()
                .map((key) => [key, value[key]]),
            )
          : value,
    );
  }
  return digests;
}

export function changedStages(before: StageDigests, after: StageDigests): Stage[] {
  return stageOrder.filter((stage) => before[stage] !== after[stage]);
}
