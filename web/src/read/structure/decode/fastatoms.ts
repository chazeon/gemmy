// The fastatoms decoder of the read's decode stage: a batch's bytes read with readAll, into DecodedFrames
// (read-types.ts), one DecodedRun per header run, with no policy applied. The read (build/trajectory/read-job.ts) decodes with it
// and normalizes the runs (read/structure/normalize). A LAMMPS dump is decoded by decode/dump.ts; the other formats here.

import { decodeText as decodeBytes } from "@/core/bytes/source";
import { type Vec3 } from "@/core/model/ids";
import { type FormatName } from "@/core/model/trajectory";
import { type Atoms, type ReadAllOptions } from "../../../../vendor/fastatoms/index.js";
import { initStructureReader } from "../fastatoms";
import { dataTypeNames } from "../lammps-data";
import { elementMap, preparedText, type TypeChoice, vaspSpecies } from "../read-prep";
import { type Batch, type DecodedRun, type DecodeResult, type Decoder, type DecodeSetup } from "../read-types";
import { type ReaderEntry, readerNamed } from "../readers";
import { tripletOfFormat } from "../triplet";
import { type BatchBytes, batchBytesOf, batchSource, loneCrsToLf } from "./batch-bytes";
import { dataOriginOf } from "./data-text";
import { decodeDumpBatch } from "./dump";
import { type FillSpec, resultOf, runOf, typeLabelsOf } from "./fill";
import { type DecodeOptions, timestepsFrom } from "./options";
import { type DecodeInput, readFrames } from "./read-frames";

// The fastatoms Decoder of one read: made once, with the format, the type map, and the coordinate form a
// POSCAR or XDATCAR's rows take (the caller reads it from the file's own header). fastatoms loads once, here.
export async function createFastatomsDecoder(setup: DecodeSetup): Promise<Decoder> {
  const rowed = setup.format === "vasp" || setup.format === "xdatcar";
  if (rowed && setup.coordinates === null) throw new Error(`${setup.name}: its coordinate form is not given`);
  await initStructureReader();
  const reader = readerNamed(setup.format);
  const typeChoice = setup.typeChoice ?? undefined;
  const coordinates = setup.coordinates ?? "cartesian";
  // One scratch buffer per decoder, reused across batches. Overlapping callers borrow separate buffers.
  let scratch = new Uint8Array(0);
  return {
    backend: "fastatoms",
    async decode(batch: Batch, lean = false): Promise<DecodeResult> {
      const options: DecodeOptions = {
        lean,
        name: setup.name,
        format: setup.format,
        first: batch.first,
        reader,
        typeChoice,
        timesteps: timestepsOf(batch),
        coordinates,
      };
      let borrowed = new Uint8Array(0);
      try {
        const bytes = await batchBytesOf(batch, (size) => {
          borrowed = scratch.byteLength >= size ? scratch : new Uint8Array(size);
          scratch = new Uint8Array(0);
          return borrowed.subarray(0, size);
        });
        if (setup.format === "lammps-dump") return decodeDumpBatch(bytes.bytes, options);
        return decodeTextBatch(bytes, options);
      } finally {
        if (borrowed.byteLength > scratch.byteLength) scratch = borrowed;
      }
    },
    async decodeWhole(bytes: Uint8Array): Promise<DecodedRun> {
      return decodeWholeText(decodeBytes(bytes), setup.format, {
        lean: false,
        name: setup.name,
        format: setup.format,
        first: 0,
        reader,
        typeChoice,
        timesteps: null,
        coordinates,
      });
    },
    close(): void {
      scratch = new Uint8Array(0);
    },
  };
}

const ZERO: Vec3 = [0, 0, 0];
const DECODER = new TextDecoder("utf-8", { ignoreBOM: true });

