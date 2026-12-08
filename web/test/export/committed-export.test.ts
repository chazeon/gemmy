// What an export reads of the committed sample: a loaded scene's own text comes back, and the SVG's layout of a sample draws each
// dashed bond's reserved pieces at the count the canvas showed (view/trace/sample-layout.ts).
import { describe, expect, it } from "vitest";
import { rememberSceneText, sceneText } from "@/view/scene/scene-text";
import { layoutOfSample } from "@/view/trace/sample-layout";
import { scene } from "../selection/fixture";

const DASHED = "5@0,0,0|6@0,0,0|1"; // the fixture's second rule's bond, dashed with two materials

describe("the scene file of a committed document", () => {
  it("gives back the exact text a scene was loaded from", () => {
    const doc = scene();
    const text = `${JSON.stringify(doc)}\n`;
    rememberSceneText(doc, text);
    expect(sceneText(doc)).toBe(text);
  });

  it("writes a sampled document as the compile writes it, indented by two", () => {
    const doc = scene();
    expect(sceneText(doc)).toBe(JSON.stringify(doc, null, 2));
  });
});

describe("the layout the SVG traces", () => {
  const shownPieces = (count: number): number => {
    const layout = layoutOfSample({ document: scene(), pieces: new Map([[DASHED, count]]) });
    return layout.slots.filter(
      (slot, index) => slot.kind === "instance" && slot.owner === DASHED && layout.shown[index],
    ).length;
  };

  it("draws a dashed bond's pieces at the committed count, one per half", () => {
    expect(shownPieces(1)).toBe(2);
    expect(shownPieces(2)).toBe(4);
  });

  it("draws a committed count above what the document's own length reserves (R43.2)", () => {
    expect(shownPieces(9)).toBe(18);
  });

  it("draws no piece of a bond whose committed count is zero", () => {
    expect(shownPieces(0)).toBe(0);
  });
});
