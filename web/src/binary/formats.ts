// The binary trajectory formats the page reads through chemfiles (docs/plans/trajectory-clean-design.md). A file's
// first bytes say its format (its magic); its name only says what it is when it is dropped, before its bytes are read.
// One row per format. The formats are DCD, XTC and TRR; the chemfiles name is the one the reader is given.

export interface BinaryFormat {
  // The name the page shows, and the format name chemfiles reads it with.
  readonly label: string;
  readonly chemfiles: string;
  // The extension a dropped file of this format is named with.
  readonly extension: string;
  // Whether the first bytes say this format.
  matches(head: Uint8Array): boolean;
}

// The bytes at `at` equal `expected`.
function bytesAt(head: Uint8Array, at: number, expected: readonly number[]): boolean {
  return expected.every((byte, k) => head[at + k] === byte);
}

// The magic of an XDR trajectory header: a big-endian int32 (1995 for XTC, 1993 for TRR).
const XTC_MAGIC = [0x00, 0x00, 0x07, 0xcb];
const TRR_MAGIC = [0x00, 0x00, 0x07, 0xc9];
// A DCD starts with a Fortran record of 84 bytes, then "CORD": little-endian (84, 0, 0, 0) or big-endian (0, 0, 0, 84).
const DCD_RECORD_LITTLE = [84, 0, 0, 0];
const DCD_RECORD_BIG = [0, 0, 0, 84];
const DCD_TAG = [0x43, 0x4f, 0x52, 0x44];

export const BINARY_FORMATS: readonly BinaryFormat[] = [
  {
    label: "DCD",
    chemfiles: "DCD",
    extension: ".dcd",
    matches: (head) =>
      (bytesAt(head, 0, DCD_RECORD_LITTLE) || bytesAt(head, 0, DCD_RECORD_BIG)) && bytesAt(head, 4, DCD_TAG),
  },
  {
    label: "XTC",
    chemfiles: "XTC",
    extension: ".xtc",
    matches: (head) => bytesAt(head, 0, XTC_MAGIC),
  },
  {
    label: "TRR",
    chemfiles: "TRR",
    extension: ".trr",
    matches: (head) => bytesAt(head, 0, TRR_MAGIC),
  },
];

// The extensions of BINARY_FORMATS without their dot, as a pattern, for the name tests.
const EXTENSIONS = BINARY_FORMATS.map((format) => format.extension.slice(1)).join("|");
const BINARY_NAME = new RegExp(`\\.(${EXTENSIONS})(\\.gz)?$`, "i");
const GZIPPED_BINARY_NAME = new RegExp(`\\.(${EXTENSIONS})\\.gz$`, "i");

// The binary format the first bytes of a file say, or null when they say none (a text file, a gzip file, or another format).
export function binaryFormatOf(head: Uint8Array): BinaryFormat | null {
  return BINARY_FORMATS.find((format) => format.matches(head)) ?? null;
}

// Whether a file name is a binary trajectory's by its extension, gzipped or not. A gzipped one is named so that the page can
// say it is not supported (it is not read at all).
export function isBinaryName(name: string): boolean {
  return BINARY_NAME.test(name);
}

// Whether a file name is a gzipped binary trajectory's (not supported).
export function isGzippedBinaryName(name: string): boolean {
  return GZIPPED_BINARY_NAME.test(name);
}
