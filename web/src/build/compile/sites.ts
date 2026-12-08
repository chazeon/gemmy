// The base sites of a structure: the atoms before the window, labeled and snapped. The engine's one-frame compile reads them
// (engine/frame-facts.ts).

import { resolvedPeriodic, type SceneConfig } from "@/build/config/config";
import { bondCutoff } from "@/build/rules/bonds";
import { type LatticeRows } from "@/build/rules/lattice";
import { buildSites, snapSites } from "@/build/rules/sites";
import { type NeighborSource, type Structure } from "@/read/structure/structure";
import { applyLabelElements, applyLabels, type LabelMap } from "./labels";
import { type FileAtoms } from "./selection";

// The atoms before the window: one site each (none for a far atom at the bond search cutoff: it is not drawn), with their
// labels and elements, snapped on the periodic axes. `byIndex` holds them unshifted: the origin of every image. `file` is what
// a ref needs to name a missing atom: the file's atom count and the far atoms.
export function baseSitesOf(structure: Structure, source: NeighborSource, config: SceneConfig, labels?: LabelMap) {
  const cell: LatticeRows = source.cell;
  const periodic = resolvedPeriodic(config.cell, structure.pbc);
  const far = source.far(bondCutoff(config, true));
  const built = buildSites(structure, source, far);
  const labeled = applyLabelElements(applyLabels(built, labels ?? {}), config.labels.elements);
  const baseSites = snapSites(labeled, cell, config.cell.eps, periodic);
  return {
    cell,
    periodic,
    labeled,
    baseSites,
    byIndex: new Map(baseSites.map((site) => [site.index, site] as const)),
    file: { count: structure.atoms.length, far } satisfies FileAtoms,
  };
}
