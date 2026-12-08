// A structure too dense to search (neighbors.ts refuses a search of more than MAX_NEIGHBOR_PAIRS before it allocates).
// Moved from tests/test_ts_binary.py. The GRO is read through the page's chemfiles read, then opened with the defaults as
// the page opens it when no config is dropped (app/tab/structure-load.ts): the default config derives the bonds, then the scene
// is compiled.
import { beforeAll, describe, expect, it } from "vitest";
import { defaultConfig } from "@/build/compiler/entry";
import { resolvedPeriodic } from "@/build/config/config";
import { MapFileSource } from "@/build/config/files";
import { initStructureReader } from "@/read/structure/fastatoms";
import { neighborSource } from "@/read/structure/neighbors";
import { nodeChemfiles, readChemFromBase64 } from "../support/chem-read";
import { compileOneFrame } from "../support/compile-fixture";

const CHEM_URL = new URL("../../vendor/chemfiles/node/chemfiles.node.mjs", import.meta.url).href;

beforeAll(async () => {
  await initStructureReader();
  await nodeChemfiles(CHEM_URL);
});

const b64 = (text: string): string => Buffer.from(text, "utf8").toString("base64");

// A GRO of `atoms` carbons on a cubic grid of `side` cells, spaced `spacingNm` apart (0.01 nm is 0.1 A).
function gridGro(spacingNm: number, atoms = 50_000, side = 37): string {
  const rows = ["synthetic grid", String(atoms)];
  let k = 0;
  for (let i = 0; i < side && k < atoms; i++) {
    for (let j = 0; j < side && k < atoms; j++) {
      for (let m = 0; m < side && k < atoms; m++) {
        k += 1;
        const x = i * spacingNm;
        const y = j * spacingNm;
        const z = m * spacingNm;
        rows.push(
          `${"1".padStart(5)}${"MOL".padEnd(5)}${"C".padStart(5)}${String(k).padStart(5)}` +
            `${x.toFixed(3).padStart(8)}${y.toFixed(3).padStart(8)}${z.toFixed(3).padStart(8)}`,
        );
      }
    }
  }
  const box = (side * spacingNm).toFixed(5).padStart(10);
  rows.push(`${box}${box}${box}`);
  return `${rows.join("\n")}\n`;
}

// A PDB or GRO opened alone with the defaults: the file's atoms, the atoms the scene draws (periodic images included) and
// the bonds the defaults found.
async function openDefaults(text: string, fileName: string) {
  const { structure } = await readChemFromBase64(CHEM_URL, b64(text), { fileName });
  const config = defaultConfig(fileName, structure, "auto");
  const source = neighborSource(structure, resolvedPeriodic(config.cell, structure.pbc));
  const scene = compileOneFrame(structure, source, config, new MapFileSource({}));
  return { atoms: structure.atoms.length, drawn: scene.atoms.length, bonds: config.bonds.length };
}

describe("a structure too dense to search", () => {
  it("is refused with what to check, not an allocation failure", async () => {
    // Atoms on a 0.1 A grid (50,000 in a 3.7 A cell): the bond search would need about 1e9 pairs.
    const started = performance.now();
    const failure = await openDefaults(gridGro(0.01), "dense.gro").then(
      () => null,
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    );
    const elapsed = performance.now() - started;
    expect(failure).not.toBeNull();
    expect(failure).toContain("too dense to find its neighbors");
    expect(failure).toContain("about 0.1 Å apart on average");
    expect(failure).toContain("Check the file's units");
    expect(failure).not.toContain("bad_alloc");
    expect(elapsed).toBeLessThan(30_000);
  }, 60_000);

  it("still opens at 3.1 A spacing with the defaults, which find no bonds", async () => {
    // A 13 x 13 x 13 grid (2,197 atoms) at 3.1 A: its neighbor pairs are far under the budget, so the search
    // runs and finds nothing within the defaults' bond cutoff. Only the file's count and the bonds are exact: the scene
    // also draws periodic images.
    const result = await openDefaults(gridGro(0.31, 2_197, 13), "sparse.gro");
    expect(result.atoms).toBe(2_197);
    expect(result.drawn).toBeGreaterThanOrEqual(2_197);
    expect(result.bonds).toBe(0);
  }, 60_000);
});
