// The chemfiles decoder adapter: what chemfiles gives a binary trajectory (XTC, TRR, DCD)
// as a steps batch, and a whole PDB or GRO file, as DecodedRuns. Readers and topology reading
// are read/binary/chemfiles.ts's; this file only shapes them.

import { errorText } from "@/core/errors";
import { hasVolume } from "@/core/geom/made-up-box";
import { type ResidueRecord } from "@/core/model/atoms";
import { type ReadFailure } from "@/core/model/trajectory";
import {
  type ChemModule,
  type ChemTrajectory,
  memoryReaderOf,
  readChemFile,
  stepReaderOf,
} from "@/read/binary/chemfiles";
import { type ChemFile } from "@/read/binary/first";
import { BINARY_FORMATS } from "@/read/binary/formats";
import { type StepFrame, type StepReader } from "@/read/binary/steps";
import {
  type Batch,
  type CoordinateTriplet,
  type DecodedFrames,
  type DecodedRun,
  type DecodeResult,
  type Decoder,
  type DecodeSetup,
} from "../read-types";
import { chemfilesReaderNamed } from "../readers";
import { columnOfWords } from "../text-column";
import { headerOf } from "./header";

export const CHEMFILES_TRIPLET: CoordinateTriplet = { name: "cartesian", scaled: false, wrapping: "unspecified" };

// A frame copied out of its reader: the reader's view is valid only until its next frame is read.
interface CartesianFrame {
  readonly positions: Float64Array;
  readonly lattice: Float64Array;
  readonly timestep: number | null;
}

// Frame 1's atoms, from its topology: names and elements in file order, and its residues with each atom's record.
interface FirstAtoms {
  readonly names: readonly string[];
  readonly elements: readonly string[];
  readonly residues: readonly ResidueRecord[];
  readonly residueOf: Int32Array;
}

// Frames [from, to) of a reader (indices from 0), copied out in order. `atoms` is the atom count the frames must have, or
// null for the first frame's count; it is returned as the count the run settled on. The run stops at the first frame that
// fails or has another atom count: `failure` is its text, and the frames before it are the valid prefix.
function collectFrames(
  reader: StepReader,
  from: number,
  to: number,
  atoms: number | null,
  name: string,
): { frames: CartesianFrame[]; atoms: number | null; failure: string | null } {
  const frames: CartesianFrame[] = [];
  let expected = atoms;
  for (let index = from; index < to; index++) {
    let frame: StepFrame;
    try {
      frame = reader.frame(index);
    } catch (error) {
      return { frames, atoms: expected, failure: errorText(error) };
    }
    const count = frame.positions.length / 3;
    expected ??= count;
    if (count !== expected) {
      return {
        frames,
        atoms: expected,
        failure: `${name}: frame ${index + 1} has ${count} atoms, but frame 1 has ${expected}`,
      };
    }
    frames.push({
      positions: frame.positions.slice(),
      lattice: Float64Array.from(frame.lattice.flat()),
      timestep: frame.timestep ?? null,
    });
  }
  return { frames, atoms: expected, failure: null };
}

// Frame 1's atoms from its topology's read (read/binary/chemfiles.ts readChemFile). A residue record is made at its first atom.
function firstAtomsOf(file: ChemFile): FirstAtoms {
  const recordOfFirst = new Map<number, number>();
  const residues: ResidueRecord[] = [];
  const residueOf = new Int32Array(file.residues.length).fill(-1);
  file.residues.forEach((first, atom) => {
    if (first < 0) return;
    let record = recordOfFirst.get(first);
    if (record === undefined) {
      record = residues.length;
      recordOfFirst.set(first, record);
      residues.push({ name: file.residueNames[first], firstAtom: first });
    }
    residueOf[atom] = record;
  });
  return { names: file.labels, elements: file.elements, residues, residueOf };
}

