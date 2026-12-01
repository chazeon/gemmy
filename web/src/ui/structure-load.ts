// Loading a structure tab, in the page: the compiler is loaded; the file and its sidecars are read; the LAMMPS types are
// resolved (type-resolution.ts); the config is picked and read (a dropped config, else the defaults); the atoms are
// budgeted, the neighbor source is made, and the scene is compiled. A load that is no longer current stops before its
// next read or compile (ui/attempts.ts). The compiler's errors are the messages, named by the file or config they came
// from.
import { signal } from "@preact/signals-core";
import { resolvedPeriodic, type SceneConfig } from "../compile/config";
import type { SidecarFile } from "../compile/files";
import { errorText, namedMessage } from "../errors";
import { type Compiler, compilerMeta, loadCompiler } from "../scene/compiler";
import { MAX_FILE_BYTES, blobText, readCapped, unzippedName } from "../scene/read";
import { openSource, withoutBom } from "../bytes/source";
import type { Source } from "../scene/source";
import type { Scene } from "../types";
import { type Attempt, stopIfStale } from "./attempts";
import { rowGuess, type TrajectoryRequest, structureText } from "./trajectory-head";
import {
  chemfilesReaderFor,
  chemfilesReaderNamed,
  formatLabel,
  readerFor,
  type ChemfilesEntry,
} from "../structure/readers";
import { binaryFormatOf, isBinaryName, isGzippedBinaryName } from "../binary/formats";
import { boxOf, NO_CELL_NOTE } from "../structure/made-up-box";
import { chemFileStructure, chemTopology, firstStructure } from "../binary/first";
import { type BinarySetup, identityOf } from "../binary/steps";
import { isSidecarName } from "../scene/drop";
import { firstFrameOf, readChemFileIn } from "../scene/motion-client";
import { FormatNeeded } from "./format-needed";
import { colorScheme } from "./color-scheme";
import { baseAtomBudgetProblem, MAX_SIDECAR_BYTES, sidecarBudgetProblem } from "./load-budgets";
import {
  compileModel,
  markAutomaticBonds,
  markAutomaticPolyhedra,
  markAutomaticRings,
  type StructureModel,
} from "./structure-model";
import { type AppliedMap, type LearnedMap, type Resolved, resolveTypes } from "./type-resolution";
import { LabelsNeeded } from "./labels-needed";
import { labelsWithoutElement, withLabelElements } from "../structure/label-elements";
import type { Structure } from "../structure/structure";
import { farNote, keptAtoms } from "../structure/far-atoms";
import { ConfigFileError, TypeMapRejected, TypesNeeded } from "./types-needed";

export type StructureSource = Extract<Source, { kind: "structure" }>;

// What a structure load yields: the scene, its model, and what the page says about the types it used. `trajectory` is the
// read of its remaining frames, when the file is a trajectory: the page starts it once the tab is shown (ui/loader.ts).
export interface StructureLoaded {
  doc: Scene;
  name: string;
  model: StructureModel;
  warnings: string[];
  applied?: AppliedMap;
  learned?: LearnedMap;
  trajectory?: TrajectoryRequest;
}

// What a structure file the page cannot compile says on the card (a single-file page has no compiler).
export const ONE_FILE_MESSAGE =
  "This page is one self-contained file and cannot compile structures. Run gemmy compile, or open the hosted viewer or gemmy serve.";

