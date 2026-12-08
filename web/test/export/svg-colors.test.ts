// The SVG export's colors. The export writes every color as #rrggbb (view/export/markup.ts): a CSS oklch() or color-mix() value
// is not read by the SVG tools the export is for. The traced builder needs WebGL, so this tests the writers it calls.
import { describe, expect, it } from "vitest";
import { SCHEMES } from "@/build/schemes/registry";
import { linearHex, shadedBand, srgbHex } from "@/view/export/markup";

const HEX = /^#[0-9a-f]{6}$/;
const NOT_CSS_COLOR = /oklch|color-mix|var\(|color\(/i;

// Colors in 0..1: the corners and midpoints of the sRGB cube, plus a ramp of grays.
const CUBE: number[][] = [];
for (const r of [0, 0.25, 0.5, 0.75, 1])
  for (const g of [0, 0.25, 0.5, 0.75, 1])
    for (const b of [0, 0.25, 0.5, 0.75, 1]) {
      CUBE.push([r, g, b]);
    }
for (let i = 0; i <= 10; i++) CUBE.push([i / 10, i / 10, i / 10]);

// Every element color of every scheme the page offers, as the components the page reads them in.
const SCHEME_COLORS: number[][] = SCHEMES.flatMap((scheme) =>
  Object.values(scheme.colors).map((hex) => [
    Number.parseInt(hex.slice(1, 3), 16) / 255,
    Number.parseInt(hex.slice(3, 5), 16) / 255,
    Number.parseInt(hex.slice(5, 7), 16) / 255,
  ]),
);

const COLORS = [...CUBE, ...SCHEME_COLORS];

function expectHex(value: string): void {
  expect(value).toMatch(HEX);
  expect(value).not.toMatch(NOT_CSS_COLOR);
}

describe("the SVG export writes its colors as hex", () => {
  it("srgbHex writes #rrggbb for every color", () => {
    expect(COLORS.length).toBeGreaterThan(300);
    for (const color of COLORS) expectHex(srgbHex(color));
  });

  it("linearHex writes #rrggbb for every color", () => {
    for (const color of COLORS) expectHex(linearHex(color));
  });

  it("shadedBand writes #rrggbb for every color and darkening", () => {
    for (const color of COLORS) {
      for (const darkening of [0, 0.5, 0.9, 1]) expectHex(shadedBand(color, darkening));
    }
  });

  it("a known color keeps its exact sRGB hex", () => {
    expect(srgbHex([1, 0, 0])).toBe("#ff0000");
    expect(srgbHex([0, 0, 0])).toBe("#000000");
  });
});
