// The instance groups of a scene: every drawn instance, grouped by what one draw call can share (the shape, the material and
// whether it is outlined), with its matrix at the scene's positions. The walk is in render/placements.ts, the matrices in
// render/forms.ts, the polyhedra in render/polyhedra.ts.
import type { AtomPrimitive, BondPrimitive, Scene } from "../types";
import { MATRIX_SIZE, writeForm } from "./forms";
import { layoutGroups, placementsOf, restingPositions } from "./placements";

// The kinds of instanced mesh, by shape and material. `outlined` is whether the mesh gets an outline shell. refs[i] is
// the atom instance i stands for, and bonds[i] the bond it comes from (a dash or a dot, or a solid bond's cylinder); both
// are undefined or null for the rest, the arrows among them.
export interface InstanceGroup {
  shape: "sphere" | "cylinder" | "dot" | "cone";
  material: string | null;
  outlined: boolean;
  arrow: boolean; // the arrows' parts (no bond): a group apart from the bonds (placements.ts layoutGroups)
  matrices: number[];
  refs: (AtomPrimitive | null)[];
  bonds: (BondPrimitive | undefined)[];
}

// Every instance of the scene, grouped by what one draw call can share: "sphere" (atoms), "cylinder" (bonds, dashes,
// arrow shafts), "dot" (dotted bonds), "cone" (arrow heads). Which pieces exist (how many dashes a bond has) is decided at
// the scene's own positions (placementsOf, which reads the rest itself), and the matrices are written at `positions`: the
// COORDS numbers per point the pieces are drawn at, or null for the scene's own positions.
export function instanceGroups(data: Scene, positions: ArrayLike<number> | null = null): InstanceGroup[] {
  // placementsOf takes its own rest copy to decide the pieces; the matrices use `positions`, or the same rest when null.
  const drawnAt = positions ?? restingPositions(data);
  const placed = placementsOf(data);
  const groups: InstanceGroup[] = layoutGroups(placed).map((g) => ({
    shape: g.shape,
    material: g.material,
    outlined: g.outlined,
    arrow: g.arrow,
    matrices: new Array<number>(g.count * MATRIX_SIZE).fill(0),
    refs: new Array<AtomPrimitive | null>(g.count).fill(null),
    bonds: new Array<BondPrimitive | undefined>(g.count).fill(undefined),
  }));
  for (const p of placed) {
    const group = groups[p.group];
    writeForm(p.form, drawnAt, group.matrices, p.slot * MATRIX_SIZE);
    group.refs[p.slot] = p.ref;
    group.bonds[p.slot] = p.bond;
  }
  return groups;
}