// The DecodedFrames of frames that were copied out. The made-up box (R27) is not made here: a frame with no cell keeps its
// Cartesian positions and its zero cell, and its pbc is false on every axis; the normalizer puts the box around the atoms.
// Names, elements, residues and residueOf are frame 1's only (binary steps carry none): `first` is null otherwise.
function decodedOf(
  frames: readonly CartesianFrame[],
  failure: ReadFailure | null,
  atoms: number,
  extra: { readonly ids: readonly string[] | null; readonly first: FirstAtoms | null },
): DecodedFrames {
  const count = frames.length;
  const lattice = new Float64Array(9 * count);
  const pbc = new Uint8Array(3 * count);
  const coords = new Float64Array(3 * atoms * count);
  frames.forEach((frame, index) => {
    lattice.set(frame.lattice, 9 * index);
    for (let row = 0; row < 3; row++) {
      const length2 = frame.lattice[3 * row] ** 2 + frame.lattice[3 * row + 1] ** 2 + frame.lattice[3 * row + 2] ** 2;
      pbc[3 * index + row] = length2 > 0 ? 1 : 0;
    }
    coords.set(frame.positions, 3 * atoms * index);
  });
  const timesteps =
    count > 0 && frames.every((frame) => frame.timestep !== null)
      ? Float64Array.from(frames, (frame) => frame.timestep as number)
      : null;
  return {
    count,
    failure,
    lattice,
    origin: new Float64Array(3 * count),
    pbc,
    coords,
    imageFlags: null,
    ids: extra.ids === null ? null : columnOfWords(extra.ids),
    names: extra.first?.names ?? null,
    elements: extra.first?.elements ?? null,
    types: null,
    typeLabels: null,
    massComments: null,
    residues: extra.first?.residues ?? null,
    residueOf: extra.first?.residueOf ?? null,
    masses: null,
    partial: null,
    timesteps,
  };
}

// One header run from frames: the format and the atom count, with the fields the frames carry.
function runOf(
  setup: DecodeSetup,
  frames: readonly CartesianFrame[],
  failure: ReadFailure | null,
  atoms: number,
  extra: { readonly ids: readonly string[] | null; readonly first: FirstAtoms | null },
): DecodedRun {
  const decoded = decodedOf(frames, failure, atoms, extra);
  return { header: headerOf(setup.format, atoms, null, CHEMFILES_TRIPLET, decoded), frames: decoded };
}

// A run that decodes nothing: the file's first frame failed (or the file could not be opened). Only a whole file returns
// it, as it has no list of runs to leave empty.
function failedRun(setup: DecodeSetup, frame: number, text: string): DecodedRun {
  return runOf(setup, [], { frame, stage: "decode", text }, 0, { ids: null, first: null });
}

// A batch with no frame: no run, and the failure is the result's alone.
function failedResult(frame: number, text: string): DecodeResult {
  return { runs: [], failure: { frame, stage: "decode", text } };
}

// The chemfiles name of a format: a binary trajectory's (its label, in read/binary/formats.ts) or a topology or whole file's (its
// row in readers.ts).
function chemfilesNameOf(format: string): string {
  const binary = BINARY_FORMATS.find((row) => row.label === format);
  if (binary !== undefined) return binary.chemfiles;
  const row = chemfilesReaderNamed(format);
  if (row === undefined) throw new Error(`${format} is not a chemfiles format`);
  return row.chemfilesFormat;
}

// The reader of a batch's payload: a file is read on its Blob (as the binary path does), bytes in memory.
function openTrajectory(chem: ChemModule, payload: Batch["payload"], format: string): ChemTrajectory {
  return "file" in payload ? new chem.BlobReader(payload.file, format) : memoryReaderOf(chem, payload.bytes, format);
}

// The topology read as frame 1's atoms. Its format is the one the setup names, not sniffed from its bytes.
async function topologyOf(chem: ChemModule, topology: { bytes: Uint8Array; format: string }): Promise<ChemFile> {
  return readChemFile(chem, topology.bytes, chemfilesNameOf(topology.format));
}

// The serial numbers of a PDB's atoms, model by model: the trimmed text of columns 7 to 11 of each ATOM or HETATM record, as
// the file writes it (a hybrid-36 serial stays text), or null when an atom has no serial. A file with no MODEL record is
// one model.
function pdbSerials(text: string): string[][] | null {
  const models: string[][] = [];
  let current: string[] | null = null;
  for (const line of text.split("\n")) {
    if (line.startsWith("MODEL")) {
      current = [];
      models.push(current);
      continue;
    }
    if (!line.startsWith("ATOM") && !line.startsWith("HETATM")) continue;
    if (current === null) {
      current = [];
      models.push(current);
    }
    const field = line.slice(6, 11).trim();
    if (field === "") return null;
    current.push(field);
  }
  return models;
}

