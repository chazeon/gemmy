import { fromAxes } from "@/build/engine/transform";
import { type Window, windowBounds } from "@/build/engine/window";
import { cartesianInto } from "@/core/geom/lattice";
import { type Vec3 } from "@/core/model/ids";

type Segment = [Vec3, Vec3];

// The cell's outline as twelve edges: the box from the origin along the cell's rows (§2, "Outlines").
export function cellOutline(lattice: Float64Array): Segment[] {
  return boxOutline([0, 0, 0], [1, 1, 1], lattice);
}

// The window's outline (§2, "Outlines"): the box of windowBounds, as twelve edges.
export function windowOutline(window: Window, lattice: Float64Array, visibleFractions: readonly Vec3[]): Segment[] {
  const { low, high } = windowBounds(window, visibleFractions);
  return boxOutline(low, high, lattice);
}

// The twelve edges of the box whose corners are (low + s · (high - low)) · L for s in {0, 1}³ (§2).
function boxOutline(low: Vec3, high: Vec3, lattice: Float64Array): Segment[] {
  const corners: Vec3[] = [];
  for (let corner = 0; corner < 8; corner++) {
    const fraction = fromAxes((axis) => low[axis] + ((corner >> (2 - axis)) & 1) * (high[axis] - low[axis]));
    const out = new Float64Array(3);
    cartesianInto(fraction, 0, lattice, out, 0);
    corners.push([out[0], out[1], out[2]]);
  }
  const edges: Segment[] = [];
  for (let corner = 0; corner < 8; corner++) {
    for (let bit = 0; bit < 3; bit++) {
      const mask = 1 << bit;
      if ((corner & mask) === 0) edges.push([corners[corner], corners[corner | mask]]);
    }
  }
  return edges;
}
