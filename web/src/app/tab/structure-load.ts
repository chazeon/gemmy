// Loading a structure tab, in the page: the compiler is loaded; the file and its sidecars are read; the LAMMPS types are
// resolved (type-resolution.ts); the config is picked and read (a dropped config, else the defaults); the atoms are
// budgeted, the neighbor source is made, and the scene is compiled. A load that is no longer current stops before its
// next read or compile (app/tab/tab-runtime.ts). The compiler's errors are the messages, named by the file or config they came
// from.
import { signal } from "@preact/signals-core";
import { type ConfigFile, resolvedPeriodic } from "@/build/config/config";
import { type SidecarFile } from "@/build/config/files";
import { type ByteSource, decodeText, withoutBom } from "@/core/bytes/source";
import { errorText, namedMessage } from "@/core/errors";
import { NO_CELL_NOTE } from "@/core/geom/made-up-box";
import { Needs } from "@/core/graph/spec";
import { nextTask } from "@/core/lib/task-queue";
import { type Answers, type Source } from "@/core/model/session";
import { chemFileStructure, chemTopology, firstStructure } from "@/read/binary/first";
import { binaryFormatOf, isBinaryName, isGzippedBinaryName } from "@/read/binary/formats";
import { type BinarySetup } from "@/read/binary/steps";
import { openSource } from "@/read/gzip/source";
import { farNote } from "@/read/structure/far-atoms";
import { rowGuess } from "@/read/structure/format-guess";
import { handoffOf, type TypesPause } from "@/read/structure/head";
import { labelsWithoutElement, withLabelElements } from "@/read/structure/label-elements";
import {
  type ChemfilesEntry,
  chemfilesReaderFor,
  chemfilesReaderNamed,
  formatLabel,
  readerFor,
} from "@/read/structure/readers";
import { type Structure } from "@/read/structure/structure";
import { BUILDING_SCENE, FINDING_NEIGHBORS, READING_ATOMS, reportAtoms, reportStage } from "@/view/page/load-progress";
import { type Compiler, compilerMeta, loadCompiler } from "@/view/scene/compiler";
import { isSidecarName } from "@/view/scene/drop";
import { firstFrameOf, readChemFileIn } from "@/view/scene/motion-client";
import { blobText, cappedSource, readCapped, SceneError, unzippedName } from "@/view/scene/read";
import { colorScheme } from "./color-scheme";
import { baseAtomBudgetProblem, MAX_SIDECAR_BYTES, sidecarBudgetProblem } from "./load-budgets";
import { type Loaded, type NeedsInput, needInput } from "./read-input";
import { compileModel, type ModelParts, type StructureModel } from "./structure-model";
import { ConfigFileError, type Resolved, resolveTypes } from "./type-resolution";

export type StructureSource = Extract<Source, { kind: "structure" }>;

// What a structure load yields: the scene, its model, and what the page says about the types it used. `trajectory` is the
// read of its remaining frames, when the file is a trajectory: the page starts it once the tab is shown (app/shell/show-tab.ts).
export type StructureLoaded = Loaded & { model: StructureModel; warnings: string[] };

// What a structure file the page cannot compile says on the card (a single-file page has no compiler).
export const ONE_FILE_MESSAGE =
  "This page is one self-contained file and cannot compile structures. Run gemmy compile, or open the hosted viewer or gemmy serve.";

// The rest of a load, once its files are read: with the answers, the progress's signal and, on a resume, the read a types question
// paused.
type Rest = (answers: Answers, stopped: AbortSignal, held?: TypesPause) => Promise<StructureLoaded>;

// The rest of a load as the card's read: a types question it asks keeps its paused read, and its `resume` runs the rest again with
// the answers' map. The files were read before the question, so a resume reads none.
function holdingTypes(rest: Rest): Rest {
  const run: Rest = async (answers, stopped, held) => {
    try {
      return await rest(answers, stopped, held);
    } catch (error) {
      const asked = error instanceof Needs ? (error.question as NeedsInput) : null;
      if (asked?.need !== "types" || asked.paused === undefined) throw error;
      const paused = asked.paused;
      needInput({ ...asked, resume: (next, signal) => run(next, signal, paused) });
    }
  };
  return run;
}

