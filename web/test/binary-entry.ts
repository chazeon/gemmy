// Test-only: the binary read (binary/, trajectory/binary-source.ts) through the real read job, in node. The
// chemfiles module is the node build (web/vendor/chemfiles/node), loaded by its file URL, which the test passes in, so the
// module is not bundled. The file's reader is in memory, with the same calls as BlobReader in a worker. Re-exported by
// compile-entry.ts, which the node runner bundles.
import { checked, type ChemModule, readChemFile, readFirstFrame, stepReaderOf } from "../src/binary/chemfiles";
import { withoutBom } from "../src/bytes/source";
import { binaryFormatOf } from "../src/binary/formats";
import { chemFileStructure, firstStructure } from "../src/binary/first";
import { boxOf } from "../src/structure/made-up-box";
import { type BinarySetup, identityOf, type StepReader, StepsRuntime, unitLattice } from "../src/binary/steps";
import type { Structure } from "../src/structure/structure";
import { inlineExecutor } from "../src/motion/pool";
import { BinaryFrameSource } from "../src/trajectory/binary-source";
import { batchSizeAt } from "../src/trajectory/batch-size";
import { TrajectoryRead } from "../src/trajectory/read-job";
import { readStructure } from "../src/structure/fastatoms";
import { sourcesOf } from "../src/scene/drop";
import { chemfilesReaderFor, chemfilesReaderNamed } from "../src/structure/readers";
import { fileText } from "../src/scene/read";
import { labelsWithoutElement, withLabelElements } from "../src/structure/label-elements";
import { parseSceneConfig, resolvedPeriodic } from "../src/compile/config";
import { MapFileSource } from "../src/compile/files";
import { compileScene } from "../src/compile/pipeline";
import { neighborSource } from "../src/structure/neighbors";

export { chemfilesRowOf, isTpr } from "../src/structure/chem-sniff";
export { guessElement } from "../src/structure/element-guess";

// The bytes of a base64 fixture.
function bytesOf(base64: string): Uint8Array {
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
}

// The node build, loaded from its file URL and made ready.
async function nodeChemfiles(url: string): Promise<ChemModule> {
  const chem: ChemModule = await import(url);
  await chem.ready();
  return chem;
}

// A file's reader on its bytes in memory, with a chemfiles module the test has loaded.
async function openBytesSteps(chem: ChemModule, setup: BinarySetup): Promise<StepReader> {
  const warnings: string[] = [];
  chem.setWarningCallback((message) => warnings.push(message));
  const bytes = new Uint8Array(await setup.file.arrayBuffer());
  const trajectory = new chem.MemoryReader(bytes, setup.chemfiles, setup.name);
  return checked(setup, stepReaderOf(setup.name, chem, trajectory, warnings));
}

// The setup a page would give a binary read: the file as a Blob, the topology's identity, and frame 1's pbc and box (made
// up when frame 1 has no cell), which the page learns from the file's first frame. The first frame is read once, here.
async function setupOf(
  chem: ChemModule,
  file: Blob,
  name: string,
  format: string,
  topologyText: string,
  topologyName: string,
) {
  const topology = readStructure(topologyText, { fileName: topologyName }).structure;
  const opening: BinarySetup = {
    file,
    name,
    chemfiles: format,
    pbc: [true, true, true],
    box: { lattice: unitLattice(), corner: [0, 0, 0] },
    identity: identityOf(topology),
  };
  const reader = await openBytesSteps(chem, opening);
  let first: Structure;
  try {
    first = firstStructure(name, topology, reader.frame(0));
  } finally {
    reader.close();
  }
  const setup: BinarySetup = { ...opening, pbc: first.pbc, box: boxOf(first) };
  return { setup, topology, first };
}

// A binary trajectory read to its end, in the parse, through the read job. The messages are summarized: the kinds, the
// index count, the done note, the error, and every frame's fractional coordinates and cell.
export async function binaryRead(
  chemfilesUrl: string,
  base64: string,
  format: string,
  name: string,
  topologyText: string,
  topologyName: string,
  batchBytes: number,
) {
  const chem = await nodeChemfiles(chemfilesUrl);
  const { setup, first } = await setupOf(chem, new Blob([bytesOf(base64)]), name, format, topologyText, topologyName);
  return readSummary(chem, setup, first, batchBytes);
}

