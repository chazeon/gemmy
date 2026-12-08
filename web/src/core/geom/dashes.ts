// Dashed and dotted lines: where the pieces of a line from a to b go. Pure: no THREE, no DOM. The counts and the
// fractions are exported too, so the per-frame writers (view/draw-data/forms.ts) lay pieces out with the same arithmetic.
import { EPS } from "@/core/config";

// How many dashes a line of length `len` takes: as many as fit with a gap between, and at least one. A line with no
// length takes none.
export function dashCount(len: number, dash: number, gap: number): number {
  if (len <= EPS) return 0;
  return Math.max(1, Math.round((len + gap) / (dash + gap)));
}

// The size of the dashes and of a dash with its gap, as shares of the line, with `count` dashes stretched to fill it
// exactly. A line with no length has no shares: both are 0.
export function dashFractions(
  len: number,
  dash: number,
  gap: number,
  count: number,
): { dashFraction: number; periodFraction: number } {
  if (len <= EPS) return { dashFraction: 0, periodFraction: 0 };
  const stretch = len / (count * dash + (count - 1) * gap);
  return { dashFraction: (dash * stretch) / len, periodFraction: ((dash + gap) * stretch) / len };
}

// How many dots a line of length `len` takes, spaced about `spacing` apart. A line with no length takes none.
export function dotCount(len: number, spacing: number): number {
  if (len <= EPS) return 0;
  return Math.max(1, Math.round(len / spacing));
}

// Where dot `index` of `count` sits along the line, as a share: the middle of its slot.
export function dotShare(index: number, count: number): number {
  return (index + 0.5) / count;
}