// An extended XYZ or XDATCAR batch, read from its bytes with one readAll call. Its lone CRs become LF in place, and a
// VASP 4 XDATCAR's species are read from the first frame's header alone.
function decodeTextBatch(batch: BatchBytes, options: DecodeOptions): DecodeResult {
  loneCrsToLf(batch.bytes);
  const { format, reader, typeChoice } = options;
  const triplet = tripletOfFormat(format, options.coordinates);
  if (triplet === null) throw new Error(`${format} has no coordinate triplet`);
  const { headerAt } = batch;
  const headerText = headerAt === null ? "" : DECODER.decode(batch.bytes.subarray(headerAt.start, headerAt.end));
  const read = readFrames(batchSource(batch), readAllOptions(headerText, reader, typeChoice));
  const run = runOf(
    read,
    {
      name: options.name,
      triplet,
      flags: false,
      origins: batch.ranges.map(() => ZERO),
      ids: null,
      elements: null,
      timesteps: timestepsFrom(options, options.first),
      typeLabels: typeLabelsOf(null, typeChoice, read.atoms),
      massComments: null,
      names: null,
      named: true,
      cif: false,
    },
    options.first,
    format,
    null,
  );
  return resultOf([run]);
}

// Every other format's text, as one run: a whole single-structure file is one read with one readAll call.
// Its triplet is tripletOfFormat's (a LAMMPS data file's is Cartesian and wrapped, with image flags when its atoms carry them:
// R2), and it has no flags otherwise. A data file's origin is its header's (R1).
function decodeWholeText(text: string, format: FormatName, options: DecodeOptions): DecodedRun {
  const { reader, typeChoice } = options;
  const data = format === "lammps-data";
  const triplet = data
    ? ({ name: "x", scaled: false, wrapping: "wrapped" } as const)
    : tripletOfFormat(format, options.coordinates);
  if (triplet === null) throw new Error(`${format} has no coordinate triplet`);
  const read = readFrames(wholeTextSource(preparedText(text, reader)), readAllOptions(text, reader, typeChoice));
  const spec: FillSpec = {
    triplet,
    flags: data,
    origins: [data ? dataOriginOf(text) : ZERO],
    ids: null,
    elements: null,
    timesteps: timestepsFrom(options, options.first),
    typeLabels: typeLabelsOf(data ? text : null, typeChoice, read.atoms),
    massComments: data ? dataTypeNames(text).comments : null,
    names: data && typeChoice === undefined ? (atom) => noMapNames(atom, text) : null,
    named: true,
    cif: format === "cif",
    name: options.name,
  };
  return runOf(read, spec, options.first, options.format, null);
}

// A whole file's prepared text as DecodeInput: its one frame, for the whole, the frame alone and the prefix.
function wholeTextSource(prepared: string): DecodeInput<string> {
  return { frames: 1, whole: () => prepared, alone: () => prepared, prefix: () => prepared };
}

function readAllOptions(text: string, reader: ReaderEntry, choice: TypeChoice | undefined): ReadAllOptions {
  return {
    format: reader.fastatomsFormat,
    types: reader.typeNumbers ? elementMap(choice?.map) : undefined,
    ...vaspSpecies(text, reader),
    // R12: a CIF keeps the site of maximum occupancy where sites are disordered.
    ...(reader.fastatomsFormat === "cif" ? { disorder: "max_occupancy" } : {}),
  };
}

// R13 for a data file with no map: a type with a label keeps it, and every other type is named by its number, whatever
// element its mass or Masses comment names (those are the table's evidence, with the comment's label rule).
function noMapNames(atom: Atoms, text: string): string[] {
  const { labeled } = dataTypeNames(text);
  const types = atom.getArray("type") as Float64Array;
  return atom.getLabels().map((label, row) => (labeled.has(types[row]) ? label : String(types[row])));
}

// The batch's timesteps, when every frame has one (a dump's TIMESTEP); null otherwise.
function timestepsOf(batch: Batch): number[] | null {
  if (batch.refs === null) return null;
  const steps = batch.refs.map((ref) => ref.timestep);
  return steps.every((step): step is number => step !== null) ? steps : null;
}