// A structure source loaded for `attempt`. Throws TypesNeeded when the card must ask for the types, TypeMapRejected when
// a map did not read, and LoadStopped when the attempt is no longer current.
export async function loadStructure(
  source: StructureSource,
  attempt: Attempt,
  autoMatch: boolean,
): Promise<StructureLoaded> {
  if (compilerMeta() === null) throw new Error(ONE_FILE_MESSAGE);
  const compiler = await loadCompiler();
  stopIfStale(attempt);
  const fileName = source.file.name;
  if (isBinaryName(fileName)) return loadBinary(compiler, source, attempt, autoMatch);
  const chemical = chemfilesRowFor(source, fileName);
  if (chemical !== undefined) return loadChemfiles(compiler, source, attempt, chemical);
  // A file no name rule takes has no format until the user says what it is: the card asks, with the format its head points to.
  if (source.format === undefined && readerFor(fileName) === undefined) {
    const guess = await rowGuess(source.file);
    stopIfStale(attempt);
    throw new FormatNeeded(fileName, guess, null, null);
  }
  // A trajectory is told from its head, and its first frame stands for the file here (ui/trajectory-head.ts).
  const structure = await structureText(source.file, fileName);
  stopIfStale(attempt);
  const text = structure.text;
  const sidecars = await readSidecars(source.sidecars);
  stopIfStale(attempt);
  refuseSceneSidecars(compiler, sidecars, fileName);
  const dropped = droppedConfig(compiler, sidecars, fileName);
  let resolved: Resolved;
  try {
    resolved = resolveTypes(
      compiler,
      text,
      fileName,
      { config: dropped?.types, page: source.types, format: source.format },
      autoMatch,
    );
  } catch (error) {
    throw chosenFormatError(error, source);
  }
  const loaded = finishStructure(compiler, fileName, resolved, dropped, sidecars);
  if (structure.note !== null) loaded.warnings.push(structure.note);
  // The rest of the file is read with the types this first frame was read with.
  if (structure.trajectory) {
    loaded.trajectory = {
      file: source.file,
      options: { fileName, format: source.format, configTypes: dropped?.types, pageTypes: resolved.types },
    };
  }
  return loaded;
}

// The chemfiles row (a PDB or GRO) a source is read with: the format the user chose, else the one its name takes.
function chemfilesRowFor(source: StructureSource, fileName: string): ChemfilesEntry | undefined {
  return source.format === undefined ? chemfilesReaderFor(fileName) : chemfilesReaderNamed(source.format);
}

// A PDB, GRO or TPR opened on its own (not as a binary trajectory's topology): chemfiles reads it in the motion worker, loaded
// on first use. Its atoms are shown at the file's positions in the file's cell (made up around them when the file has
// none). A PDB or GRO that holds more than one frame is a trajectory: this is its frame 1, and the frames are read from the
// file itself, which is its own topology.
async function loadChemfiles(
  compiler: Compiler,
  source: StructureSource,
  attempt: Attempt,
  row: ChemfilesEntry,
): Promise<StructureLoaded> {
  const fileName = source.file.name;
  const bytes = await chemfilesBytes(source.file, fileName, row);
  stopIfStale(attempt);
  const sidecars = await readSidecars(source.sidecars);
  stopIfStale(attempt);
  refuseSceneSidecars(compiler, sidecars, fileName);
  const dropped = droppedConfig(compiler, sidecars, fileName);
  try {
    const file = await readChemFileIn({ name: fileName, bytes, chemfiles: row.chemfilesFormat });
    stopIfStale(attempt);
    const structure = labeled(fileName, chemFileStructure(fileName, file), source, dropped);
    const loaded = finishStructure(compiler, fileName, { structure }, dropped, sidecars, source.labelElements);
    if (file.frames > 1) {
      // A gzipped file is read again from its unzipped bytes, which are what chemfiles reads frames from.
      const blob = bytes.byteLength === source.file.size ? source.file : new Blob([bytes as BlobPart]);
      const setup: BinarySetup = {
        file: blob,
        name: fileName,
        chemfiles: row.chemfilesFormat,
        pbc: structure.pbc,
        box: boxOf(structure),
        identity: identityOf(structure),
      };
      loaded.trajectory = { file: source.file, options: { fileName }, binary: { setup, first: structure } };
    }
    return loaded;
  } catch (error) {
    throw chosenFormatError(error, source);
  }
}

