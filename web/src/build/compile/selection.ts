// Selection: restrict the base set by label, index or polyhedron shell, and the one check every atom reference passes
// (compile/selection.py).

import {
  type AtomRef,
  type PolyhedronRule,
  resolvedPeriodic,
  type SceneConfig,
  type SelectConfig,
} from "@/build/config/config";
import { type NeighborGraph, siteAt } from "@/build/rules/bonds";
import { type LatticeRows } from "@/build/rules/lattice";
import { windowTest } from "@/build/rules/pair-test";
import { findPolyhedra } from "@/build/rules/polyhedra";
import { nameMatches, type PointKey, pointKey, type Site, translate, wrapSites } from "@/build/rules/sites";
import { type FarMask } from "@/core/model/atoms";
import { type Vec3 } from "@/core/model/ids";
import { parseSiteRef, SelectionError } from "@/read/structure/atom-identity";

type Periodic = readonly [boolean, boolean, boolean];

const AXES = ["a", "b", "c"] as const;

// The file's atoms as a ref names them: how many there are, and which are far (no site, so not drawn).
export interface FileAtoms {
  count: number;
  far: FarMask;
}

declare const checkedRef: unique symbol;

// An atom reference that checkRef accepted (change 19): its atom, and its shift in whole cells from the wrapped copy (null
// for the atom itself). Only checkRef makes one, so a resolver typed with CheckedRef cannot take a raw ref.
export type CheckedRef = { readonly index: number; readonly shift: Vec3 | null; readonly [checkedRef]: true };

// The refs of a config, each checked: the highlight's centers, the select's shell and the displacements' shells, in
// config order.
export interface CheckedRefs {
  highlight: CheckedRef[];
  select: CheckedRef | null;
  displacements: CheckedRef[];
}

// The error for an atom a ref names that has no site: it is far outside the cell, or else not in the file (`absent` says so).
function missingAtom(index: number, file: FileAtoms, absent: string): SelectionError {
  if (file.far.atoms.includes(index)) return new SelectionError(`atom ${index} is far outside the cell and not drawn`);
  return new SelectionError(absent);
}

// The ref, parsed and checked (change 19): a shift may run only along a periodic axis. The error names `field`, the
// config's path to the ref (`highlight.shell_of[1]`).
export function checkRef(ref: AtomRef, field: string, periodic: Periodic): CheckedRef {
  let parsed: [number, Vec3 | null];
  try {
    parsed = parseSiteRef(ref);
  } catch (error) {
    throw new SelectionError(`${field}: ${(error as Error).message}`);
  }
  const [index, shift] = parsed;
  shift?.forEach((step, axis) => {
    if (step !== 0 && !periodic[axis]) {
      throw new SelectionError(`${field}: '${ref}' shifts along ${AXES[axis]}, an open axis`);
    }
  });
  return { index, shift } as CheckedRef;
}

// The refs one `shell_of` value names, checked: a list's items are `field[i]`, one value is `field` itself.
function fieldRefs(field: string, value: AtomRef | AtomRef[] | null | undefined, periodic: Periodic): CheckedRef[] {
  if (value === null || value === undefined) return [];
  if (Array.isArray(value)) return value.map((ref, i) => checkRef(ref, `${field}[${i}]`, periodic));
  return [checkRef(value, field, periodic)];
}

// Every ref of the config, checked against the source facts before a read or a revision is compiled (change 19). The axes
// are those `cells.periodic` or the file's pbc make periodic; a made-up box's axes are all open, so a config that makes one
// periodic is an error naming `cells.periodic`.
export function checkRefs(config: SceneConfig, pbc: readonly boolean[], madeUp: boolean): CheckedRefs {
  const periodic = resolvedPeriodic(config.cell, pbc);
  const openAxis = periodic.indexOf(true);
  if (madeUp && openAxis >= 0) {
    throw new SelectionError(
      `cells.periodic: a made-up box has open axes, so axis ${AXES[openAxis]} cannot be periodic`,
    );
  }
  const shell = config.select.shell_of;
  return {
    highlight: fieldRefs("highlight.shell_of", config.highlight.shell_of, periodic),
    select: shell === null || shell === undefined ? null : checkRef(shell, "select.shell_of", periodic),
    displacements: fieldRefs("displacements.shell_of", config.displacements.shell_of, periodic),
  };
}

// The atom `ref` names. It is the atom wrapped into the cell, wherever the window or whole_molecules places its copies; a
// shift in `ref` moves it by whole lattice vectors from there.
export function resolveCenter(
  ref: CheckedRef,
  byIndex: Map<number, Site>,
  file: FileAtoms,
  cell: LatticeRows,
  periodic: Periodic,
): Site {
  if (!byIndex.has(ref.index))
    throw missingAtom(ref.index, file, `atom ${ref.index} does not exist; the structure has ${file.count} atoms`);
  const [center] = wrapSites([siteAt(byIndex, ref.index)], cell, periodic);
  return ref.shift === null ? center : translate(center, ref.shift, cell);
}

// The center `ref` names (see resolveCenter) and its polyhedron ligands.
export function polyhedronShell(
  ref: CheckedRef,
  byIndex: Map<number, Site>,
  file: FileAtoms,
  graph: NeighborGraph,
  rules: PolyhedronRule[],
  cell: LatticeRows,
  periodic: Periodic,
): [Site, Site[]] {
  const center = resolveCenter(ref, byIndex, file, cell, periodic);
  const ligands: Site[] = [];
  const seen = new Set<PointKey>();
  for (const spec of findPolyhedra([center], byIndex, graph, rules, cell, windowTest)) {
    for (const site of spec.ligands) {
      if (!seen.has(pointKey(site))) {
        seen.add(pointKey(site));
        ligands.push(site);
      }
    }
  }
  return [center, ligands];
}

// Keep the sites matching `labels` or `indices` (all box copies), plus the exact shell of `shell` (the select's shell_of,
// checked). A shell is the center and the ligand images of its polyhedra, so only that one polyhedron's atoms are added. An
// empty selection returns `shown` unchanged.
export function applySelection(
  shown: Site[],
  select: SelectConfig,
  shell: CheckedRef | null,
  byIndex: Map<number, Site>,
  file: FileAtoms,
  graph: NeighborGraph,
  rules: PolyhedronRule[],
  cell: LatticeRows,
  periodic: Periodic,
): Site[] {
  if (select.labels.length === 0 && select.indices.length === 0 && shell === null) return shown;
  for (const index of select.indices) {
    if (!byIndex.has(index))
      throw missingAtom(index, file, `select refers to atom ${index}, but the structure has ${file.count} atoms`);
  }
  const wanted = new Set(select.indices);
  const kept = shown.filter(
    (site) => wanted.has(site.index) || select.labels.some((label) => nameMatches(label, site)),
  );
  if (shell !== null) {
    const [center, ligands] = polyhedronShell(shell, byIndex, file, graph, rules, cell, periodic);
    const have = new Set(kept.map(pointKey));
    for (const site of [center, ...ligands]) {
      if (!have.has(pointKey(site))) kept.push(site);
    }
  }
  return kept;
}