// A PDB or GRO that holds several frames, read as the page reads it (ui/structure-load.ts loadChemfiles): its own first
// frame is the structure, the file is its own topology, and `frames` is the count chemfiles gives. A file with one frame
// has no read (`read` is null). The read is summarized as binaryRead's is.
export async function chemTrajectoryRead(
  chemfilesUrl: string,
  base64: string,
  format: string,
  name: string,
  batchBytes: number,
) {
  const chem = await nodeChemfiles(chemfilesUrl);
  const bytes = bytesOf(base64);
  const file = await readChemFile(chem, name, bytes, format);
  const first = chemFileStructure(name, file);
  if (file.frames < 2) return { frames: file.frames, read: null };
  const setup: BinarySetup = {
    file: new Blob([bytes as BlobPart]),
    name,
    chemfiles: format,
    pbc: first.pbc,
    box: boxOf(first),
    identity: identityOf(first),
  };
  return { frames: file.frames, read: await readSummary(chem, setup, first, batchBytes) };
}

// A binary read to its end through the read job, summarized: the kinds of the messages, the index count, the done note, the
// error, and every frame's fractional coordinates and cell.
async function readSummary(chem: ChemModule, setup: BinarySetup, first: Structure, batchBytes: number) {
  const runtime = new StepsRuntime(setup, (binary) => openBytesSteps(chem, binary));
  const source = new BinaryFrameSource(runtime, first);
  const name = setup.name;
  const posted: { kind: string; [key: string]: unknown }[] = [];
  await new TrajectoryRead({
    source,
    options: { fileName: name },
    periodic: first.pbc,
    executor: inlineExecutor(null, runtime),
    bake: null,
    mode: "read",
    batchBytes,
    post: (message) => {
      posted.push(message as unknown as { kind: string });
    },
  }).run();
  runtime.close();
  let base: Float64Array | null = null;
  const summary = {
    kinds: [] as string[],
    count: null as number | null,
    note: null as string | null,
    error: null as string | null,
    frames: [] as unknown[],
    // The number of frames each frames message carried, in order (the batches as the page got them).
    perMessage: [] as number[],
  };
  for (const message of posted) {
    summary.kinds.push(message.kind);
    if (message.kind === "index") summary.count = message.frames as number;
    if (message.kind === "done") summary.note = message.note as string | null;
    if (message.kind === "error") summary.error = message.message as string;
    // The page keeps each frame's fractions less the base (the whole cells of frame 1); the base comes with the first
    // batch, and the summary adds it back, so the frames are the fractions the coordinator gave.
    if (message.kind === "frames") {
      summary.perMessage.push((message.frames as unknown[]).length);
      if (message.base !== null) base = message.base as Float64Array;
      for (const frame of message.frames as { fractional: Float32Array; lattice: unknown; timestep: unknown }[]) {
        const fractional = Array.from(frame.fractional, (value, j) => value + (base?.[j] ?? 0));
        summary.frames.push({ fractional, lattice: frame.lattice, timestep: frame.timestep });
      }
    }
  }
  return summary;
}

// The binary format a file's first bytes say (its name, or null), for the magic of each format.
export function formatNameOf(base64: string): string | null {
  return binaryFormatOf(bytesOf(base64))?.label ?? null;
}