// A structure source loaded with the cards' `answers`: the scene, or the question the read asks the card (NeedsInput, read-input.ts).
// The progress it reports stops with `stopped`. Throws ConfigFileError for a config that does not read.
export async function loadStructure(
  source: StructureSource,
  answers: Answers,
  stopped: AbortSignal,
): Promise<StructureLoaded> {
  if (compilerMeta() === null) throw new Error(ONE_FILE_MESSAGE);
  const compiler = await loadCompiler();
  const fileName = source.file.name;
  if (isBinaryName(fileName)) return loadBinary(compiler, source, answers, stopped);
  const chemical = chemfilesRowFor(answers, fileName);
  if (chemical !== undefined) return loadChemfiles(compiler, source, answers, stopped, chemical);
  // A file no name rule takes has no format until the user says what it is: the card asks, with the format its head points to.
  if (answers.format === undefined && readerFor(fileName) === undefined) {
    const guess = await rowGuess(source.file);
    return needInput({ need: "format", fileName, guess, chosen: null });
  }
  // The file is read once, as its head (read/structure/head.ts): frame 1 is its structure, and a trajectory is told from the head.
  // The size rule of a file read whole is the loader's (view/scene/read.ts).
  const input = cappedSource(await openSource(source.file), fileName);
  const { sidecars, dropped } = await sidecarsOf(compiler, source.sidecars, fileName);
  const rest = holdingTypes(async (next, signal, held) => {
    // The atoms stage starts once the file's head is read (the read reports it), so the file's bytes show as the file's read.
    const atoms = () => reportStage(signal, READING_ATOMS);
    const maps = { config: dropped?.config.types, page: next.types, format: next.format };
    const resolved = await resolveTypes(compiler, input, fileName, maps, next.autoMatch !== false, atoms, held).catch(
      (error) => formatAsk(error, source, next),
    );
    const loaded = await finishStructure(signal, { compiler, fileName, dropped, sidecars }, resolved);
    if (resolved.note !== null) loaded.warnings.push(resolved.note);
    // The rest of the file is read with the types this first frame was read with.
    if (resolved.trajectory) {
      loaded.trajectory = {
        file: source.file,
        options: { fileName, format: next.format, configTypes: dropped?.config.types, pageTypes: resolved.types },
        head: handoffOf(resolved.head),
      };
    }
    return loaded;
  });
  return rest(answers, stopped);
}

// The chemfiles row (a PDB or GRO) a source is read with: the format the user chose, else the one its name takes.
function chemfilesRowFor(answers: Answers, fileName: string): ChemfilesEntry | undefined {
  return answers.format === undefined ? chemfilesReaderFor(fileName) : chemfilesReaderNamed(answers.format);
}

// A PDB, GRO or TPR opened on its own (not as a binary trajectory's topology): chemfiles reads it in the motion worker, loaded
// on first use. Its atoms are shown at the file's positions in the file's cell (made up around them when the file has
// none). A PDB or GRO that holds more than one frame is a trajectory: this is its frame 1, and the frames are read from the
// file itself, which is its own topology.
async function loadChemfiles(
  compiler: Compiler,
  source: StructureSource,
  answers: Answers,
  stopped: AbortSignal,
  row: ChemfilesEntry,
): Promise<StructureLoaded> {
  const fileName = source.file.name;
  const input = await openSource(source.file);
  const bytes = await chemfilesBytes(input, fileName, row);
  const { sidecars, dropped } = await sidecarsOf(compiler, source.sidecars, fileName);
  reportStage(stopped, READING_ATOMS);
  const file = await readChemFileIn({ name: fileName, bytes, chemfiles: row.chemfilesFormat }).catch((error) =>
    formatAsk(error, source, answers),
  );
  const structure = chemFileStructure(fileName, file);
  // The labels with no element are asked for once, after the atoms are read: the card's pick re-runs the load with it.
  const known = labeled(fileName, structure, answers, dropped);
  const resolved = { structure: known, picked: answers.labelElements, trajectory: file.frames > 1 };
  const loaded = await finishStructure(stopped, { compiler, fileName, dropped, sidecars }, resolved);
  if (file.frames > 1) {
    // The worker reads plain bytes. Reuse a plain file after stripping any text BOM.
    const blob = input.seekable ? await plainChemfilesBlob(source.file, row) : new Blob([bytes as BlobPart]);
    const setup: BinarySetup = { file: blob, name: fileName, chemfiles: row.chemfilesFormat };
    loaded.trajectory = { file: source.file, options: { fileName }, binary: { setup, first: structure } };
  }
  return loaded;
}

// The bytes chemfiles reads a file from: a text format's text as the page reads it (gunzipped when gzip), a binary one's own.
async function chemfilesBytes(input: ByteSource, fileName: string, row: ChemfilesEntry): Promise<Uint8Array> {
  const bytes = await readCapped(input.stream(), fileName);
  return row.binary === true ? bytes : new TextEncoder().encode(decodeText(bytes));
}

function plainChemfilesBlob(file: File, row: ChemfilesEntry): Blob | Promise<Blob> {
  return row.binary === true ? file : withoutBom(file);
}

