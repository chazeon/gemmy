// The head (phase-1 contract §8, §8.1): readHead on every structure fixture, in its LF, CRLF and CR variants, with and without
// a LAMMPS type map. Each read is held to test/fixtures/head-snapshot.json: a digest of the head's Structure, ids, unresolved
// types and census (sha256 of their JSON, first 16 hex digits), "format" for a format prompt, or "threw" with the error. The
// snapshot was generated from readHead's own output when readStructure was deleted (the old reader's comparison, after the
// compile's fold, agreed with it on every read except the two named behavior changes, phase-1 contract §8.1). A change to the
// head's output fails here: regenerate the snapshot only with a commit that says why.
//
// Also here: the types prompt resumes with its map without reading the file again (a counting source), the cap rule (a first
// frame past the cap is read as one structure, its last frame, with a note), and a config's strict map refusals.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { type ByteSource } from "@/core/bytes/source";
import { type TypeMap } from "@/core/model/trajectory";
import { openSource } from "@/read/gzip/source";
import { initStructureReader } from "@/read/structure/fastatoms";
import { fastatomsReaders } from "@/read/structure/fastatoms-readers";
import { type HeadReaders, type HeadResult, type PausedRead, readHead } from "@/read/structure/head";

const FIXTURES = fileURLToPath(new URL("../../../tests/fixtures/", import.meta.url));
const SNAPSHOT: Record<string, string> = JSON.parse(
  readFileSync(fileURLToPath(new URL("../fixtures/head-snapshot.json", import.meta.url)), "utf-8"),
);

// Files the head is not asked about: the config and tooling files of the fixtures, and the chemfiles formats (PDB, GRO), which
// the worker reads (the head reads fastatoms' formats).
const NOT_STRUCTURES = [".json", ".toml", ".md", ".py", ".sh", ".png", ".ts", ".pdb", ".gro"];

// A map that names the types of the small LAMMPS fixtures (the element each type stands for is arbitrary but valid).
const PAGE_MAP: TypeMap = { 1: "Fe", 2: "O", 3: "Mg", 4: "Si", 5: "Al", 6: "Na", 7: "Cl", 8: "C" };

// The line endings a variant gives every line end (null: the file as it is).
const LINE_ENDINGS: readonly { label: string; to: string | null }[] = [
  { label: "LF", to: null },
  { label: "CRLF", to: "\r\n" },
  { label: "CR", to: "\r" },
];

// Every structure fixture: a file under tests/fixtures, not a config or tooling file.
function fixtureFiles(): string[] {
  const paths = readdirSync(FIXTURES, { recursive: true }) as string[];
  return paths
    .filter((path) => statSync(join(FIXTURES, path)).isFile())
    .filter((path) => !NOT_STRUCTURES.some((suffix) => path.endsWith(suffix)))
    .sort();
}

// The file's bytes in each line ending, or the bytes alone when the file is not text (a gzip file).
function variantsOf(bytes: Uint8Array): { label: string; bytes: Uint8Array }[] {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return [{ label: "LF", bytes }];
  }
  return LINE_ENDINGS.map(({ label, to }) => ({
    label,
    bytes: to === null ? bytes : new TextEncoder().encode(text.split(/\r\n|\r|\n/).join(to)),
  }));
}

// A source over the bytes, delivered in chunks of `size` bytes (a stream of many chunks, as a large file gives).
function chunkedSource(bytes: Uint8Array, size: number): ByteSource {
  return {
    seekable: false,
    size: bytes.length,
    slice: async (from: number, to: number) => bytes.slice(from, to),
    stream: async function* () {
      for (let at = 0; at < bytes.length; at += size) yield bytes.slice(at, at + size);
    },
  } as unknown as ByteSource;
}

// The decompressed bytes of a source, delivered in chunks of `size` bytes (a gzip file is gunzipped first, as a page reads it).
function rechunked(source: ByteSource, size: number): ByteSource {
  return {
    seekable: false,
    size: source.size,
    consumed: 0,
    stream: async function* () {
      for await (const chunk of source.stream()) {
        for (let at = 0; at < chunk.length; at += size) yield chunk.slice(at, at + size);
      }
    },
  } as unknown as ByteSource;
}

// The fastatoms readers, with a counting decoder: every decode and decodeWhole is counted.
function countingReaders(counts: { decode: number; whole: number }): HeadReaders {
  return {
    ...fastatomsReaders,
    makeDecoder: async (setup) => {
      const decoder = await fastatomsReaders.makeDecoder(setup);
      return {
        backend: decoder.backend,
        // A decode counts when it gives a frame with no failure: the fallback over the readers counts the attempts that succeed only.
        decode: async (batch, lean) => {
          const result = await decoder.decode(batch, lean);
          if (result.runs.length > 0 && result.failure === null) counts.decode += 1;
          return result;
        },
        decodeWhole: async (bytes) => {
          const run = await decoder.decodeWhole(bytes);
          if (run.frames.failure === null) counts.whole += 1;
          return run;
        },
        close: () => decoder.close(),
      };
    },
  };
}

