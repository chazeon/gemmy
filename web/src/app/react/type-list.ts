// The type list: the one text box of the LAMMPS type map card (app/react/type-map-form.tsx). It reads the text a person types
// or pastes as a map from the file's unresolved types to their elements, and says what it cannot read. Brackets, braces
// and quotes are ignored, so a Python list or a dict reads as its names; commas, semicolons, whitespace and newlines
// separate; `n:` or `n=` before a name sets its type number, and other names fill the unresolved types in order. Pure:
// the Vitest tests run it (web/test/react/type-list.test.ts).
import { isElementLabel } from "@/core/model/elements";
import { type TypeMap } from "@/core/model/trajectory";

export type TypeListProblem =
  | { kind: "syntax"; text: string }
  | { kind: "type"; type: number }
  | { kind: "repeat"; type: number }
  | { kind: "name"; type: number; name: string }
  | { kind: "count"; types: number; named: number };

export interface TypeList {
  // The names of the unresolved types, bad names included (the problems say which are bad).
  map: TypeMap;
  problems: TypeListProblem[];
}

interface Entry {
  type?: number;
  name: string;
  malformed: boolean;
}

const NOISE = /[[\]{}()"'`]/g;
const NUMBERED = /^(\d+)=([^=]+)$/;

// The entries of the text, in order. An entry with an empty name (a lone "1=") is not an entry.
function entriesOf(text: string): Entry[] {
  return text
    .replace(NOISE, " ")
    .replace(/\s*[:=]\s*/g, "=")
    .split(/[\s,;]+/)
    .filter((token) => token !== "")
    .map((token): Entry => {
      const numbered = NUMBERED.exec(token);
      if (numbered !== null) return { type: Number(numbered[1]), name: numbered[2], malformed: false };
      return { name: token, malformed: token.includes("=") };
    })
    .filter((entry) => entry.name !== "");
}

// The map and the problems of the text for these unresolved types (ascending).
export function parseTypeList(text: string, unresolved: readonly number[]): TypeList {
  const entries = entriesOf(text);
  const free = [...unresolved].sort((a, b) => a - b);
  const map: Record<number, string> = {};
  const problems: TypeListProblem[] = [];

  for (const entry of entries) {
    if (entry.malformed) problems.push({ kind: "syntax", text: entry.name });
  }
  for (const entry of entries) {
    if (entry.type === undefined || entry.malformed) continue;
    if (!free.includes(entry.type)) problems.push({ kind: "type", type: entry.type });
    else if (map[entry.type] !== undefined) problems.push({ kind: "repeat", type: entry.type });
    else map[entry.type] = entry.name;
  }

  const positional = entries.filter((entry) => entry.type === undefined && !entry.malformed).map((entry) => entry.name);
  const open = free.filter((type) => map[type] === undefined);
  positional.slice(0, open.length).forEach((name, k) => {
    map[open[k]] = name;
  });

  for (const type of free) {
    const name = map[type];
    if (name !== undefined && !isElementLabel(name)) problems.push({ kind: "name", type, name });
  }
  if (entries.length !== free.length) problems.push({ kind: "count", types: free.length, named: entries.length });
  return { map, problems };
}

// The list a map gives, for the unresolved types in type order: "Fe, O, H" when every type has a name, else numbered
// entries ("1: Fe, 3: H") for the ones that do. The text parseTypeList reads back to the same map.
export function listText(map: TypeMap, unresolved: readonly number[]): string {
  const types = [...unresolved].sort((a, b) => a - b);
  if (types.every((type) => map[type] !== undefined)) return types.map((type) => map[type]).join(", ");
  return types
    .filter((type) => map[type] !== undefined)
    .map((type) => `${type}: ${map[type]}`)
    .join(", ");
}

// The `[types]` table of a gemmy config for the named types: one `n = "Element"` line per type.
export function configText(map: TypeMap, unresolved: readonly number[]): string {
  const lines = [...unresolved]
    .sort((a, b) => a - b)
    .filter((type) => map[type] !== undefined)
    .map((type) => `${type} = "${map[type]}"`);
  return ["[types]", ...lines].join("\n");
}
