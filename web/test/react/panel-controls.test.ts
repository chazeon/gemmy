// The style panel's controls as data, checked without the page (the browser suite's panel.spec.ts asserted these through the
// dock): a color's text when its row takes alpha, a typed hex, the reset dot's rule, and the config export of edited values
// (src/build/compile/config-export.ts, the same text the Export config items save).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { fromHex, toHex } from "@/app/react/style-panel/color-hex";
import { isChangedFromDefault, type PaneNode } from "@/app/react/style-panel/pane-model";
import { parseSceneConfig } from "@/build/config/config";
import { configToJson, configToToml } from "@/build/config/config-export";

const ROCKSALT = fileURLToPath(new URL("../../../tests/fixtures/rocksalt/config.json", import.meta.url));
const OPAQUE_GREEN = { r: 0, g: 1, b: 0, a: 1 };

describe("a color's text in the panel", () => {
  it("is eight digits while the row takes alpha, the solid green", () => {
    expect(toHex(OPAQUE_GREEN, true)).toBe("#00ff00ff");
  });

  it("takes a typed six-digit hex as the color, keeping the alpha of the color it replaces", () => {
    const typed = fromHex("#0000ff", OPAQUE_GREEN);
    expect(typed).toEqual({ r: 0, g: 0, b: 1, a: 1 });
    expect(toHex(typed ?? OPAQUE_GREEN, true)).toBe("#0000ffff");
  });

  it("refuses text that is not a hex color", () => {
    expect(fromHex("red", OPAQUE_GREEN)).toBeNull();
  });
});

describe("the reset dot's rule (pane-model.ts isChangedFromDefault)", () => {
  // The radius of the stishovite O: the edit to 0.9 is off its default, and a value at the default shows no dot.
  const radius = (value: number, fallback: number): PaneNode =>
    ({ kind: "number", label: "Radius", value, default: fallback, step: 0.01 }) as PaneNode;

  it("shows the dot while the value is off its default", () => {
    expect(isChangedFromDefault(radius(0.9, 0.42) as Parameters<typeof isChangedFromDefault>[0])).toBe(true);
  });

  it("shows no dot at the default", () => {
    expect(isChangedFromDefault(radius(0.42, 0.42) as Parameters<typeof isChangedFromDefault>[0])).toBe(false);
  });
});

describe("the config export of edited values", () => {
  // The rocksalt config with the edits the browser test made through the panel: the polyhedron's green, the bond's max 2.
  const edited = () => {
    const data = JSON.parse(readFileSync(ROCKSALT, "utf-8"));
    data.polyhedra[0].color = [0, 1, 0, 1];
    data.bonds[0].max = 2;
    return parseSceneConfig(data);
  };

  it("writes the TOML with the green polyhedron, the bond's max and no supercell", () => {
    const text = configToToml(edited());
    expect(text).not.toContain("supercell");
    expect(text).toMatch(/color = \[ 0, (1|255), 0, 1 \]/);
    expect(text).toMatch(/max = 2(\.0)?\b/);
  });

  it("writes the JSON with the green polyhedron and the bond's max", () => {
    const config = JSON.parse(configToJson(edited())) as {
      cells: Record<string, unknown>;
      polyhedra: { color: number[] }[];
      bonds: { max: number }[];
    };
    expect(Object.keys(config.cells)).not.toContain("supercell");
    const [red, green, blue] = config.polyhedra[0].color;
    expect([red, blue]).toEqual([0, 0]);
    expect(green).toBeGreaterThan(0);
    expect(config.bonds[0].max).toBe(2);
  });
});

describe("the input section in the config export", () => {
  // The rocksalt config as the file has it: no `input` table, so the export writes none, in TOML or JSON.
  it("writes no input key when the config has no input section", () => {
    const config = parseSceneConfig(JSON.parse(readFileSync(ROCKSALT, "utf-8")));
    expect(configToToml(config)).not.toMatch(/^\[input\]/m);
    expect(JSON.parse(configToJson(config))).not.toHaveProperty("input");
  });

  it("writes the convention the user set", () => {
    const data = JSON.parse(readFileSync(ROCKSALT, "utf-8"));
    data.input = { convention: "unwrapped" };
    const config = parseSceneConfig(data);
    expect(configToToml(config)).toMatch(/^\[input\]\s*\nconvention = "unwrapped"/m);
    expect(JSON.parse(configToJson(config))).toEqual(expect.objectContaining({ input: { convention: "unwrapped" } }));
  });
});