// The chemfiles Decoder of one read. The module is given (the loader is chemfilesModule on the page). The
// reader of the file is opened by the first batch and kept until close, so an XTC's headers are scanned once; the atom count
// is the first frame's, kept from one batch to the next. A topology is read for a batch that starts at frame 1.
export function createChemfilesDecoder(setup: DecodeSetup, chem: ChemModule): Decoder {
  const format = chemfilesNameOf(setup.format);
  let open: { reader: StepReader; atoms: number | null } | null = null;
  // Chemfiles reports CRYST1 with the model it precedes. Later models without a cell keep the last one read.
  let pdbCell: Float64Array | null = null;
  const withFileCell = (frames: readonly CartesianFrame[]): CartesianFrame[] =>
    frames.map((frame) => {
      if (format !== "PDB") return frame;
      if (hasVolume(frame.lattice)) {
        pdbCell = frame.lattice;
        return frame;
      }
      return pdbCell === null ? frame : { ...frame, lattice: pdbCell };
    });
  return {
    backend: "chemfiles",
    async decode(batch: Batch): Promise<DecodeResult> {
      if (batch.steps === null) throw new Error(`${setup.name}: a binary batch has no steps`);
      if (open === null) {
        try {
          open = {
            reader: stepReaderOf(setup.name, chem, openTrajectory(chem, batch.payload, format), []),
            atoms: null,
          };
          if (format === "PDB" && batch.steps.from > 1 && open.reader.size > 0)
            pdbCell = Float64Array.from(open.reader.frame(0).lattice.flat());
        } catch (error) {
          return failedResult(batch.first, errorText(error));
        }
      }
      if (open.reader.size === 0) return failedResult(batch.first, `${setup.name} has no complete frame`);
      const collected = collectFrames(open.reader, batch.steps.from - 1, batch.steps.to - 1, open.atoms, setup.name);
      open.atoms = collected.atoms;
      const failure: ReadFailure | null =
        collected.failure === null
          ? null
          : { frame: batch.first + collected.frames.length, stage: "decode", text: collected.failure };
      const atoms = collected.atoms ?? 0;
      let first: FirstAtoms | null = null;
      if (batch.first === 0 && collected.frames.length > 0 && setup.topology !== null) {
        let file: ChemFile;
        try {
          file = await topologyOf(chem, setup.topology);
        } catch (error) {
          return failedResult(0, errorText(error));
        }
        if (file.labels.length !== atoms) {
          return failedResult(0, `${setup.name} has ${atoms} atoms, but its topology has ${file.labels.length}`);
        }
        first = firstAtomsOf(file);
      }
      const run = runOf(setup, withFileCell(collected.frames), failure, atoms, { ids: null, first });
      return { runs: collected.frames.length > 0 ? [run] : [], failure };
    },
    // A whole PDB or GRO file: every model (a PDB MODEL, a GRO frame) is one frame, in file order. Frame 1's names
    // and residues come from the file; a PDB's ids are its atom serials when every atom has one, and null otherwise (GRO has
    // none). The file's own cell is read per model; a file with no cell is handled by the normalizer (R27), as for the binary path.
    async decodeWhole(bytes: Uint8Array): Promise<DecodedRun> {
      let file: ChemFile;
      let reader: StepReader;
      try {
        file = await readChemFile(chem, bytes, format);
        reader = stepReaderOf(setup.name, chem, memoryReaderOf(chem, bytes, format), []);
      } catch (error) {
        return failedRun(setup, 0, errorText(error));
      }
      try {
        const atoms = file.labels.length;
        const collected = collectFrames(reader, 0, reader.size, atoms, setup.name);
        const failure: ReadFailure | null =
          collected.failure === null
            ? null
            : { frame: collected.frames.length, stage: "decode", text: collected.failure };
        const serials = format === "PDB" ? pdbSerials(new TextDecoder().decode(bytes)) : null;
        const usable =
          serials !== null &&
          serials.length >= collected.frames.length &&
          serials.every((model) => model.length === atoms);
        const ids = usable ? serials.slice(0, collected.frames.length).flat() : null;
        const first = collected.frames.length > 0 ? firstAtomsOf(file) : null;
        return runOf(setup, withFileCell(collected.frames), failure, atoms, { ids, first });
      } finally {
        reader.close();
      }
    },
    close(): void {
      open?.reader.close();
      open = null;
    },
  };
}