// The topology the worker reads frame 1 from. A plain file goes as it is: only its first frame is read, so the whole-file
// size limit does not apply to it. Its bytes reach chemfiles, which does not skip a UTF-8 byte order mark as the page's text
// reading does, so a text format's mark is cut off (its first three bytes only). A gzipped one is unzipped here, as it is
// when opened on its own.
async function topologyBlob(file: File, row: ChemfilesEntry): Promise<Blob> {
  const input = await openSource(file);
  if (input.seekable) return plainChemfilesBlob(file, row);
  return new Blob([(await chemfilesBytes(input, file.name, row)) as BlobPart]);
}

// A PDB or GRO structure with the elements the config's labels.elements and the open card's picks give its labels. A label
// that still has no element is asked for once, on the card (a question); with the picks made (even none) the file opens.
function labeled(fileName: string, structure: Structure, answers: Answers, dropped: ConfigFile | null): Structure {
  const known = withLabelElements(structure, { ...answers.labelElements, ...dropped?.config.labels.elements });
  const missing = labelsWithoutElement(known);
  if (answers.labelElements === undefined && missing.length > 0) {
    return needInput({ need: "label-elements", fileName, labels: missing });
  }
  return known;
}

// A binary trajectory. It has no atoms of its own: its topology is the structure file dropped with it (its only
// structure sidecar), read as a structure file is, or a PDB or GRO read by chemfiles. Frame 1's positions come from a worker
// (view/scene/motion-client.ts), and the structure is the topology's atoms at those positions. The trajectory is then started
// as a text trajectory is, with its setup.
async function loadBinary(
  compiler: Compiler,
  source: StructureSource,
  answers: Answers,
  stopped: AbortSignal,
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
  const others = source.sidecars.filter((file) => file !== topologyFile);
  const { sidecars, dropped } = await sidecarsOf(compiler, others, fileName);
  // A PDB or GRO topology is read by the worker with frame 1 (from its bytes, gunzipped as it is when opened on its own); any
  // other is read here, as a structure file.
  const chemicalTopology = chemfilesReaderFor(unzippedName(topologyFile.name)) ?? null;
  reportStage(stopped, READING_ATOMS);
  // The rest of the load, once the topology's types are known (`readTopology` is null for a chemical topology, read by the worker).
  const finish = async (readTopology: Found | null, signal: AbortSignal, next: Answers): Promise<StructureLoaded> => {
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
    const topology: Found = readTopology ?? {
      structure: chemTopology(topologyFile.name, frame.elements, frame.labels, frame.residues),
    };
    const read = firstStructure(fileName, topology.structure, frame);
    const first = chemicalTopology === null ? read : labeled(fileName, read, next, dropped);
    const setup: BinarySetup = { file: source.file, name: fileName, chemfiles: format.chemfiles };
    const resolved = { ...topology, structure: first, picked: next.labelElements, trajectory: true };
    const loaded = await finishStructure(signal, { compiler, fileName, dropped, sidecars }, resolved);
    loaded.trajectory = { file: source.file, options: { fileName }, binary: { setup, first } };
    return loaded;
  };
  if (chemicalTopology !== null) return finish(null, stopped, answers);
  // The topology's types question: its answer resumes the topology's read, then the binary load goes on with the resolved types.
  const input = cappedSource(await openSource(topologyFile), topologyFile.name);
  const rest = holdingTypes(async (next, signal, held) => {
    const maps = { config: dropped?.config.types, page: next.types };
    const resolved = await resolveTypes(
      compiler,
      input,
      topologyFile.name,
      maps,
      next.autoMatch !== false,
      undefined,
      held,
    );
    return finish(resolved, signal, next);
  });
  return rest(answers, stopped);
}

// The message for a binary trajectory dropped without a topology.
export function missingTopology(fileName: string): string {
  return `${fileName} is a binary trajectory, which has no atom names or elements of its own. Drop its topology with it: a POSCAR, XYZ, CIF or LAMMPS data file, or a PDB, GRO or TPR file, of the same atoms in the same order.`;
}

// A read with the format the user chose that fails is the card's again, with the format and the reason. A config's error and a
// read's own error (a scene file, a missing file) are not the format's: they are thrown as they are.
function formatAsk(error: unknown, source: StructureSource, answers: Answers): never {
  const own = error instanceof SceneError || error instanceof ConfigFileError || error instanceof Needs;
  if (answers.format === undefined || own) throw error;
  const { name } = source.file;
  const reason = `${name} could not be read as ${formatLabel(answers.format)}: ${errorText(error)}`;
  return needInput({ need: "format", fileName: name, guess: null, chosen: answers.format, error: reason });
}

// What a structure's compile takes from its read: the Structure, and the types the read used.
type Found = Pick<Resolved, "structure" | "types" | "applied" | "learned">;

