// A bond's display name from its two labels. Pure text: the readout and the style panel's rule names both use it.

const DASH = "–";

// Labels in natural order: numbers as numbers, so C2 comes before C10. The Atoms list and the pair names use it.
export const LABEL_ORDER = new Intl.Collator("en", { numeric: true });

// A pair's name, its two labels in natural order (C9–C10, not C10–C9). Display only: the stored rule keeps its order.
export function pairName(a: string, b: string): string {
  const [first, second] = LABEL_ORDER.compare(a, b) <= 0 ? [a, b] : [b, a];
  return `${first}${DASH}${second}`;
}
