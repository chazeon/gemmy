// The color-scheme area's node entry (tests/ts_bundle.py `ts_entry("colors")`): the colors the compile draws under a scheme, the
// dropdown's options and the stored choice. Run by tests/schemes/test_ts_color_schemes.py.
export { initStructureReader } from "../../src/read/structure/fastatoms";

import { resolvedPeriodic, type SceneConfig } from "@/build/config/config";
import * as clusterEdits from "@/build/config/config-edit-clusters";
import * as elementStyleEdits from "@/build/config/config-edit-element-styles";
import * as elementEdits from "@/build/config/config-edit-elements";
import * as polyhedronEdits from "@/build/config/config-edit-polyhedra";
import * as schemeEdits from "@/build/config/config-edit-scheme";
import { configToData } from "@/build/config/config-export";
import {
  COLOR_SCHEME_OPTIONS,
  type ColorScheme,
  type ColorSchemeChoice,
  DEFAULT_COLOR_SCHEME_CHOICE,
  elementTableOf,
} from "@/build/schemes/color-schemes";
import { storedChoice } from "../../src/app/tab/color-scheme";
import { defaultConfig } from "../../src/build/compiler/entry";
import { type Color } from "../../src/core/model/ids";
import { neighborSource } from "../../src/read/structure/neighbors";
import { compileOneFrame } from "../support/compile-fixture";
import { readStructure } from "../support/read";
import { shapeColorsOf } from "../support/shapes";

// Test-only (color schemes): a structure opened alone with the page's choice `choice`, then the steps. A step changes the
// config as the panel does (`scheme`: the Atoms scheme row; `bondScheme`: the Bonds one; `element`: an element's color;
// `label`: a label's own color; `shape`: the first polyhedron's or ring's own color; `reset`: Reset colors to scheme).
// After the start and after each step it returns the scheme table, the colors the compile draws (each atom label's, each
// shape's by name, each bond's halves), and the file form of the config.
interface ColorStep {
  scheme?: string;
  bondScheme?: "atoms" | "gray" | "white";
  element?: [string, Color];
  label?: [string, Color];
  shape?: Color;
  reset?: boolean;
}

export async function colorFixture(
  structureName: string,
  structureText: string,
  choice: ColorSchemeChoice,
  steps: ColorStep[],
) {
  const { structure } = await readStructure(structureText, { fileName: structureName });
  let config = defaultConfig(structureName, structure, choice);
  const source = neighborSource(structure, resolvedPeriodic(config.cell, structure.pbc));
  const look = (current: SceneConfig) => {
    const scene = compileOneFrame(structure, source, current);
    const colorOf = (id: string) => scene.materials[id].base_color;
    const pointLabel = new Map(scene.points.map((point) => [point.key, point.label]));
    return {
      scheme: current.scheme,
      atoms: Object.fromEntries(scene.atoms.map((atom) => [pointLabel.get(atom.point), colorOf(atom.material)])),
      shapes: shapeColorsOf(scene),
      bonds: scene.bonds.map((bond) => ({
        pair: [pointLabel.get(bond.points[0]), pointLabel.get(bond.points[1])],
        a: colorOf("material" in bond ? bond.material : bond.materials[0]),
        b: "material" in bond ? null : colorOf(bond.materials[1]),
      })),
      data: configToData(current),
    };
  };
  const looks = [look(config)];
  for (const step of steps) {
    if (step.scheme !== undefined) config = schemeEdits.setSchemeAtoms(config, step.scheme);
    if (step.bondScheme !== undefined) config = schemeEdits.setSchemeBonds(config, step.bondScheme);
    if (step.element !== undefined) config = elementStyleEdits.setElementStyleColor(config, ...step.element);
    if (step.label !== undefined) config = elementEdits.setElementColor(config, ...step.label);
    if (step.shape !== undefined) {
      config =
        config.polyhedra.length > 0
          ? polyhedronEdits.setPolyhedronColor(config, 0, step.shape).config
          : clusterEdits.setClusterColor(config, 0, step.shape).config;
    }
    if (step.reset === true) config = schemeEdits.clearColors(config);
    looks.push(look(config));
  }
  return looks;
}

// Test-only (color schemes): the options the dropdown lists, and the default choice.
export function colorSchemesFixture() {
  return { options: COLOR_SCHEME_OPTIONS.map((option) => ({ ...option })), default: DEFAULT_COLOR_SCHEME_CHOICE };
}

// Test-only (color schemes): the choice a stored value gives (app/tab/color-scheme.ts), null being nothing stored.
export function storedChoiceFixture(raw: string | null) {
  return storedChoice(raw);
}

// Test-only (color schemes): each element's color under a scheme, for the symbols asked (an element the scheme lacks is
// left out).
export function schemeColorsFixture(scheme: ColorScheme, symbols: string[]) {
  const table = elementTableOf(scheme);
  return Object.fromEntries(
    symbols.filter((symbol) => Object.hasOwn(table, symbol)).map((symbol) => [symbol, table[symbol].color]),
  );
}
