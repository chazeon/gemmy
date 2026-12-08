// The structure area's node entry (tests/ts_bundle.py `ts_entry("structure")`): the structure reader (vendored fastatoms
// wasm) and what the parity and contract tests read through it: the neighbor lists of a unit cell, the far atoms, the
// partial-occupancy note and the type resolution of a config. A test job calls any export by name. Run by
// tests/readers/test_reader_contract.py, test_reader_edge_parity.py, test_ts_far_atoms.py, test_ts_stages.py and
// test_view_presets.py. The other structure tests are Vitest files (web/test/*.test.ts).

export { farNote } from "../../src/read/structure/far-atoms";
export { initStructureReader } from "../../src/read/structure/fastatoms";
export { partialNote } from "../../src/read/structure/partial";
export { readStructure, readStructureFromBase64 } from "../support/read";

import { resolveTypes } from "../../src/app/tab/type-resolution";
import { type Vec3 } from "../../src/core/model/ids";
import { openSource } from "../../src/read/gzip/source";
import { fastatomsReaders } from "../../src/read/structure/fastatoms-readers";
import { readHead } from "../../src/read/structure/head";
import { neighborSource } from "../../src/read/structure/neighbors";
import { type NeighborSource, type Structure } from "../../src/read/structure/structure";

// The unit cell and its neighbor pairs as plain arrays (typed arrays do not survive JSON), in the order the pairs
// come in. The Python side compares these with ASE's neighbor_list on the same cell.
export function neighborSnapshot(structure: Structure, periodic: [boolean, boolean, boolean], cutoff: number) {
  return neighborRows(neighborSource(structure, periodic), cutoff);
}

// The atoms the neighbor search leaves out at this cutoff, sorted (NeighborSource.far).
export function farAtomRows(structure: Structure, periodic: [boolean, boolean, boolean], cutoff: number): number[] {
  return Array.from(neighborSource(structure, periodic).far(cutoff).atoms);
}

function neighborRows(source: NeighborSource, cutoff: number) {
  const pairs = source.neighbors(cutoff);
  const copy = (rows: readonly Vec3[]) => rows.map((row) => [row[0], row[1], row[2]]);
  return {
    cell: copy(source.cell),
    positions: copy(source.positions),
    scaled: copy(source.scaled),
    symbols: source.symbols,
    i: Array.from(pairs.i),
    j: Array.from(pairs.j),
    S: Array.from(pairs.S),
    d: Array.from(pairs.d),
  };
}

// Test-only: the source is built, then the caller's structure and periodic arrays are changed. The rows must
// still be those of the cell built before the change (compare with neighborSnapshot on the unchanged input).
export function neighborSnapshotAfterMutation(
  structure: Structure,
  periodic: [boolean, boolean, boolean],
  cutoff: number,
) {
  const flags: [boolean, boolean, boolean] = [...periodic];
  const source = neighborSource(structure, flags);
  structure.atoms[0].fractional[0] += 0.3;
  structure.lattice[0][0] *= 2;
  structure.atoms.reverse();
  flags[0] = !flags[0];
  return neighborRows(source, cutoff);
}

// Test-only: one value of each kind the page runner must reject or pass (tests/ts_bundle.py).
export function runnerValue(kind: string): unknown {
  switch (kind) {
    case "undefined":
      return undefined;
    case "nan":
      return { fractional: [0, Number.NaN, 0] };
    case "typed":
      return new Float64Array([1, 2]);
    case "null":
      return { ref: null, list: [null, 1] };
    default:
      throw new Error(`unknown runner value ${kind}`);
  }
}

// Test-only (type-resolution): the card's type resolution for a structure with a dropped config. A config's map is strict,
// so its error is the card's message: the call throws it, and returns null when the types resolve.
export async function resolveConfigTypes(
  structureName: string,
  structureText: string,
  types: Record<string, string>,
): Promise<null> {
  await resolveTypes(
    { readHead: (source, name, answers) => readHead(source, name, answers, fastatomsReaders) },
    await openSource(new Blob([new TextEncoder().encode(structureText)])),
    structureName,
    { config: types, page: undefined },
    true,
  );
  return null;
}
