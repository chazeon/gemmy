import { withPbc } from "@/build/config/config";
import { keepCenteredOf, wholeMoleculesOf } from "@/build/config/config-kind";
import { heldAt } from "@/build/engine/block-checkpoint";
import { type IntervalOptions } from "@/build/engine/interval-run";
import { stageDigests } from "@/build/engine/restart-reach";
import { type StreamSource } from "@/build/engine/run";
import { heldRule, siteInputs } from "@/build/engine/stage-inputs";
import { bondCutoff } from "@/build/rules/bonds";
import { sameValue } from "@/core/lib/same-value";
import { drawingConfig } from "./drawing-config";
import { type PreviewSeed } from "./run-protocol";

export function restoreAt(
  source: Omit<StreamSource, "search">,
  held: PreviewSeed,
  frame: number,
): Pick<IntervalOptions, "restoreHeld" | "translation" | "reusePlacement" | "restoredBondLengths"> {
  const { checkpoint } = held;
  const previous = { ...source, ...held.previous, config: drawingConfig(held.previous.config) };
  const oldFar = bondCutoff(previous.config);
  const newFar = bondCutoff(source.config);
  // A larger positive cutoff can only remove far flags. Empty masks remain empty over the recorded lead-in.
  const farCutoff = checkpoint?.block[0] === 1 && oldFar > 0 && newFar >= oldFar ? newFar : oldFar;
  const before = stageDigests(previous, undefined, farCutoff);
  const after = stageDigests(source);
  const { motion: oldMotion } = previous.config;
  const { motion: newMotion } = source.config;
  const sameTiming =
    oldMotion.hysteresis === newMotion.hysteresis &&
    oldMotion.debounce === newMotion.debounce &&
    oldMotion.window === newMotion.window;
  const sameHolds = sameTiming && before.sites === after.sites;
  const matches = <T>(old: T[], next: T[], key: (rule: T) => unknown) =>
    next.map((rule, i) => sameHolds && sameRule(old[i], rule, key));
  const bonds = matches(previous.config.bonds, source.config.bonds, heldRule.bonds);
  const clusters = matches(previous.config.clusters, source.config.clusters, heldRule.clusters);
  const hulls = matches(previous.config.polyhedra, source.config.polyhedra, heldRule.polyhedra);
  const ruleCount = previous.config.polyhedra.length;
  const placed = before.placement === after.placement;
  // A group's eligible images depend on its members, including far flags earlier in the anchor block.
  const groupPlacement = [previous, source].some(
    ({ config, structure }) => keepCenteredOf(config, structure) || wholeMoleculesOf(config, structure),
  );
  const restoredBondLengths =
    sameTiming &&
    (!groupPlacement || placed) &&
    held.bondLengths?.length &&
    sameValue(anchorSites(previous), anchorSites(source))
      ? new Map(
          held.bondLengths
            .filter(({ rule }) => sameRule(previous.config.bonds[rule], source.config.bonds[rule], heldRule.bonds))
            .map(({ key, length }) => [key, length]),
        )
      : undefined;
  if (checkpoint === undefined || (!placed && ![...bonds, ...clusters, ...hulls].includes(true)))
    return { restoredBondLengths };
  const merge = <T extends { rule: number }>(kept: boolean[], saved: T[], fresh: T[]) =>
    saved.filter(({ rule }) => kept[rule]).concat(fresh.filter(({ rule }) => !kept[rule]));
  return {
    restoredBondLengths,
    reusePlacement: placed,
    translation: placed ? checkpoint.translation : undefined,
    restoreHeld(images, fresh) {
      const saved = heldAt(checkpoint.block, { frame, ruleCount, images, keepHulls: hulls });
      return {
        far: fresh.far,
        placed: placed ? saved.placed : fresh.placed,
        bonds: merge(bonds, saved.bonds, fresh.bonds).map((edge, machine) => ({ ...edge, machine })),
        clusters: merge(clusters, saved.clusters, fresh.clusters).map((edge, machine) => ({ ...edge, machine })),
        occurrences: merge(hulls, saved.occurrences, fresh.occurrences),
      };
    },
  };
}

function sameRule<T>(before: T | undefined, after: T | undefined, key: (rule: T) => unknown): boolean {
  return before !== undefined && after !== undefined && sameValue(key(before), key(after));
}

function anchorSites(source: Omit<StreamSource, "search">) {
  return siteInputs({ ...source, config: withPbc(source.config, source.structure) });
}
