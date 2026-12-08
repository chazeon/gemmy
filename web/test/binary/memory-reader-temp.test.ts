// The chemfiles MemoryReader as the binary reader opens it (web/src/read/binary/chemfiles.ts, memoryReaderOf), in the node build.
// A GRO and an XTC are read from WASM memory and write no file (so do TPR, TRR and DCD). Molden, Amber, TNG, PSF and TRJ
// still go through a private file in a new "chemfiles-" directory under os.tmpdir(); no fixture here is one of them. The
// tests find the files by their content (the bytes they were given), so a temp directory of another test does not count.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { type ChemModule, memoryReaderOf } from "@/read/binary/chemfiles";
import { nodeChemfiles } from "../support/chem-read";

const CHEM_URL = new URL("../../vendor/chemfiles/node/chemfiles.node.mjs", import.meta.url).href;
const FIXTURES = fileURLToPath(new URL("../fixtures/binary/", import.meta.url));
// The library's temp directories: mkdtemp(join(os.tmpdir(), "chemfiles-")).
const TEMP_PREFIX = "chemfiles-";

let chem: ChemModule;

beforeAll(async () => {
  chem = await nodeChemfiles(CHEM_URL);
});

// The files whose content is exactly `bytes`: among the chemfiles entries of os.tmpdir(), each file itself, and each file
// in a chemfiles directory. Other tests and processes share os.tmpdir(), so an entry may vanish while it is looked at.
function tempFilesHolding(bytes: Uint8Array): string[] {
  const found: string[] = [];
  const holds = (path: string): void => {
    try {
      const info = statSync(path);
      if (!info.isFile() || info.size !== bytes.length) return;
      if (Buffer.from(readFileSync(path)).equals(Buffer.from(bytes))) found.push(path);
    } catch {
      // gone since it was listed
    }
  };
  for (const name of readdirSync(tmpdir())) {
    if (!name.startsWith(TEMP_PREFIX)) continue;
    const entry = join(tmpdir(), name);
    let isDirectory = false;
    try {
      isDirectory = statSync(entry).isDirectory();
    } catch {
      continue;
    }
    if (!isDirectory) {
      holds(entry);
      continue;
    }
    let files: string[] = [];
    try {
      files = readdirSync(entry);
    } catch {
      continue;
    }
    for (const file of files) holds(join(entry, file));
  }
  return found;
}

function fixture(name: string): Uint8Array {
  return new Uint8Array(readFileSync(join(FIXTURES, name)));
}

describe("MemoryReader from memoryReaderOf leaves no temp file behind", () => {
  it("reads a GRO from memory: no file is written, and close() is safe to repeat", () => {
    const bytes = fixture("single.gro");
    const trajectory = memoryReaderOf(chem, bytes, "GRO");
    const frame = new chem.Frame();
    trajectory.read(frame);
    expect(frame.size).toBe(4);
    expect(tempFilesHolding(bytes)).toEqual([]);
    trajectory.close();
    trajectory.close();
    expect(tempFilesHolding(bytes)).toEqual([]);
    frame.delete();
  });

  it("reads an XTC from memory: no file is written, and close() is safe to repeat", () => {
    const bytes = fixture("orth.xtc");
    const trajectory = memoryReaderOf(chem, bytes, "XTC");
    const frame = new chem.Frame();
    trajectory.read(frame);
    expect(frame.size).toBeGreaterThan(0);
    expect(tempFilesHolding(bytes)).toEqual([]);
    frame.delete();
    trajectory.close();
    trajectory.close();
    expect(tempFilesHolding(bytes)).toEqual([]);
  });
});
