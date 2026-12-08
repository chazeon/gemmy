// The normalizer on the reader-contract cases that carry a `read` section (R2, R3, R16, R27, R29, R30; phase-1 contract
// §2): every frame's exact fractions, image flags, cells, and the atom table's ids, then the notes and the failure the read
// ends in. Each case is decoded through the real decoder and normalized with the wasm neighbor source.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { type Frame } from "@/core/model/frames";
import { type ReadNote } from "@/core/model/trajectory";
import { createScanner } from "@/read/scan/driver";
import { createDecoder } from "@/read/structure/decode";
import { initStructureReader } from "@/read/structure/fastatoms";
import { neighborSource } from "@/read/structure/neighbors";
import { normalizeBatch, normalizeHead } from "@/read/structure/normalize/normalize";
import { type Batch, type DecodedRun, type NormalizationChoices } from "@/read/structure/read-types";
import { readerFor } from "@/read/structure/readers";
import { scanWhole } from "../support/read";

const CASES = fileURLToPath(new URL("../../../tests/fixtures/reader-contract/", import.meta.url));

interface Expected {
  types?: Record<string, string>;
  read?: {
    ids: string[] | null;
    elements: string[];
    fractions: number[][][];
    image_flags: number[][][];
    cells?: { origin: number[]; lattice: number[][] }[];
    cell_kind?: string;
    periodic?: boolean[];
    convention?: "wrapped" | "unwrapped";
    notes?: { kind: string; frame: number }[];
    failure?: { frame: number; text: string };
  };
}

const names = readdirSync(CASES, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .filter((name) => {
    const expected: Expected = JSON.parse(readFileSync(`${CASES}${name}/expected.json`, "utf-8"));
    return expected.read !== undefined;
  });

async function runsOf(
  directory: string,
  file: string,
  types: Record<string, string> | undefined,
): Promise<DecodedRun[]> {
  const bytes = new Uint8Array(readFileSync(`${directory}${file}`));
  const format = (readerFor(file) ?? { name: "extxyz" }).name;
  const map = types === undefined ? null : Object.fromEntries(Object.entries(types).map(([k, v]) => [Number(k), v]));
  const decoder = await createDecoder({
    format,
    name: file,
    typeChoice: map === null ? null : { map, strict: true },
    topology: null,
    coordinates: null,
  });
  try {
    if (format === "lammps-data") return [await decoder.decodeWhole(bytes)];
    const batch: Batch = {
      first: 0,
      refs: scanWhole(createScanner(file), bytes),
      steps: null,
      payload: { bytes, from: 0 },
      governingHeader: null,
      bytes: bytes.length,
    };
    const result = await decoder.decode(batch);
    expect(result.failure).toBeNull();
    return [...result.runs];
  } finally {
    decoder.close();
  }
}

beforeAll(async () => {
  await initStructureReader();
});

describe("normalizer on the reader-contract read sections", () => {
  for (const name of names) {
    it(name, async () => {
      const directory = `${CASES}${name}/`;
      const expected: Expected = JSON.parse(readFileSync(`${directory}expected.json`, "utf-8"));
      const want = expected.read as NonNullable<Expected["read"]>;
      const file = readdirSync(directory).find((f) => !/^(expected|scan\.expect)\.json$|^README/.test(f)) as string;
      const runs = await runsOf(directory, file, expected.types);
      const choices: NormalizationChoices = {
        periodic: want.periodic === undefined ? null : [want.periodic[0], want.periodic[1], want.periodic[2]],
        convention: want.convention ?? null,
        bondRules: [],
      };

      const head = normalizeHead(runs[0], choices, file, neighborSource);
      if ("failure" in head) throw new Error(head.failure.text);
      const frames: Frame[] = [head.frame];
      const notes: ReadNote[] = [];
      let failure: { frame: number; text: string } | null = null;
      let state = head.state;
      let first = 0;
      for (const run of runs) {
        const batch = normalizeBatch(run, first, head.context, state);
        frames.push(...batch.frames);
        notes.push(...batch.notes);
        state = batch.state;
        first += run.frames.count;
        if (batch.failure !== null) {
          failure = batch.failure;
          break;
        }
      }

      expect(head.context.atoms.sourceId === null ? null : Array.from(head.context.atoms.sourceId)).toEqual(want.ids);
      expect(Array.from(head.context.atoms.element)).toEqual(want.elements);
      expect(frames.length).toBe(want.fractions.length);
      frames.forEach((frame, f) => {
        expect(Array.from(frame.positions.fractions), `frame ${f + 1} fractions`).toEqual(
          want.fractions[f].flat().map((x) => expect.closeTo(x, 6)),
        );
        expect(Array.from(frame.positions.imageFlags), `frame ${f + 1} image flags`).toEqual(
          want.image_flags[f].flat(),
        );
        const cell = want.cells?.[f];
        if (cell !== undefined) {
          expect(Array.from(frame.cell.origin)).toEqual(cell.origin.map((x) => expect.closeTo(x, 9)));
          expect(Array.from(frame.cell.lattice)).toEqual(cell.lattice.flat().map((x) => expect.closeTo(x, 9)));
        }
      });
      if (want.cell_kind !== undefined) expect(head.context.cellKind).toBe(want.cell_kind);
      if (want.periodic !== undefined) expect(Array.from(head.context.periodic)).toEqual(want.periodic);
      expect(notes.map((note) => ({ kind: note.kind, frame: "frame" in note ? note.frame + 1 : 0 }))).toEqual(
        want.notes ?? [],
      );
      if (want.failure === undefined) expect(failure).toBeNull();
      else {
        expect(failure?.frame, "failing frame (1-based)").toBe(want.failure.frame - 1);
        expect(failure?.text).toContain(want.failure.text);
      }
    });
  }
});
