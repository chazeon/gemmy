// The LAMMPS type map a structure reads with. The config's map wins (strict: its errors are the config's). Otherwise the
// page's map is used (the form's, or a preset the form gave). Otherwise a file whose types have no element takes the one
// saved preset that matches, or else the card asks for the types. A question is a value, not a throw: it holds the paused read
// (`paused`), and the next read of the file takes it back (`held`: the head's resume, read/structure/head.ts, decodes frame 1 again
// and never reads the file again), and a map that does not read is the question again with the reason. See TypeMap in core/model/trajectory.ts for
// the two kinds of map. Every read takes the format the user chose for the file, when one was chosen (app/tab/read-input.ts).
import { type ByteSource } from "@/core/bytes/source";
import { errorText } from "@/core/errors";
import { type TypeCensus, type TypeMap, type TypePreset, type TypeSignature } from "@/core/model/trajectory";
import { type HeadResult, type TypesPause } from "@/read/structure/head";
import { type Structure } from "@/read/structure/structure";
import { hasEntries, isInformative, restrictMap } from "@/read/structure/types";
import { type Compiler } from "@/view/scene/compiler";
import { type AppliedMap, type LearnedMap, needInput } from "./read-input";
import { presetList } from "./type-preset-store";
import { matchingPresets } from "./type-presets";

// A dropped config that does not read: its error names the config's file, and the card shows it as it is.
export class ConfigFileError extends Error {}

// The part of the compiler a structure's types are read with (resolveTypes takes it, so a test can pass the head reader alone).
export type StructureReader = Pick<Compiler, "readHead">;

export interface Resolved {
  structure: Structure;
  // The head the structure was read from: a trajectory hands its frame 1 and the scan's cursor to the worker (handoffOf).
  head: HeadResult;
  // Whether the file is a trajectory (its head holds two frames), and the head's note (a first frame larger than the cap).
  trajectory: boolean;
  note: string | null;
  // The page's map that was used, kept on the model; a config's map is in the config, so it is not here.
  types?: TypeMap;
  applied?: AppliedMap;
  learned?: LearnedMap;
}

// What every read of one file takes: the compiler's head reader, the file, its name, and the format the user chose for it
// (none: the name picks the format). `scanned` is called once the file's head is read, before its frame 1 is decoded (the
// load stage moves on there).
interface Read {
  compiler: StructureReader;
  source: ByteSource;
  fileName: string;
  format?: string;
  scanned?: () => void;
}

// The types a read needs: from the first read's census (a head or a types prompt).
interface Needs {
  readonly fileName: string;
  readonly unresolved: number[];
  readonly signature: TypeSignature;
  readonly suggested: TypePreset[];
  readonly counts: Readonly<Record<number, number>>;
  readonly framed: boolean;
}

// The map a structure reads with, in order: the dropped config's (it wins), the map the page's form gave, the one saved
// preset that matches, else the question. `held` is the read a question paused: the map the form gave resumes it.
export async function resolveTypes(
  compiler: StructureReader,
  source: ByteSource,
  fileName: string,
  maps: { config: TypeMap | undefined; page: TypeMap | undefined; format?: string },
  autoMatch: boolean,
  scanned?: () => void,
  held?: TypesPause,
): Promise<Resolved> {
  const r: Read = { compiler, source, fileName, format: maps.format, scanned };
  if (hasEntries(maps.config)) return readWithConfigMap(r, maps.config);
  const first = held ?? (await readHead(r, {}));
  if (maps.page !== undefined) return readWithMap(r, first, maps.page);
  if (first.kind !== "types") return resolvedOf(first);
  return matchOrAsk(r, first, autoMatch);
}

function resolvedOf(head: HeadResult): Resolved {
  return { structure: head.structure, head, trajectory: head.kind === "trajectory", note: head.note };
}

// The file's head read through the compiler's head reader, with `types` (none: no map, and a LAMMPS file whose types no element
// names comes back as a types prompt).
async function readHead(r: Read, types: { configTypes?: TypeMap; pageTypes?: TypeMap }) {
  const read = await r.compiler.readHead(
    r.source,
    r.fileName,
    { format: r.format ?? null, ...types },
    r.scanned === undefined ? undefined : { scanned: r.scanned },
  );
  if (read.kind === "format") {
    throw new Error(
      `cannot read ${r.fileName} as a structure: fastatoms cannot tell its format, and no format gemmy reads fits it`,
    );
  }
  return read;
}

