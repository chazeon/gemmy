// The format a dropped file's head points to, for the format card (app/tab/structure-load.ts): the chemfiles rows by their text,
// the scanner's sniff of the first lines, and the TPR magic of a binary file. The card preselects the guess; the read itself
// (head.ts) picks the reader. A head is read as far as the page needs it, and a short one is decided at its end.
import { concat } from "@/core/bytes/concat";
import { decodeText } from "@/core/bytes/source";
import { openSource } from "@/read/gzip/source";
import { isBlank } from "@/read/scan/classify";
import { createScanner } from "@/read/scan/driver";
import { splitLines } from "@/read/scan/lines";
import { sniffRow } from "@/read/scan/sniff";
import { chemfilesRowOf, isTpr, TPR_HEAD_BYTES } from "./chem-sniff";
import { HEAD_BYTES } from "./head";

// The text of a file's first `budget` decoded bytes (all of them when it is shorter): the head the card guesses from.
export async function headText(file: Blob, budget: number): Promise<string> {
  const source = await openSource(file);
  if (source.seekable) return decodeText(await source.slice(0, budget));
  const parts: Uint8Array[] = [];
  let read = 0;
  for await (const chunk of source.stream()) {
    parts.push(chunk);
    read += chunk.byteLength;
    if (read >= budget) break;
  }
  return decodeText(concat(parts));
}

// The row a text's first lines say it is, from the scanner's sniff (null while the lines do not decide it, or when no row
// holds): the format card preselects it for a file no name rule takes.
function formatGuessOf(head: string): string | null {
  const chemical = chemfilesRowOf(head);
  if (chemical !== null) return chemical;
  const bytes = new TextEncoder().encode(head);
  const scanner = createScanner("head");
  scanner.push(bytes);
  return scanner.cursor.row ?? sniffHeadRow(bytes);
}

// The lines sniffing reads: the first and 8 after it.
const SNIFF_WINDOW = 9;

// The sniff's answer when the scanner has not decided (a head shorter than its lookahead): the head taken as the whole
// file, its blank lines skipped, and the lines sniffing reads (the first and up to 8 after it).
function sniffHeadRow(bytes: Uint8Array): string | null {
  const lines = splitLines(bytes, 0, true)
    .filter((line) => !isBlank(line))
    .slice(0, SNIFF_WINDOW);
  return lines.length === 0 ? null : sniffRow(lines, true);
}

// The format guess of a dropped file, from its head (formatGuessOf), or from its first bytes when it is a binary format's.
export async function rowGuess(file: Blob): Promise<string | null> {
  if (isTpr(new Uint8Array(await file.slice(0, TPR_HEAD_BYTES).arrayBuffer()))) return "tpr";
  return formatGuessOf(await headText(file, HEAD_BYTES));
}
