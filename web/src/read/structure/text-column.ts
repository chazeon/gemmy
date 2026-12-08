// Words read in place: a column of words, one per atom per frame, kept as where each word is in
// UTF-8 bytes instead of as a string per word. A dump's ids are read so from its batch's bytes (the bytes fastatoms reads),
// and a frame's ids are compared with frame 1's byte for byte; a string is made only for a word that is looked up or kept.
// Plain data, so it crosses the parse worker's boundary by structured clone.

export interface TextColumn {
  readonly bytes: Uint8Array; // UTF-8; word k is bytes[start[k], end[k])
  readonly start: Uint32Array;
  readonly end: Uint32Array;
}

const ENCODER = new TextEncoder();
const DECODER = new TextDecoder("utf-8", { ignoreBOM: true }); // a word's leading U+FEFF is its text, not a byte order mark

// A column of words a decoder has as strings (a PDB's serials, an extended XYZ's id column, frame 1's ids): the words
// encoded one after another into one buffer.
export function columnOfWords(words: readonly string[]): TextColumn {
  const encoded = words.map((word) => ENCODER.encode(word));
  const bytes = new Uint8Array(encoded.reduce((total, word) => total + word.length, 0));
  const start = new Uint32Array(words.length);
  const end = new Uint32Array(words.length);
  let at = 0;
  encoded.forEach((word, k) => {
    bytes.set(word, at);
    start[k] = at;
    at += word.length;
    end[k] = at;
  });
  return { bytes, start, end };
}

export function wordCount(column: TextColumn): number {
  return column.start.length;
}

// A decoded column may outlive the input buffer. Keep only the words, with offsets into their own bytes.
export function ownColumn({ bytes, start, end }: TextColumn): TextColumn {
  let size = 0;
  for (let k = 0; k < start.length; k++) size += end[k] - start[k];
  const compact = new Uint8Array(size);
  let at = 0;
  for (let k = 0; k < start.length; k++) {
    const first = start[k];
    const last = end[k];
    start[k] = at;
    for (let i = first; i < last; i++) compact[at++] = bytes[i];
    end[k] = at;
  }
  return { bytes: compact, start, end };
}

// Word k, as a string.
export function wordAt(column: TextColumn, k: number): string {
  return DECODER.decode(column.bytes.subarray(column.start[k], column.end[k]));
}

// Whether word j of `a` and word k of `b` are the same word, compared byte for byte (no string is made).
export function sameWord(a: TextColumn, j: number, b: TextColumn, k: number): boolean {
  const length = a.end[j] - a.start[j];
  if (length !== b.end[k] - b.start[k]) return false;
  const from = a.start[j];
  const to = b.start[k];
  for (let at = 0; at < length; at++) if (a.bytes[from + at] !== b.bytes[to + at]) return false;
  return true;
}

// Words [from, from + count), as strings.
export function wordsOf(column: TextColumn, from: number, count: number): string[] {
  return Array.from({ length: count }, (_, k) => wordAt(column, from + k));
}
