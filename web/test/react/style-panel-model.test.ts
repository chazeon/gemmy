// The style panel's pure helpers (src/app/react/style-panel/style-panel-model.ts): the slider domains and the default window of a rule (the
// first distance shell), the names a cluster or a bond starts with, the per-axis parts of the config, and the edit wrapper
// that sends a rejected edit (ConfigError) to onError and nothing else.
import { describe, expect, it } from "vitest";
import {
  applier,
  chosenName,
  defaultBondNames,
  defaultClusterAtoms,
  defaultPair,
  distanceDomain,
  distancesBetween,
  distancesWithin,
  firstShellWindow,
} from "@/app/react/style-panel/style-panel-model";
import { boxesSummary, objectsSummary } from "@/app/react/style-panel/view-summaries";
import { type SceneConfig } from "@/build/config/config";
import { ConfigError } from "@/build/config/config-errors";
import { elementPairKey } from "@/build/detect/pair-distances";

const pk = elementPairKey;

describe("the style panel's pure helpers", () => {
  it("pairs a key of two names in one order", () => {
    expect([pk("O", "Mg"), pk("Mg", "O"), pk("C", "C")]).toEqual(['["O","Mg"]', '["O","Mg"]', '["C","C"]']);
  });

  it("keeps pair keys from colliding across labels", () => {
    expect(pk("C", "O-O")).not.toBe(pk("C-O", "O"));
  });

  it("lists the distances between a center and its ligands", () => {
    const distances = new Map([
      [pk("O", "Fe"), [2.1, 2.2]],
      [pk("F", "Fe"), [2.0]],
      [pk("Fe", "Fe"), [3.0]],
    ]);
    expect(distancesBetween(distances, "Fe", ["O", "F"])).toEqual([2.0, 2.1, 2.2]);
  });

  it("lists the distances within a set, each name with itself too", () => {
    const distances = new Map([
      [pk("C", "C"), [1.4, 2.4]],
      [pk("H", "C"), [1.1]],
      [pk("H", "H"), [1.8]],
    ]);
    expect(distancesWithin(distances, ["C", "H"])).toEqual([1.1, 1.4, 1.8, 2.4]);
  });

  it("reaches past the farthest distance with the domain", () => {
    const [low0, high0] = distanceDomain([1.0, 2.0]);
    const [low1, high1] = distanceDomain([]);
    const [low2, high2] = distanceDomain([1.0]);
    expect(low0).toBe(0);
    expect(high0).toBeCloseTo(2.25, 9);
    expect(low1).toBe(0);
    expect(high1).toBeCloseTo(6.25, 9);
    expect(low2).toBe(0);
    expect(high2).toBeCloseTo(1.25, 9);
  });

  it("makes the default window the first shell", () => {
    const first = [1.0, 1.1, 1.2, 2.6, 2.7];
    const [a, b] = firstShellWindow(first);
    expect(a).toBeCloseTo(0.9, 9);
    expect(b).toBeCloseTo(1.3, 9);
    expect(firstShellWindow([])).toEqual([0, 3]);
    const [c, d] = firstShellWindow([0.05]);
    expect(c).toBe(0);
    expect(d).toBeCloseTo(0.15, 9);
  });

  it("names a chosen name", () => {
    expect([chosenName("Mg", ["O", "Mg"]), chosenName("Ca", ["O", "Mg"]), chosenName("", [])]).toEqual(["Mg", "O", ""]);
  });

  it("reports a rejected edit and passes a good one", () => {
    const sent: unknown[] = [];
    const errors: string[] = [];
    const apply = applier(
      (next) => sent.push(next),
      (message) => errors.push(message),
    );
    apply(() => ({ ok: true }) as unknown as SceneConfig);
    apply(() => {
      throw new ConfigError("min must be <= max.");
    });
    let rethrown: string | null = null;
    try {
      apply(() => {
        throw new TypeError("a bug");
      });
    } catch (error) {
      rethrown = (error as Error).message;
    }
    expect({ sent, errors, rethrown }).toEqual({
      sent: [{ config: { ok: true }, changes: [] }],
      errors: ["min must be <= max."],
      rethrown: "a bug",
    });
  });

  it("starts the default pair at the nearest shell of two different names", () => {
    const distances = new Map([
      [pk("O", "O"), [2.6, 2.7]],
      [pk("O", "Si"), [1.6, 1.62]],
      [pk("Si", "Si"), [3.1]],
    ]);
    expect([defaultBondNames(distances, ["O", "Si"]), defaultBondNames(distances, ["Si", "O"])]).toEqual([
      ["O", "Si"],
      ["Si", "O"],
    ]);
  });

  it("prefers different names over a nearer pair of one name", () => {
    const distances = new Map([
      [pk("O", "O"), [1.5]],
      [pk("O", "Si"), [1.9]],
    ]);
    expect(defaultBondNames(distances, ["O", "Si"])).toEqual(["O", "Si"]);
  });

  it("starts a new bond at Si–O for stishovite, not O–O", () => {
    // Stishovite-like distances, keyed as pairDistances keys them (element symbols, atomic-number order): Si-O at 1.76
    // and 1.81 A, O-O at 2.3 A. The Add row starts with defaultBondNames, the function the bond section calls.
    const distances = new Map([
      [pk("O", "O"), [2.3]],
      [pk("O", "Si"), [1.758, 1.81, 2.6]],
      [pk("Si", "Si"), [3.1]],
    ]);
    expect([defaultBondNames(distances, ["O", "Si"]), defaultBondNames(new Map(), ["O", "Si"])]).toEqual([
      ["O", "Si"],
      ["O", "O"],
    ]);
  });

  it("falls back to a pair of one name, and then to none", () => {
    const distances = new Map([
      [pk("Fe", "Fe"), [2.5]],
      [pk("O", "Si"), [1.6]],
    ]);
    expect([defaultPair(distances, ["Fe"]), defaultPair(new Map(), ["Fe"]), defaultPair(distances, ["C"])]).toEqual([
      ["Fe", "Fe"],
      null,
      null,
    ]);
  });

  it("starts a cluster with the names of the nearest pair", () => {
    const distances = new Map([
      [pk("O", "O"), [2.6]],
      [pk("O", "Si"), [1.6]],
    ]);
    expect([defaultClusterAtoms(distances, ["O", "Si"]), defaultClusterAtoms(new Map(), ["O"])]).toEqual([
      ["O", "Si"],
      [],
    ]);
  });

  it("names the boxes on in the visible boxes summary", () => {
    expect([
      boxesSummary({ unitCell: true, displayBox: true }),
      boxesSummary({ unitCell: true, displayBox: false }),
      boxesSummary({ unitCell: false, displayBox: true }),
      boxesSummary({ unitCell: false, displayBox: false }),
    ]).toEqual(["Unit cell · Display box", "Unit cell", "Display box", "None"]);
  });

  it("lists the items shown, in order, in the visible objects summary", () => {
    const cases = [
      { atoms: true, bonds: true, shapes: true },
      { atoms: true, bonds: false, shapes: true },
      { atoms: false, bonds: true, shapes: true },
      { atoms: true, bonds: true, shapes: false },
      { atoms: true, bonds: false, shapes: false },
      { atoms: false, bonds: true, shapes: false },
      { atoms: false, bonds: false, shapes: true },
      { atoms: false, bonds: false, shapes: false },
    ];
    expect(cases.map(objectsSummary)).toEqual([
      "Atoms · Bonds · Shapes",
      "Atoms · Shapes",
      "Bonds · Shapes",
      "Atoms · Bonds",
      "Atoms",
      "Bonds",
      "Shapes",
      "None",
    ]);
  });
});
