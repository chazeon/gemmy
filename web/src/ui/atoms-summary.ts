// The Atoms header's text: "19.4k atoms · 86 labels", and its exact form for the tooltip, "19,385 atoms in 86 labels".

// A scaled count with one decimal, without a trailing ".0": "19.4", "20".
function oneDecimal(x: number): string {
  return x.toFixed(1).replace(/\.0$/, "");
}

// An atom count in few characters: exact with a thousands separator below 10,000 ("4,321"); from 10,000 one decimal and "k"
// ("19.4k", "20k"), from 100,000 no decimal ("120k"); from 1,000,000 the same in "M" ("1.2M").
export function compactCount(n: number): string {
  if (n < 10_000) return n.toLocaleString("en-US");
  const thousands = n / 1_000;
  if (thousands < 99.95) return `${oneDecimal(thousands)}k`;
  if (thousands < 999.5) return `${Math.round(thousands)}k`;
  const millions = n / 1_000_000;
  return millions < 99.95 ? `${oneDecimal(millions)}M` : `${Math.round(millions)}M`;
}

function plural(text: string, n: number, word: string): string {
  return `${text} ${word}${n === 1 ? "" : "s"}`;
}

// The header's right-hand text.
export function atomsHeaderText(atoms: number, labels: number): string {
  return `${plural(compactCount(atoms), atoms, "atom")} · ${plural(labels.toLocaleString("en-US"), labels, "label")}`;
}

// The header's tooltip: the same counts, exact.
export function atomsHeaderTitle(atoms: number, labels: number): string {
  return `${plural(atoms.toLocaleString("en-US"), atoms, "atom")} in ${plural(labels.toLocaleString("en-US"), labels, "label")}`;
}
