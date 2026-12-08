// Detection fills a config's empty lists, once, as a file opens (build/compiler/entry.ts detectInto); the lists a config has are
// not touched, and the detected rules are ordinary rules (no automatic status). The Python twin of these checks, through the
// config bundle, is tests/detect/test_ts_default_rules.py.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { defaultConfig, detectInto } from "@/build/compiler/entry";
import { loadConfigFile } from "@/build/config/config";
import { initStructureReader } from "@/read/structure/fastatoms";
import { readStructure } from "../support/read";

const ROCKSALT = "../../../tests/fixtures/rocksalt/POSCAR";
const POSCAR = readFileSync(fileURLToPath(new URL(ROCKSALT, import.meta.url)), "utf-8");

beforeAll(async () => {
  await initStructureReader();
});

async function opened(configText: string) {
  const { structure } = await readStructure(POSCAR, { fileName: "POSCAR" });
  const { config, absent } = loadConfigFile("config.json", configText);
  return { absent, config, filled: detectInto(config, structure, absent) };
}

describe("detection at load", () => {
  it("fills every list of a config that leaves them out, with polyhedra that hide what they cover", async () => {
    const { absent, filled } = await opened("{}");
    expect(absent).toEqual(["bonds", "polyhedra", "clusters"]);
    expect(filled.bonds.map((rule) => [rule.a, rule.b])).toEqual([["O", "Mg"]]);
    expect(filled.polyhedra.map((rule) => [rule.center, rule.hide_covered_bonds])).toEqual([["Mg", true]]);
    expect(filled.clusters).toEqual([]);
  });

  it("is the config of a structure opened alone", async () => {
    const { structure } = await readStructure(POSCAR, { fileName: "POSCAR" });
    const alone = defaultConfig("POSCAR", structure, "auto");
    expect(alone.bonds.map((rule) => rule.a)).toEqual(["O"]);
    expect(alone.polyhedra).toHaveLength(1);
  });

  it("does not touch a list the config has, and an empty list is the author's choice", async () => {
    const text = JSON.stringify({ bonds: [{ a: "Mg", b: "O", min: 1, max: 1.1 }], polyhedra: [] });
    const { absent, filled } = await opened(text);
    expect(absent).toEqual(["clusters"]);
    expect(filled.bonds.map((rule) => [rule.min_distance, rule.max_distance])).toEqual([[1, 1.1]]);
    expect(filled.polyhedra).toEqual([]);
  });

  it("fills a list once: a second pass over the filled config finds nothing absent", async () => {
    const { filled } = await opened("{}");
    const { structure } = await readStructure(POSCAR, { fileName: "POSCAR" });
    expect(detectInto(filled, structure, [])).toBe(filled);
  });

  it("reads the detection table of the config for the bonds' tolerance", async () => {
    const plain = (await opened("{}")).filled.bonds[0].max_distance;
    const wide = (await opened(JSON.stringify({ detection: { tolerance: 0.5 } }))).filled.bonds[0].max_distance;
    expect(wide).toBeGreaterThan(plain);
  });
});