async function yieldLoad(signal: AbortSignal): Promise<void> {
  await nextTask();
  signal.throwIfAborted();
}

// The rest, once the types are resolved.
async function finishStructure(
  stopped: AbortSignal,
  {
    compiler,
    fileName,
    dropped,
    sidecars,
  }: { compiler: Compiler; fileName: string; dropped: ConfigFile | null; sidecars: readonly SidecarFile[] },
  resolved: Found & { picked?: Readonly<Record<string, string>>; trajectory?: boolean },
): Promise<StructureLoaded> {
  const { picked, trajectory = false } = resolved;
  reportAtoms(stopped, resolved.structure.atoms.length);
  reportStage(stopped, FINDING_NEIGHBORS);
  if (trajectory) await yieldLoad(stopped);
  // The base structure is budgeted before the defaults derive their bonds, which search the structure's unit cell.
  const base = baseAtomBudgetProblem(fileName, resolved.structure.atoms.length);
  if (base !== null) throw new Error(base);
  // The config the structure compiles with: the dropped one, else the defaults with the structure filled in. Detection fills the
  // lists the config leaves out (bonds, polyhedra, rings), once, as ordinary rules.
  const made =
    dropped === null
      ? compiler.defaultConfig(fileName, resolved.structure, colorScheme.peek())
      : compiler.detectInto(dropped.config, resolved.structure, dropped.absent);
  // What the open card picked is written to the config, under the entries it already has.
  const config = { ...made, labels: { ...made.labels, elements: { ...picked, ...made.labels.elements } } };
  // Every atom of the file stays in the structure; the far ones (at the bond search cutoff this config compiles with) are only
  // left out of the neighbor search and not drawn.
  const { structure } = resolved;
  const neighbors = compiler.neighborSource(structure, resolvedPeriodic(config.cell, structure.pbc));
  const farCount = neighbors.far(compiler.bondCutoff(config, true)).atoms.length;
  const parts: ModelParts = {
    fileName,
    structure,
    neighbors,
    files: compiler.fileSource(sidecars),
    config: signal(config),
    types: resolved.types,
    compiler,
    trajectory,
  };
  // The read's note comes first: a partly occupied site (R12) is said before the compile's own warnings.
  const warnings: string[] = [];
  if (farCount > 0) warnings.push(farNote(farCount));
  const partial = compiler.partialNote(structure.partial);
  if (partial !== null) warnings.push(partial);
  if (resolved.structure.madeUpCorner !== null) warnings.push(NO_CELL_NOTE);
  reportStage(stopped, BUILDING_SCENE);
  if (trajectory) await yieldLoad(stopped);
  const model: StructureModel = { ...parts, compiled: compileModel(parts, warnings) };
  if (trajectory) await yieldLoad(stopped);
  return {
    doc: model.compiled,
    name: fileName,
    model,
    warnings,
    applied: resolved.applied,
    learned: resolved.learned,
  };
}

// The sidecars of a structure, read, none of them a scene, and the config among them (null when none was dropped).
async function sidecarsOf(compiler: Compiler, files: readonly File[], fileName: string) {
  const sidecars = await readSidecars(files);
  refuseSceneSidecars(compiler, sidecars, fileName);
  return { sidecars, dropped: droppedConfig(compiler, sidecars, fileName) };
}

// The sidecars, read under their budget. A gzipped sidecar takes the name it has once gunzipped (scene.json.gz is
// scene.json), so the compile classifies it as the file it holds.
async function readSidecars(files: readonly File[]): Promise<SidecarFile[]> {
  const problem = sidecarBudgetProblem(files.map((file) => file.size));
  if (problem !== null) throw new Error(problem);
  return Promise.all(
    files.map(async (file) => ({
      name: unzippedName(file.name),
      text: await blobText(file, file.name, MAX_SIDECAR_BYTES),
    })),
  );
}

// A scene given as a sidecar is opened on its own, not with the structure.
export function refuseSceneSidecars(compiler: Compiler, sidecars: readonly SidecarFile[], fileName: string): void {
  for (const sidecar of sidecars) {
    if (compiler.sidecarKind(sidecar.name, sidecar.text) === "scene") {
      throw new Error(`${sidecar.name} is a scene file: open it on its own, not with ${fileName}.`);
    }
  }
}

// The dropped config, read; null when no config was dropped. A config's error is named by the config's file.
function droppedConfig(compiler: Compiler, sidecars: readonly SidecarFile[], fileName: string): ConfigFile | null {
  const picked = compiler.pickConfig(sidecars, fileName);
  if (picked === null) return null;
  try {
    return compiler.loadConfigFile(picked.name, picked.text);
  } catch (error) {
    throw new ConfigFileError(namedMessage(picked.name, error));
  }
}