// The bytes chemfiles reads a file from: a text format's text as the page reads it (gunzipped when gzip), a binary one's own.
async function chemfilesBytes(file: File, fileName: string, row: ChemfilesEntry): Promise<Uint8Array> {
  if (row.binary === true) return readCapped((await openSource(file)).stream(), fileName, MAX_FILE_BYTES);
  return new TextEncoder().encode(await blobText(file, fileName, MAX_FILE_BYTES));
}

// The topology the worker reads frame 1 from. A plain file goes as it is: only its first frame is read, so the whole-file
// size limit does not apply to it. Its bytes reach chemfiles, which does not skip a UTF-8 byte order mark as the page's text
// reading does, so a text format's mark is cut off (its first three bytes only). A gzipped one is unzipped here, as it is
// when opened on its own.
async function topologyBlob(file: File, row: ChemfilesEntry): Promise<Blob> {
  if ((await openSource(file)).seekable) return row.binary === true ? file : withoutBom(file);
  return new Blob([(await chemfilesBytes(file, file.name, row)) as BlobPart]);
}

// A PDB or GRO structure with the elements the config's labels.elements and the open card's picks give its labels. A label
// that still has no element is asked for once, on the card (LabelsNeeded); with the picks made (even none) the file opens.
function labeled(
  fileName: string,
  structure: Structure,
  source: StructureSource,
  dropped: SceneConfig | null,
): Structure {
  const known = withLabelElements(structure, { ...source.labelElements, ...dropped?.labels.elements });
  const missing = labelsWithoutElement(known);
  if (source.labelElements === undefined && missing.length > 0) throw new LabelsNeeded(fileName, missing);
  return known;
}

// A binary trajectory. It has no atoms of its own: its topology is the structure file dropped with it (its only
// structure sidecar), read as a structure file is, or a PDB or GRO read by chemfiles. Frame 1's positions come from a worker
// (scene/motion-client.ts), and the structure is the topology's atoms at those positions. The trajectory is then started
// as a text trajectory is, with its setup.
async function loadBinary(
  compiler: Compiler,
  source: StructureSource,
  attempt: Attempt,
  autoMatch: boolean,
): Promise<StructureLoaded> {
  const fileName = source.file.name;
  if (isGzippedBinaryName(fileName)) {
    throw new Error(`${fileName} is gzipped: gemmy reads a DCD, XTC or TRR file only as it is. Unzip it first.`);
  }
  const format = binaryFormatOf(new Uint8Array(await source.file.slice(0, 8).arrayBuffer()));
  if (format === null)
    throw new Error(`${fileName} is not a DCD, XTC or TRR file: its first bytes are not one of theirs.`);
  const topologyFile = source.sidecars.find((file) => !isSidecarName(file.name));
  if (topologyFile === undefined) throw new Error(missingTopology(fileName));
  const sidecars = await readSidecars(source.sidecars.filter((file) => file !== topologyFile));
  stopIfStale(attempt);
  refuseSceneSidecars(compiler, sidecars, fileName);
  const dropped = droppedConfig(compiler, sidecars, fileName);
  // A PDB or GRO topology is read by the worker with frame 1 (from its bytes, gunzipped as it is when opened on its own); any
  // other is read here, as a structure file.
  const chemicalTopology = chemfilesReaderFor(unzippedName(topologyFile.name)) ?? null;
  const gemmy = chemicalTopology === null ? await topologyOf(compiler, topologyFile, source, dropped, autoMatch) : null;
  const frame = await firstFrameOf({
    file: source.file,
    name: fileName,
    chemfiles: format.chemfiles,
    topology:
      chemicalTopology === null
        ? null
        : {
            file: await topologyBlob(topologyFile, chemicalTopology),
            name: topologyFile.name,
            chemfiles: chemicalTopology.chemfilesFormat,
          },
  });
  stopIfStale(attempt);
  const topology: Resolved = gemmy ?? {
    structure: chemTopology(topologyFile.name, frame.elements, frame.labels, frame.residues),
  };
  const read = firstStructure(fileName, topology.structure, frame);
  const first = chemicalTopology === null ? read : labeled(fileName, read, source, dropped);
  // A frame with no cell is read in frame 1's box, made up when frame 1 has none (R27).
  const setup: BinarySetup = {
    file: source.file,
    name: fileName,
    chemfiles: format.chemfiles,
    pbc: first.pbc,
    box: boxOf(first),
    identity: identityOf(topology.structure),
  };
  const loaded = finishStructure(
    compiler,
    fileName,
    { ...topology, structure: first },
    dropped,
    sidecars,
    source.labelElements,
  );
  loaded.trajectory = { file: source.file, options: { fileName }, binary: { setup, first } };
  return loaded;
}

