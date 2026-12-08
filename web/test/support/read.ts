import { concat } from "../../src/core/bytes/concat";
import { openSource } from "../../src/read/gzip/source";
import { createScanner } from "../../src/read/scan/driver";
import { type FrameRef, type FrameScanner } from "../../src/read/scan/types";
import { frameBytes } from "../../src/read/structure/decode/batch-bytes";
import { fastatomsReaders } from "../../src/read/structure/fastatoms-readers";
import { readHead } from "../../src/read/structure/head";
import { type ReadStructureOptions } from "../../src/read/structure/read-prep";

// Test-only: the refs of one whole scan of `bytes` (a push of all of them, then the end of the input), in file order.
export function scanWhole(scanner: FrameScanner, bytes: Uint8Array): FrameRef[] {
  return [...scanner.push(bytes), ...scanner.finish()];
}

// Test-only: the structure of a text (or of bytes) read as a single file: a multi-frame file gives its first complete frame
// (R4, the reader contract; the page shows frame 1), any other file is read whole. Each read is the head's (readHead), so the ids are plain numbers
// (the bundle's runner takes plain values only). A types prompt gives the head it paused on, with its types unresolved.
export async function readStructure(input: string | Uint8Array, options: ReadStructureOptions) {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  const answers = { format: options.format ?? null, configTypes: options.configTypes, pageTypes: options.pageTypes };
  const frame = firstCompleteFrame(bytes, options.fileName);
  const read = await readHead(
    await openSource(new Blob([frame as BlobPart])),
    options.fileName,
    answers,
    fastatomsReaders,
  );
  if (read.kind === "format")
    throw new Error(`cannot read ${options.fileName} as a structure: no format gemmy reads fits it`);
  const head = read.kind === "types" ? read.head : read;
  return {
    structure: plainValues(head.structure),
    ids: head.ids === null ? null : Array.from(head.ids),
    unresolvedTypes: head.unresolvedTypes,
    typeCensus: head.typeCensus,
  };
}

// The value with its undefined keys dropped: the bundle's runner takes plain JSON values only (the old reader's atoms had no
// such keys).
function plainValues<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

// The bytes of a file's first complete frame when it is a multi-frame file, else the bytes themselves.
function firstCompleteFrame(bytes: Uint8Array, name: string): Uint8Array {
  const scanner = createScanner(name);
  let frames: ReturnType<typeof scanner.push>;
  try {
    frames = [...scanner.push(bytes), ...scanner.finish()];
  } catch (error) {
    if (scanner.cursor.row === null) return bytes;
    throw error;
  }
  if (scanner.cursor.row === null) return bytes;
  if (frames.length === 0) throw new Error(`cannot read ${name} as a structure: the file has no complete frame`);
  return frameBytes(bytes, frames[0]);
}

// Test-only (the reader contract): a structure file's bytes as the page reads them. openSource gunzips by the magic bytes
// (never by the name), then readStructure reads the bytes. `base64` is the file's raw bytes.
export async function readStructureFromBase64(base64: string, options: ReadStructureOptions) {
  const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
  const source = await openSource(new Blob([bytes as BlobPart]));
  const parts: Uint8Array[] = [];
  for await (const chunk of source.stream()) parts.push(chunk);
  return readStructure(concat(parts), options);
}