// The file's head read with a map (a config's or the page's): a read with a map does not pause for types.
async function headWith(r: Read, types: { configTypes?: TypeMap; pageTypes?: TypeMap }): Promise<HeadResult> {
  const read = await readHead(r, types);
  if (read.kind === "types") throw new Error(`${r.fileName}: a read with a type map paused for types`);
  return read;
}

// The dropped config's map, read strictly, as the compile reads it (its errors are the config's, so the card shows them
// as they are). The config names the types, so the form is not asked.
async function readWithConfigMap(r: Read, configTypes: TypeMap): Promise<Resolved> {
  try {
    return resolvedOf(await headWith(r, { configTypes }));
  } catch (error) {
    throw new ConfigFileError(errorText(error));
  }
}

// The one saved preset that matches, applied when it is informative (a file with no distinguishing masses or labels
// matches too many); anything else asks the form, with the matches as suggestions.
async function matchOrAsk(r: Read, prompt: TypesPause, autoMatch: boolean): Promise<Resolved> {
  const needs = needsTypes(r.fileName, prompt.unresolvedTypes, prompt.census);
  const [preset, ...others] = needs.suggested;
  if (!autoMatch || preset === undefined || others.length > 0 || !isInformative(needs.signature)) {
    return ask(prompt, needs);
  }
  const types = restrictMap(preset.types, needs.unresolved);
  return readWithMap(r, prompt, types, needs, preset.name);
}

// The file read with a map from `first`: a types prompt resumes with the map (the file is not read again), and a head is read
// again with it. A given map is kept as the file's learned preset (learned); `saved` names the saved preset that matched, which
// is only applied. A map that does not read, or leaves types unresolved, is the question again with the
// reason, and the form starts from the map that failed.
async function readWithMap(
  r: Read,
  first: HeadResult | TypesPause,
  types: TypeMap,
  needs = needsOf(r.fileName, first),
  saved?: string,
): Promise<Resolved> {
  const label = saved === undefined ? "The type map" : `The saved type map "${saved}"`;
  const failed = (error: string) => ask(first, needs, { draft: types, error });
  let read: HeadResult;
  try {
    read = await readMapped(r, first, types);
  } catch (error) {
    return failed(`${label} did not read: ${errorText(error)}`);
  }
  if (read.unresolvedTypes.length > 0) {
    return failed(`${label} leaves the types ${read.unresolvedTypes.join(", ")} without an element.`);
  }
  const resolved = { ...resolvedOf(read), types };
  if (saved !== undefined) return { ...resolved, applied: { preset: saved, fileName: r.fileName } };
  return { ...resolved, learned: { fileName: r.fileName, signature: needs.signature, types } };
}

// The question for `first`, thrown: it holds the paused read, which the next read resumes with the map the user gives (a question
// again, after a map that did not read, holds it for the next answer).
function ask(first: HeadResult | TypesPause, needs: Needs, again?: { draft: TypeMap; error: string }): never {
  return needInput({ need: "types", ...needs, ...again, paused: first.kind === "types" ? first : undefined });
}

// The read of the head with the map: a held prompt resumes with it, else the head is read again with it.
async function readMapped(r: Read, first: HeadResult | TypesPause, types: TypeMap): Promise<HeadResult> {
  if (first.kind !== "types") return headWith(r, { pageTypes: types });
  const resumed = await first.resume({ format: r.format ?? null, pageTypes: types });
  if (resumed.kind === "format" || resumed.kind === "types") {
    throw new Error(`${r.fileName}: a read with a type map paused`);
  }
  return resumed;
}

// The types a file needs, from its first read (a head or a types prompt): its unresolved types and census.
function needsOf(fileName: string, first: HeadResult | TypesPause): Needs {
  const head = first.kind === "types" ? first.head : first;
  return needsTypes(fileName, head.unresolvedTypes, head.typeCensus);
}

function needsTypes(fileName: string, unresolved: number[], census: TypeCensus | null): Needs {
  if (census === null) throw new Error(`${fileName}: cannot resolve the atom types ${unresolved.join(", ")}`);
  const { signature, counts, framed } = census;
  return { fileName, unresolved, signature, suggested: matchingPresets(presetList.peek(), signature), counts, framed };
}
