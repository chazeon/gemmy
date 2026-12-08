// Byte matchers for the scanner. Every decision reads a line's bytes in place, data[from, to). Spaces and tabs are the
// only separators (S5: \v, \f and Unicode spaces are not), and the number forms are the S3 grammar, byte by byte.

const SPACE = 32;
const TAB = 9;
const PLUS = 43;
const MINUS = 45;
const DOT = 46;
const ZERO = 48;
const NINE = 57;
const TEN = BigInt(10);

/** Whether a byte is a field separator: a space or a tab. */
export function isSeparator(byte: number): boolean {
  return byte === SPACE || byte === TAB;
}

/** The first byte at or after `at` that is not a separator, or `to` when there is none. */
export function skipSeparators(data: Uint8Array, at: number, to: number): number {
  let p = at;
  while (p < to && isSeparator(data[p])) p++;
  return p;
}

/** The end of data[from, to) without its trailing separators (not before `from`). */
export function trimEnd(data: Uint8Array, from: number, to: number): number {
  let end = to;
  while (end > from && isSeparator(data[end - 1])) end--;
  return end;
}

/** The end of the field that starts at `from`: the first separator at or after it, or `to`. */
export function fieldEnd(data: Uint8Array, from: number, to: number): number {
  let p = from;
  while (p < to && !isSeparator(data[p])) p++;
  return p;
}

/** The number of fields in data[from, to): the runs of bytes that are not separators. */
export function countFields(data: Uint8Array, from: number, to: number): number {
  let count = 0;
  let p = skipSeparators(data, from, to);
  while (p < to) {
    count++;
    p = skipSeparators(data, fieldEnd(data, p, to), to);
  }
  return count;
}

function isDigit(byte: number): boolean {
  return byte >= ZERO && byte <= NINE;
}

/** Whether data[from, to) is one or more digits and nothing else (S3: an integer). */
export function isInteger(data: Uint8Array, from: number, to: number): boolean {
  if (from >= to) return false;
  for (let p = from; p < to; p++) if (!isDigit(data[p])) return false;
  return true;
}

/** The value of data[from, to), which is an integer (isInteger). Exact as Number() gives the same digits: a count is
 *  summed in BigInt, so a long one is rounded once, not at each digit. */
export function integerValue(data: Uint8Array, from: number, to: number): number {
  let value = BigInt(0);
  for (let p = from; p < to; p++) value = value * TEN + BigInt(data[p] - ZERO);
  return Number(value);
}

function isExponentLetter(byte: number): boolean {
  return byte === 101 || byte === 69 || byte === 100 || byte === 68; // e E d D
}

function isSign(byte: number): boolean {
  return byte === PLUS || byte === MINUS;
}

// S3's real: [+-]?([0-9]+(\.[0-9]*)?|\.[0-9]+)([eEdD][+-]?[0-9]+)?. As a prefix (T1), the text may stop anywhere in the
// grammar: a sign alone, a lone dot and an empty text are prefixes, and an exponent needs a mantissa with a digit.
function scanReal(data: Uint8Array, from: number, to: number, prefix: boolean): boolean {
  let p = from;
  if (p < to && isSign(data[p])) p++;
  let digits = 0;
  while (p < to && isDigit(data[p])) {
    p++;
    digits++;
  }
  let fraction = 0;
  if (p < to && data[p] === DOT) {
    p++;
    while (p < to && isDigit(data[p])) {
      p++;
      fraction++;
    }
  }
  if (digits === 0 && fraction === 0) return prefix && p === to;
  if (p === to) return true;
  if (!isExponentLetter(data[p])) return false;
  p++;
  if (p < to && isSign(data[p])) p++;
  let exponent = 0;
  while (p < to && isDigit(data[p])) {
    p++;
    exponent++;
  }
  return p === to && (prefix || exponent > 0);
}

/** Whether data[from, to) is a real (S3). */
export function isReal(data: Uint8Array, from: number, to: number): boolean {
  return scanReal(data, from, to, false);
}

/** Whether data[from, to) is the start of a real (T1): the text a clipped line can hold. */
export function isRealPrefix(data: Uint8Array, from: number, to: number): boolean {
  return scanReal(data, from, to, true);
}

/** Whether data[at, at + word.length) spells the ASCII `word`, all of it before `to`. */
export function wordAt(data: Uint8Array, at: number, to: number, word: string): boolean {
  if (at + word.length > to) return false;
  for (let k = 0; k < word.length; k++) if (data[at + k] !== word.charCodeAt(k)) return false;
  return true;
}

/** Whether data[from, to) is the ASCII `word` exactly. */
export function wordIs(data: Uint8Array, from: number, to: number, word: string): boolean {
  return to - from === word.length && wordAt(data, from, to, word);
}

/** Whether data[from, to) is the start of the ASCII `word`: at most its length, and the bytes match its beginning. */
export function isWordPrefix(data: Uint8Array, from: number, to: number, word: string): boolean {
  if (to - from > word.length) return false;
  for (let p = from; p < to; p++) if (data[p] !== word.charCodeAt(p - from)) return false;
  return true;
}

/** Whether a byte is a UTF-8 continuation byte (10xxxxxx). */
export function isContinuation(byte: number): boolean {
  return (byte & 0xc0) === 0x80;
}
