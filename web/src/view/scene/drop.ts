// What a drop or a file choice holds, grouped: the structure files (each one a structure tab, read by its format's
// row in read/structure/readers.ts, or with the format the card asks for when no row's name takes it) and the rest, which
// every structure takes as its sidecars (its config, labels and displacement files). With no structure file, the rest
// are the scene files, opened as scene tabs as before. Pure, so the node tests cover it; the files are any objects,
// named by `nameOf`.

import { type Source } from "@/core/model/session";
import { isBinaryName } from "@/read/binary/formats";
import { type ReaderEntry, readerFor } from "@/read/structure/readers";
import { unzippedName } from "./read";

export interface StructureFile<T> {
  file: T;
  // The row whose name rule takes the file, or undefined when no row's does (its format is asked for).
  reader: ReaderEntry | undefined;
}

export interface DroppedFiles<T> {
  // One per structure file, in the order dropped.
  structures: StructureFile<T>[];
  // Every other file, in the order dropped.
  others: T[];
}

// The extensions of a file that is a sidecar by its kind: TOML and JSON, gzipped or not. A POSCAR.toml is a config, so
// it is a sidecar even though its name matches the POSCAR rule.
const SIDECAR_EXTENSIONS = [".toml", ".json"];

export function isSidecarName(name: string): boolean {
  const plain = unzippedName(name).toLowerCase();
  return SIDECAR_EXTENSIONS.some((extension) => plain.endsWith(extension));
}

// A structure file is any file that is not a sidecar. Its row is the one whose name rule takes it, if one does.
export function groupFiles<T>(files: readonly T[], nameOf: (file: T) => string): DroppedFiles<T> {
  const structures: StructureFile<T>[] = [];
  const others: T[] = [];
  for (const file of files) {
    const name = nameOf(file);
    if (isSidecarName(name)) others.push(file);
    else structures.push({ file, reader: readerFor(name) });
  }
  return { structures, others };
}

// The tabs' sources for files that were dropped or chosen: each structure file is a structure source, with the other
// files as its sidecars; with no structure file, every file is a scene file (a file source).
export function sourcesOf(files: readonly File[]): Source[] {
  const { structures, others } = groupFiles(files, (file) => file.name);
  if (structures.length === 0) return others.map((file): Source => ({ kind: "file", file }));
  // A binary trajectory (DCD, XTC, TRR) has no atoms of its own: the one other structure file dropped with it is its
  // topology, and it is the trajectory's sidecar, not a tab of its own.
  const trajectories = structures.filter(({ file }) => isBinaryName(file.name));
  const topologies = structures.filter(({ file }) => !isBinaryName(file.name));
  if (trajectories.length === 1 && topologies.length === 1) {
    return [{ kind: "structure", file: trajectories[0].file, sidecars: [topologies[0].file, ...others] }];
  }
  return structures.map(({ file }): Source => ({ kind: "structure", file, sidecars: others }));
}
