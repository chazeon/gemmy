import { type ChemModule, readChemFile } from "@/read/binary/chemfiles";
import { chemFileStructure } from "@/read/binary/first";
import { chemfilesReaderFor, chemfilesReaderNamed } from "@/read/structure/readers";
import { blobText } from "@/view/scene/read";

// The chemfiles node build, loaded from its file URL and made ready (the tests load it in-process, as the entry does).
export async function nodeChemfiles(url: string): Promise<ChemModule> {
  const chem: ChemModule = await import(/* @vite-ignore */ url);
  await chem.ready();
  return chem;
}

// The bytes of a base64 fixture.
function bytesOf(base64: string): Uint8Array {
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
}

// Test-only: a PDB or GRO opened on its own, as the page opens it (app/tab/structure-load.ts loadChemfiles): the row is the
// chosen format's or the file name's. The result has the shape of the reader contract's page read (`structure`). Also
// called by tests/readers/test_reader_contract.py through tests/entries/binary.ts.
export async function readChemFromBase64(
  chemfilesUrl: string,
  base64: string,
  options: { fileName: string; format?: string },
) {
  const row =
    options.format === undefined ? chemfilesReaderFor(options.fileName) : chemfilesReaderNamed(options.format);
  if (row === undefined) throw new Error(`${options.fileName} is not a chemfiles format`);
  const text = await blobText(new Blob([bytesOf(base64) as BlobPart]), "The decompressed file");
  const file = await readChemFile(
    await nodeChemfiles(chemfilesUrl),
    new TextEncoder().encode(text),
    row.chemfilesFormat,
  );
  const structure = chemFileStructure(options.fileName, file);
  return { structure };
}