// The message for a binary trajectory dropped without a topology.
function missingTopology(fileName: string): string {
  return `${fileName} is a binary trajectory, which has no atom names or elements of its own. Drop its topology with it: a POSCAR, XYZ, CIF or LAMMPS data file, or a PDB, GRO or TPR file, of the same atoms in the same order.`;
}

// The topology's structure, read as a structure file (its types as the page resolves them).
async function topologyOf(
  compiler: Compiler,
  file: File,
  source: StructureSource,
  dropped: SceneConfig | null,
  autoMatch: boolean,
): Promise<Resolved> {
  const text = await blobText(file, file.name, MAX_FILE_BYTES);
  return resolveTypes(compiler, text, file.name, { config: dropped?.types, page: source.types }, autoMatch);
}

// A read with the format the user chose that fails is the card's again, with the format and the reason. The types a file
// needs and a map that did not read keep their own cards, and a config's error its own message.
function chosenFormatError(error: unknown, source: StructureSource): unknown {
  if (
    source.format === undefined ||
    error instanceof TypesNeeded ||
    error instanceof LabelsNeeded ||
    error instanceof TypeMapRejected ||
    error instanceof ConfigFileError
  ) {
    return error;
  }
  const format = formatLabel(source.format);
  return new FormatNeeded(
    source.file.name,
    null,
    source.format,
    `${source.file.name} could not be read as ${format}: ${errorText(error)}`,
  );
}

// The smallest cutoff a neighbor search uses (the defaults' pre-trim, see finishStructure). Below it a search has no pairs.
const DEFAULTS_FAR_CUTOFF = 0.1;

// The structure with its far atoms left out at this cutoff (far-atoms.ts), and each kept atom's index in the given structure
// (null when none was left out).
function leavingOutFar(
  compiler: Compiler,
  structure: Structure,
  periodic: readonly [boolean, boolean, boolean],
  cutoff: number,
) {
  return keptAtoms(structure, compiler.farAtomsOf(structure, periodic, cutoff));
}

// The file index of each kept atom, from the drop before (`earlier`, null: none) and the drop after it (`later`, which indexes
// the structure `earlier` kept). Null when nothing was left out.
function composedKept(earlier: number[] | null, later: number[] | null): number[] | null {
  if (later === null) return earlier;
  return earlier === null ? later : later.map((index) => earlier[index]);
}

