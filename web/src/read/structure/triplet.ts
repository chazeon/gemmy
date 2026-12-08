// Which coordinate triplet a frame's position is read from, and the columns
// the fastatoms adapter hides so that the reader reads that triplet. Pure text rules: no fastatoms is reached from here.
import { isBlank } from "@/read/scan/classify";
import { newLine, type ScanChunk, scanLine } from "@/read/scan/lines";
import { type CoordinateTriplet } from "./read-types";

const DECODER = new TextDecoder("utf-8", { ignoreBOM: true });

// The columns of each coordinate triplet, by its first column's name.
const TRIPLET_COLUMNS: Readonly<Record<string, readonly [string, string, string]>> = {
  x: ["x", "y", "z"],
  xs: ["xs", "ys", "zs"],
  xu: ["xu", "yu", "zu"],
  xsu: ["xsu", "ysu", "zsu"],
};

const IMAGE_FLAGS = ["ix", "iy", "iz"] as const;

// R3's precedence, first complete match wins. A flagged triplet needs its three flag columns too.
const PRECEDENCE: readonly { triplet: CoordinateTriplet; flags: boolean }[] = [
  { triplet: { name: "xu", scaled: false, wrapping: "unwrapped" }, flags: false },
  { triplet: { name: "xsu", scaled: true, wrapping: "unwrapped" }, flags: false },
  { triplet: { name: "x", scaled: false, wrapping: "wrapped" }, flags: true },
  { triplet: { name: "xs", scaled: true, wrapping: "wrapped" }, flags: true },
  { triplet: { name: "x", scaled: false, wrapping: "wrapped" }, flags: false },
  { triplet: { name: "xs", scaled: true, wrapping: "wrapped" }, flags: false },
];

// The triplet R3 reads a dump row's position from, and whether the row's image flags come with it, or null when no
// triplet is complete. Pure: the header's column names are the whole input.
export function chooseTriplet(columns: readonly string[]): { triplet: CoordinateTriplet; flags: boolean } | null {
  const present = new Set(columns);
  const complete = (names: readonly string[]) => names.every((name) => present.has(name));
  for (const choice of PRECEDENCE) {
    const triplet = TRIPLET_COLUMNS[choice.triplet.name];
    if (!complete(triplet)) continue;
    if (choice.flags && !complete(IMAGE_FLAGS)) continue;
    return { triplet: choice.triplet, flags: choice.flags };
  }
  return null;
}

// The triplet of a text format that is not a LAMMPS dump (chooseTriplet reads those). An extended XYZ's pos is Cartesian
// and cannot say whether it is wrapped (R30). A POSCAR or XDATCAR is Direct (scaled) or Cartesian by its own rows, and its
// rows are wrapped. A CIF's sites are fractional and wrapped in the cell. Other formats have no triplet here: null.
export function tripletOfFormat(format: string, coordinates: "direct" | "cartesian"): CoordinateTriplet | null {
  if (format === "extxyz") return { name: "pos", scaled: false, wrapping: "unspecified" };
  if (format === "cif") return { name: "xs", scaled: true, wrapping: "wrapped" };
  if (format === "vasp" || format === "xdatcar") {
    return coordinates === "direct"
      ? { name: "xs", scaled: true, wrapping: "wrapped" }
      : { name: "x", scaled: false, wrapping: "wrapped" };
  }
  return null;
}

// The lines the form is read from: a POSCAR's five header lines, its species and counts lines, an optional Selective dynamics
// line and the mode line.
const FORM_LINES = 9;

// The form a POSCAR layout's rows take, from the bytes of its first frame (the header, then the frame): an XDATCAR names it on
// each frame's configuration line, and a POSCAR on the line after its atom counts (an optional "Selective dynamics" line
// between), where VASP reads a first letter C or K as Cartesian and anything else as direct. Only the first FORM_LINES lines
// are decoded; a blank line is skipped, except the title.
export function coordinateFormOf(bytes: Uint8Array): "direct" | "cartesian" {
  const lines = formLinesOf(bytes).slice(5);
  const isCounts = (line: string) => /^\s*\d+(\s+\d+)*\s*$/.test(line);
  const formOf = (line: string) => (/^\s*[CcKk]/.test(line) ? "cartesian" : "direct");
  for (let k = 0; k < lines.length; k++) {
    const configuration = /^\s*(Direct|Cartesian)\s+configuration=/i.exec(lines[k]);
    if (configuration !== null) return formOf(configuration[1]);
    if (!isCounts(lines[k])) continue;
    const next = lines[k + 1] ?? "";
    return formOf(/^\s*[Ss]/.test(next) ? (lines[k + 2] ?? "") : next);
  }
  return "direct";
}

// The first FORM_LINES lines of the bytes, decoded.
function formLinesOf(bytes: Uint8Array): string[] {
  const lines: string[] = [];
  const line = newLine();
  const chunk: ScanChunk = { bytes, base: 0, end: true };
  for (let at = 0; lines.length < FORM_LINES && scanLine(chunk, at, line); at = line.next) {
    if (lines.length === 0 || !isBlank(line)) lines.push(DECODER.decode(bytes.subarray(line.from, line.to)));
  }
  return lines;
}

// The ATOMS columns the chosen triplet hides: the other triplets' columns, and the image flags when it is unwrapped. The byte
// edit of a dump run (decode/fastatoms.ts) hides this set.
export function hiddenColumnsOf(chosen: CoordinateTriplet): Set<string> {
  const kept = new Set(TRIPLET_COLUMNS[chosen.name] ?? []);
  const hidden = new Set<string>(
    Object.values(TRIPLET_COLUMNS)
      .flat()
      .filter((name) => !kept.has(name)),
  );
  if (chosen.wrapping === "unwrapped") for (const name of IMAGE_FLAGS) hidden.add(name);
  return hidden;
}
