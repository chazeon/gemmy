// A conservative Cartesian bound for the shifts placement has seen. When the complete box is inside the cuts,
// existing images cannot cross one. A newly bound shift extends the box for subsequent frames.
import { type Vec3 } from "@/core/model/ids";
import { type StreamFrame } from "./stream-frames";
import { type CartesianLimits } from "./window";

export class PlacementLimits {
  private readonly shiftLow: Vec3 = [0, 0, 0];
  private readonly shiftHigh: Vec3 = [0, 0, 0];

  constructor(private readonly limits: CartesianLimits) {}

  include(shift: Vec3): void {
    for (let axis = 0; axis < 3; axis++) {
      this.shiftLow[axis] = Math.min(this.shiftLow[axis], shift[axis]);
      this.shiftHigh[axis] = Math.max(this.shiftHigh[axis], shift[axis]);
    }
  }

  contains({ fractions, lattice, translation, far }: StreamFrame): boolean {
    const low: Vec3 = [Infinity, Infinity, Infinity];
    const high: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (let atom = 0; atom < far.length; atom++) {
      if (far[atom]) continue;
      for (let axis = 0; axis < 3; axis++) {
        const value = fractions[3 * atom + axis];
        low[axis] = Math.min(low[axis], value);
        high[axis] = Math.max(high[axis], value);
      }
    }
    if (low[0] === Infinity) return true;
    for (let axis = 0; axis < 3; axis++) {
      low[axis] = low[axis] + this.shiftLow[axis] + translation[axis];
      high[axis] = high[axis] + this.shiftHigh[axis] + translation[axis];
    }
    for (let column = 0; column < 3; column++) {
      let least = 0;
      let most = 0;
      for (let row = 0; row < 3; row++) {
        const value = lattice[3 * row + column];
        const a = low[row] * value;
        const b = high[row] * value;
        least += Math.min(a, b);
        most += Math.max(a, b);
      }
      if (!(least >= this.limits.low[column] && most <= this.limits.high[column])) return false;
    }
    return true;
  }
}