// The rest, once the types are resolved. Synchronous, so the caller's one check before it covers the native work here.
function finishStructure(
  compiler: Compiler,
  fileName: string,
  resolved: Resolved,
  dropped: SceneConfig | null,
  sidecars: readonly SidecarFile[],
  picked: Readonly<Record<string, string>> = {},
): StructureLoaded {
  // The base structure is budgeted before the defaults derive their bonds, which search the structure's unit cell.
  const base = baseAtomBudgetProblem(fileName, resolved.structure.atoms.length);
  if (base !== null) throw new Error(base);
  // The far atoms (far-atoms.ts). The defaults of a structure opened alone search its neighbors before any cutoff exists,
  // so they are derived with the far atoms left out at DEFAULTS_FAR_CUTOFF, the smallest cutoff a search uses (the far set
  // only shrinks as the cutoff grows). A dropped config's own cutoff is not known before it, so it is not pre-trimmed.
  const pre =
    dropped === null
      ? leavingOutFar(
          compiler,
          resolved.structure,
          resolvedPeriodic({ periodic: null }, resolved.structure.pbc),
          DEFAULTS_FAR_CUTOFF,
        )
      : { structure: resolved.structure, kept: null };
  // The config the structure compiles with: the dropped one, else the defaults with the structure filled in and its bonds
  // derived from it.
  const made = dropped ?? compiler.defaultConfig(fileName, pre.structure, colorScheme.peek());
  // What the open card picked is written to the config, under the entries it already has.
  const config = { ...made, labels: { ...made.labels, elements: { ...picked, ...made.labels.elements } } };
  // The exact drop, at the bond search cutoff this config compiles with: the far atoms the neighbor list would refuse.
  const exact = leavingOutFar(
    compiler,
    pre.structure,
    resolvedPeriodic(config.cell, resolved.structure.pbc),
    compiler.bondCutoff(config),
  );
  const structure = exact.structure;
  // Each kept atom's index in the file (null when none was left out): the displacements and labels are keyed by it.
  const kept = composedKept(pre.kept, exact.kept);
  const farCount = resolved.structure.atoms.length - structure.atoms.length;
  const neighbors = compiler.neighborSource(structure, resolvedPeriodic(config.cell, resolved.structure.pbc));
  const model: StructureModel = {
    fileName,
    structure,
    neighbors,
    files: compiler.fileSource(sidecars),
    config: signal(config),
    types: resolved.types,
    compiler,
    kept,
  };
  // The default bonds, polyhedra and rings are detected, so the panel marks them automatic (a dropped config's are the
  // user's).
  if (dropped === null) {
    markAutomaticBonds(model, config.bonds);
    markAutomaticPolyhedra(model, config.polyhedra);
    markAutomaticRings(model, config.clusters);
  }
  // The read's note comes first: a partly occupied site (R12) is said before the compile's own warnings.
  const warnings: string[] = [];
  if (farCount > 0) warnings.push(farNote(farCount));
  const partial = compiler.partialNote(structure.partial);
  if (partial !== null) warnings.push(partial);
  if (resolved.structure.madeUpCorner !== null) warnings.push(NO_CELL_NOTE);
  const doc = compileModel(model, warnings);
  return { doc, name: fileName, model, warnings, applied: resolved.applied, learned: resolved.learned };
}

// The sidecars, read under their budget. A gzipped sidecar takes the name it has once gunzipped (scene.json.gz is
// scene.json), so the compile classifies it as the file it holds.
async function readSidecars(files: readonly File[]): Promise<SidecarFile[]> {
  const problem = sidecarBudgetProblem(files.map((file) => file.size));
  if (problem !== null) throw new Error(problem);
  return Promise.all(
    files.map(async (file) => ({
      name: unzippedName(file.name),
      text: await textFromFile(file, MAX_SIDECAR_BYTES),
    })),
  );
}

// A file's text, read in the page: capped while it streams, and gunzipped when it is gzip.
async function textFromFile(file: File, limit: number): Promise<string> {
  return blobText(file, file.name, limit);
}

// A scene given as a sidecar is opened on its own, not with the structure.
function refuseSceneSidecars(compiler: Compiler, sidecars: readonly SidecarFile[], fileName: string): void {
  for (const sidecar of sidecars) {
    if (compiler.sidecarKind(sidecar.name, sidecar.text) === "scene") {
      throw new Error(`${sidecar.name} is a scene file: open it on its own, not with ${fileName}.`);
    }
  }
}

// The dropped config, read; null when no config was dropped. A config's error is named by the config's file.
function droppedConfig(compiler: Compiler, sidecars: readonly SidecarFile[], fileName: string): SceneConfig | null {
  const picked = compiler.pickConfig(sidecars, fileName);
  if (picked === null) return null;
  try {
    return compiler.loadSceneConfig(picked.name, picked.text);
  } catch (error) {
    throw new ConfigFileError(namedMessage(picked.name, error));
  }
}
