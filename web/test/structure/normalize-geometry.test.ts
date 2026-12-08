// The normalizer on the geometry fixtures (tests/fixtures/geometry, transition 1c acceptance): every case with a `read`
// section is decoded through the real decoder, normalized with the wasm neighbor source, and compared frame by frame with
// its fractions, image flags and cells, and once with its cell kind, periodic axes and made-up box.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { type Frame } from "@/core/model/frames";
import { createScanner } from "@/read/scan/driver";
import { createDecoder } from "@/read/structure/decode";
import { initStructureReader } from "@/read/structure/fastatoms";
import { neighborSource } from "@/read/structure/neighbors";
import { normalizeBatch, normalizeHead } from "@/read/structure/normalize/normalize";
import { type Batch, type DecodedRun, type NormalizationChoices } from "@/read/structure/read-types";
import { readerFor } from "@/read/structure/readers";
import { scanWhole } from "../support/read";

const GEOMETRY = fileURLToPath(new URL("../../../tests/fixtures/geometry/", import.meta.url));

interface ExpectedCell {
  origin: number[];
  lattice: number[][];
}

interface ExpectedRead {
  fractions: number[][][];
  image_flags: number[][][];
  cells?: ExpectedCell[];
  cell_kind?: string;
  periodic?: boolean[];
  made_up_box?: ExpectedCell;
}

// The fixture configs are written in the phase-4 config shape (cells.periodic, bond rules with min and max), which the
// compile config does not have yet, so the choices are built from the JSON directly.
interface FixtureConfig {
  cells?: { periodic?: boolean[] };
  bonds?: { a: string; b: string; min: number; max: number }[];
}

function choicesOf(config: FixtureConfig): NormalizationChoices {
  const periodic = config.cells?.periodic;
  return {
    periodic: periodic === undefined ? null : [periodic[0], periodic[1], periodic[2]],
    convention: null,
    bondRules: (config.bonds ?? []).map((rule) => ({ a: rule.a, b: rule.b, min: rule.min, max: rule.max })),
  };
}

const cases = readdirSync(GEOMETRY, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .filter((name) => (JSON.parse(readFileSync(`${GEOMETRY}${name}/expected.json`, "utf-8")).read ?? null) !== null);

// The decoded runs of a case's input: a POSCAR whole, anything else as one batch from file offset 0.
async function runsOf(directory: string, fileName: string): Promise<DecodedRun[]> {
  const bytes = new Uint8Array(readFileSync(`${directory}${fileName}`));
  const format = (readerFor(fileName) ?? { name: "extxyz" }).name;
  const coordinates = format === "vasp" ? "direct" : null; // every POSCAR fixture is written in direct coordinates
  const decoder = await createDecoder({ format, name: fileName, typeChoice: null, topology: null, coordinates });
  try {
    if (format === "vasp") return [await decoder.decodeWhole(bytes)];
    const refs = scanWhole(createScanner(fileName), bytes);
    const batch: Batch = {
      first: 0,
      refs,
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

function expectCell(frame: Frame, want: ExpectedCell, where: string) {
  expect(Array.from(frame.cell.origin), `${where} origin`).toEqual(want.origin.map((x) => expect.closeTo(x, 9)));
  expect(Array.from(frame.cell.lattice), `${where} lattice`).toEqual(
    want.lattice.flat().map((x) => expect.closeTo(x, 9)),
  );
}

beforeAll(async () => {
  await initStructureReader();
});

describe("normalizer on the geometry fixtures", () => {
  for (const name of cases) {
    it(name, async () => {
      const directory = `${GEOMETRY}${name}/`;
      const input = readdirSync(directory).find((file) => file.startsWith("input."));
      const want: ExpectedRead = JSON.parse(readFileSync(`${directory}expected.json`, "utf-8")).read;
      const config: FixtureConfig = JSON.parse(readFileSync(`${directory}config.json`, "utf-8"));
      expect(existsSync(`${directory}${input}`)).toBe(true);
      const runs = await runsOf(directory, input as string);
      const choices = choicesOf(config);

      const head = normalizeHead(runs[0], choices, input as string, neighborSource);
      if ("failure" in head) throw new Error(head.failure.text);
      const frames: Frame[] = [head.frame];
      let state = head.state;
      let first = 0;
      for (const run of runs) {
        const batch = normalizeBatch(run, first, head.context, state);
        expect(batch.failure).toBeNull();
        frames.push(...batch.frames);
        state = batch.state;
        first += run.frames.count;
      }

      expect(frames.length).toBe(want.fractions.length);
      frames.forEach((frame, f) => {
        const where = `frame ${f + 1}`;
        expect(Array.from(frame.positions.fractions), `${where} fractions`).toEqual(
          want.fractions[f].flat().map((x) => expect.closeTo(x, 6)),
        );
        expect(Array.from(frame.positions.imageFlags), `${where} image flags`).toEqual(want.image_flags[f].flat());
        if (want.cells !== undefined) expectCell(frame, want.cells[f], where);
      });
      if (want.cell_kind !== undefined) expect(head.context.cellKind).toBe(want.cell_kind);
      if (want.periodic !== undefined) expect(Array.from(head.context.periodic)).toEqual(want.periodic);
      if (want.made_up_box !== undefined)
        expectCell({ cell: head.context.madeUpBox } as Frame, want.made_up_box, "made-up box");
    });
  }
});