// The digest of a head: its Structure, ids, unresolved types and census, and the kind and note of the read.
function digestOf(head: HeadResult): string {
  const s = head.structure;
  const summary = {
    kind: head.kind,
    note: head.note,
    comment: s.comment,
    pbc: s.pbc,
    lattice: s.lattice,
    madeUpCorner: s.madeUpCorner,
    atoms: s.atoms.map((a) => [a.element, a.styleKey, a.fractional]),
    partial: s.partial,
    ids: head.ids,
    unresolved: head.unresolvedTypes,
    census: head.typeCensus,
  };
  return createHash("sha256").update(JSON.stringify(summary)).digest("hex").slice(0, 16);
}

// What a read gives, as the snapshot names it: a digest, "format", or "threw" with the error.
async function outcomeOf(
  source: () => Promise<ByteSource>,
  name: string,
  answers: { format: null; pageTypes?: TypeMap; configTypes?: TypeMap },
  readers: HeadReaders,
): Promise<string> {
  let read: HeadResult | PausedRead;
  try {
    read = await readHead(await source(), name, answers, readers);
  } catch (error) {
    return `threw ${String(error)}`;
  }
  if (read.kind === "format") return "format";
  return digestOf(read.kind === "types" ? read.head : read);
}

beforeAll(async () => {
  await initStructureReader();
});

describe("readHead: every structure fixture's head matches the snapshot", () => {
  it("matches the snapshot, and decodes frame 1 once", { timeout: 900_000 }, async () => {
    const mismatches: string[] = [];
    const seen = new Set<string>();
    let decodesOff = 0;
    for (const path of fixtureFiles()) {
      const name = basename(path);
      for (const variant of variantsOf(new Uint8Array(readFileSync(join(FIXTURES, path))))) {
        for (const map of [undefined, PAGE_MAP] as const) {
          const tag = `${path} [${variant.label}${map === undefined ? "" : ", map"}]`;
          // The read as one block, and as a stream of 1 KB chunks (a streamed file): the same snapshot holds for both.
          for (const chunk of [undefined, 1024] as const) {
            const counts = { decode: 0, whole: 0 };
            const source = async () =>
              chunk === undefined
                ? openSource(new Blob([variant.bytes]))
                : rechunked(await openSource(new Blob([variant.bytes])), chunk);
            const outcome = await outcomeOf(source, name, { format: null, pageTypes: map }, countingReaders(counts));
            const label = chunk === undefined ? tag : `${tag} [${chunk}-byte chunks]`;
            seen.add(tag);
            if (!(tag in SNAPSHOT)) mismatches.push(`${label}: not in the snapshot`);
            else if (SNAPSHOT[tag] !== outcome) mismatches.push(`${label}: ${outcome} is not ${SNAPSHOT[tag]}`);
            // A read that gives a head decodes frame 1 once (a types prompt decodes it once too, and its resume once more).
            if (outcome.length === 16 && counts.decode + counts.whole !== 1) decodesOff += 1;
          }
        }
      }
    }
    expect(mismatches).toEqual([]);
    expect(decodesOff).toBe(0);
    expect(seen.size).toBe(Object.keys(SNAPSHOT).filter((key) => !key.startsWith("cap ")).length);
  });

  it("a first frame past the cap is read as one structure, its last frame, with a note", {
    timeout: 300_000,
  }, async () => {
    const mismatches: string[] = [];
    let capped = 0;
    for (const path of fixtureFiles()) {
      const name = basename(path);
      const bytes = new Uint8Array(readFileSync(join(FIXTURES, path)));
      // A head and a cap of 8 and 16 bytes: any file of two frames is past the cap.
      let read: HeadResult | PausedRead;
      try {
        read = await readHead(chunkedSource(bytes, 4), name, { format: null }, fastatomsReaders, { head: 8, cap: 16 });
      } catch {
        continue;
      }
      if (read.kind === "format" || read.kind === "types") continue;
      if (read.note === null) continue;
      capped += 1;
      if (read.kind !== "structure") mismatches.push(`${path}: a capped read is not a structure`);
      const expected = SNAPSHOT[`cap ${path}`];
      if (expected !== digestOf(read)) mismatches.push(`${path}: capped head ${digestOf(read)} is not ${expected}`);
    }
    expect(capped).toBeGreaterThan(0);
    expect(mismatches).toEqual([]);
  });
});