// The first frame's error, as the page sees it when a file cannot start: the reader's message, or the count error.
export async function binaryFirst(
  chemfilesUrl: string,
  base64: string,
  format: string,
  name: string,
  topologyText: string,
  topologyName: string,
): Promise<{ atoms: number } | { error: string }> {
  const chem = await nodeChemfiles(chemfilesUrl);
  try {
    const { first } = await setupOf(chem, new Blob([bytesOf(base64)]), name, format, topologyText, topologyName);
    return { atoms: first.atoms.length };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

// The drop's sources for files of these names (scene/drop.ts sourcesOf): each source's file and its sidecars, by name.
export function dropSources(names: string[]): { file: string; sidecars: string[] }[] {
  return sourcesOf(names.map((name) => new File([""], name))).flatMap((source) => {
    if (source.kind === "structure")
      return [{ file: source.file.name, sidecars: source.sidecars.map((file) => file.name) }];
    if (source.kind === "file") return [{ file: source.file.name, sidecars: [] }];
    return [];
  });
}

// A PDB or GRO opened on its own, as the page opens it (ui/structure-load.ts loadChemfiles): the row is the chosen format's
// or the file name's. The result has the shape of the reader contract's page read (`structure`).
export async function readChemFromBase64(
  chemfilesUrl: string,
  base64: string,
  options: { fileName: string; format?: string },
) {
  const row =
    options.format === undefined ? chemfilesReaderFor(options.fileName) : chemfilesReaderNamed(options.format);
  if (row === undefined) throw new Error(`${options.fileName} is not a chemfiles format`);
  const text = await fileText(bytesOf(base64));
  const file = await readChemFile(
    await nodeChemfiles(chemfilesUrl),
    options.fileName,
    new TextEncoder().encode(text),
    row.chemfilesFormat,
  );
  const structure = chemFileStructure(options.fileName, file);
  return { structure };
}

// A PDB or GRO compiled as the page compiles it (ui/structure-load.ts): its atoms as the scene draws them, each with its
// label and element, under a config given as data (the precedence of `labels.elements` over the file's elements).
export async function compileChemFromBase64(
  chemfilesUrl: string,
  base64: string,
  options: { fileName: string; config: unknown },
) {
  const { structure } = await readChemFromBase64(chemfilesUrl, base64, { fileName: options.fileName });
  const config = parseSceneConfig(options.config);
  const source = neighborSource(structure, resolvedPeriodic(config.cell, structure.pbc));
  const scene = compileScene(structure, source, config, new MapFileSource({}));
  return scene.primitives.atoms.map((atom) => ({ label: atom.label, element: atom.element }));
}

// A PDB or GRO compiled as the page compiles it: the x position of each atom the scene draws, under a config given as data
// (the residues Keep molecules whole places by their centers).
export async function compileChemPositionsFromBase64(
  chemfilesUrl: string,
  base64: string,
  options: { fileName: string; config: unknown },
) {
  const { structure } = await readChemFromBase64(chemfilesUrl, base64, { fileName: options.fileName });
  const config = parseSceneConfig(options.config);
  const source = neighborSource(structure, resolvedPeriodic(config.cell, structure.pbc));
  const scene = compileScene(structure, source, config, new MapFileSource({}));
  const at = new Map(scene.points.map((point) => [point.id, point.position[0]]));
  return scene.primitives.atoms.map((atom) => Math.round((at.get(atom.point_id) as number) * 1e6) / 1e6);
}

// A PDB or GRO's labels that have no element (what the open card asks about), then the same after a map gives one of them
// an element, as the page applies the card's picks (ui/structure-load.ts labeled).
export async function unresolvedLabelsFromBase64(
  chemfilesUrl: string,
  base64: string,
  options: { fileName: string; picks: Record<string, string> },
) {
  const { structure } = await readChemFromBase64(chemfilesUrl, base64, { fileName: options.fileName });
  return {
    before: labelsWithoutElement(structure),
    after: labelsWithoutElement(withLabelElements(structure, options.picks)),
  };
}

// The sizes of the first `count` batches of a read whose full batch is `full` bytes (batch-size.ts batchSizeAt).
export function batchPlan(full: number, count: number): number[] {
  return Array.from({ length: count }, (_, k) => batchSizeAt(k, full));
}

// The pieces of chemfiles' writer this test uses (chemfiles.d.mts has the full typings), and the node modules it writes with,
// named by a variable so that the page's type check does not need node's typings.
interface ChemWriter {
  Frame: new () => { addAtom(atom: unknown, at: number[]): void; setCell(cell: unknown): void };
  Atom: new (name: string) => unknown;
  UnitCell: new (lengths: number[], angles: number[]) => unknown;
  Trajectory: new (path: string, mode: string) => { write(frame: unknown): void; close(): void };
}
const NODE_FS = "node:fs";
const NODE_OS = "node:os";
const NODE_PATH = "node:path";

// Frame 1 of an XTC of `atoms` atoms with its GRO topology, as the motion worker reads it (readFirstFrame): the atoms sit on
// a grid, atom k at x = (k mod 1000) / 100 Å and y = floor(k / 1000) / 100 Å. A topology this large makes the reader's memory
// grow while it is parsed. The result is the frame's coordinate count, its last atom's x and y, and the topology's atom count.
export async function bigFirstFrame(chemfilesUrl: string, atoms: number) {
  const chem = await nodeChemfiles(chemfilesUrl);
  const writer = chem as unknown as ChemWriter;
  const { mkdtempSync, readFileSync } = await import(NODE_FS);
  const { tmpdir } = await import(NODE_OS);
  const { join } = await import(NODE_PATH);
  const path = join(mkdtempSync(join(tmpdir(), "gemmy-big-")), "big.xtc");
  const frame = new writer.Frame();
  const rows: string[] = [];
  for (let k = 0; k < atoms; k++) {
    const x = (k % 1000) / 100;
    const y = Math.floor(k / 1000) / 100;
    frame.addAtom(new writer.Atom("C"), [x, y, 1]);
    rows.push(
      `${"1".padStart(5)}RES  ${"C".padStart(5)}${String((k + 1) % 100000).padStart(5)}${(x / 10).toFixed(3).padStart(8)}${(y / 10).toFixed(3).padStart(8)}${"0.100".padStart(8)}`,
    );
  }
  frame.setCell(new writer.UnitCell([100, 100, 100], [90, 90, 90]));
  const out = new writer.Trajectory(path, "w");
  out.write(frame);
  out.close();
  const gro = `big\n${atoms}\n${rows.join("\n")}\n  10.000  10.000  10.000\n`;
  const setup: BinarySetup = {
    file: new Blob([readFileSync(path) as BlobPart]),
    name: "big.xtc",
    chemfiles: "XTC",
    pbc: [true, true, true],
    box: {
      lattice: [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ],
      corner: [0, 0, 0],
    },
    identity: { numbers: null, types: null, labels: null },
  };
  const steps = new StepsRuntime(setup, (binary) => openBytesSteps(chem, binary));
  try {
    const first = await readFirstFrame(chem, steps, {
      bytes: new TextEncoder().encode(gro),
      name: "big.gro",
      chemfiles: "GRO",
    });
    const last = first.positions.length - 3;
    return {
      coordinates: first.positions.length,
      lastX: first.positions[last],
      lastY: first.positions[last + 1],
      elements: first.elements.length,
    };
  } finally {
    steps.close();
  }
}

// The atoms that frame 1 of an XTC reads from a PDB topology's bytes after the page's BOM strip (ui/structure-load.ts
// topologyBlob), as the motion worker reads them. `strip` false hands the bytes over as they are.
export async function pdbTopologyAtoms(chemfilesUrl: string, xtc64: string, pdb64: string, strip: boolean) {
  const chem = await nodeChemfiles(chemfilesUrl);
  const blob = new Blob([bytesOf(pdb64)]);
  const bytes = new Uint8Array(await (strip ? await withoutBom(blob) : blob).arrayBuffer());
  const setup: BinarySetup = {
    file: new Blob([bytesOf(xtc64)]),
    name: "orth.xtc",
    chemfiles: "XTC",
    pbc: [true, true, true],
    box: { lattice: unitLattice(), corner: [0, 0, 0] },
    identity: { numbers: null, types: null, labels: null },
  };
  const steps = new StepsRuntime(setup, (binary) => openBytesSteps(chem, binary));
  try {
    return (await readFirstFrame(chem, steps, { bytes, name: "topo.pdb", chemfiles: "PDB" })).elements.length;
  } finally {
    steps.close();
  }
}