describe("readHead: the types prompt and the cap", () => {
  it("a types prompt resumes with its map without reading the file again", { timeout: 60_000 }, async () => {
    const path = join(FIXTURES, "reader-contract/R13-nomap-unnamed-types/unnamed.data");
    const bytes = new Uint8Array(readFileSync(path));
    const base = await openSource(new Blob([bytes]));
    let streamed = 0;
    const source = Object.assign(Object.create(base) as object, {
      stream: async function* () {
        for await (const chunk of base.stream()) {
          streamed += chunk.byteLength;
          yield chunk;
        }
      },
    }) as ByteSource;
    const counts = { decode: 0, whole: 0 };
    const readers = countingReaders(counts);
    const prompt = await readHead(source, "unnamed.data", { format: null }, readers);
    expect(prompt.kind).toBe("types");
    if (prompt.kind !== "types") throw new Error("expected a types prompt");
    expect(prompt.unresolvedTypes.length).toBeGreaterThan(0);
    expect(prompt.census.counts).toBeDefined();
    expect(streamed).toBe(bytes.length);
    expect(counts.decode + counts.whole).toBe(1);

    const answered = await prompt.resume({ format: null, pageTypes: PAGE_MAP });
    expect(answered.kind).not.toBe("types");
    if (answered.kind === "types" || answered.kind === "format") throw new Error("expected the head");
    expect(answered.unresolvedTypes).toEqual([]);
    expect(streamed).toBe(bytes.length);
    expect(counts.decode + counts.whole).toBe(2);
    expect(answered.structure.atoms.length).toBeGreaterThan(0);
  });
});

describe("readHead: a gzipped types prompt", () => {
  it("resumes with its map from the one decompression of the first read (the file is not opened again)", {
    timeout: 60_000,
  }, async () => {
    const path = join(FIXTURES, "reader-contract/R13-nomap-unnamed-types/unnamed.data");
    const gzipped = new Blob([new Uint8Array(readFileSync(path))]).stream().pipeThrough(new CompressionStream("gzip"));
    const bytes = new Uint8Array(await new Response(gzipped).arrayBuffer());
    const base = await openSource(new Blob([bytes]));
    let opened = 0;
    const source = Object.assign(Object.create(base) as object, {
      stream: (...args: unknown[]) => {
        opened += 1;
        return (base.stream as (...rest: unknown[]) => AsyncGenerator<Uint8Array>)(...args);
      },
    }) as ByteSource;
    const counts = { decode: 0, whole: 0 };
    const prompt = await readHead(source, "unnamed.data", { format: null }, countingReaders(counts));
    expect(prompt.kind).toBe("types");
    if (prompt.kind !== "types") throw new Error("expected a types prompt");
    expect(opened).toBe(1);

    const answered = await prompt.resume({ format: null, pageTypes: PAGE_MAP });
    if (answered.kind === "types" || answered.kind === "format") throw new Error("expected the head");
    expect(answered.unresolvedTypes).toEqual([]);
    expect(opened).toBe(1);
    expect(answered.structure.atoms.length).toBeGreaterThan(0);
  });
});

describe("readHead: a config's strict type map", () => {
  it("refuses a file the map does not suit with the reader's message (the messages the single read gave)", {
    timeout: 60_000,
  }, async () => {
    // A LAMMPS dump whose types the map leaves out, a data file (no unmapped types with a full map), a POSCAR (no LAMMPS types).
    const cases: { path: string; map: TypeMap }[] = [
      { path: "lammps-types/types.dump", map: { 1: "Fe" } },
      { path: "reader-contract/R7-type-labels-full/full.data", map: { 1: "Fe" } },
      { path: "rocksalt/POSCAR", map: { 1: "Na" } },
    ];
    const outcomes: string[] = [];
    for (const { path, map } of cases) {
      const name = basename(path);
      const bytes = new Uint8Array(readFileSync(join(FIXTURES, path)));
      const outcome = await outcomeOf(
        () => openSource(new Blob([bytes])),
        name,
        { format: null, configTypes: map },
        fastatomsReaders,
      );
      outcomes.push(`${path}: ${outcome}`);
    }
    expect(outcomes).toEqual([
      'lammps-types/types.dump: threw Error: types.dump: LAMMPS types [2, 3] have no label. Name each in the config\'s `types` key, e.g. `2 = "Fe1"`.',
      'reader-contract/R7-type-labels-full/full.data: threw Error: full.data: LAMMPS types [2] have no label. Name each in the config\'s `types` key, e.g. `2 = "Fe1"`.',
      "rocksalt/POSCAR: threw Error: POSCAR: `types` names LAMMPS types, but POSCAR is not a LAMMPS data or dump file. Its name needs a data or dump part, such as mgo.data, dump.step or a .lammpstrj suffix.",
    ]);
  });
});
