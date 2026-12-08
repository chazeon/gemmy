// The entity lookup (web/src/build/selection/locate.ts) over the hand-built scene: the fixture is a valid document, its
// entities come back in record order (the pickable order), and an entity with no record is not drawn.
import { describe, expect, it } from "vitest";
import { atomEntity, instancesOf, isDrawn } from "@/build/selection/locate";
import { validateScene } from "@/core/model/scene";
import { scene } from "./fixture";

describe("the fixture", () => {
  it("is a valid document", () => {
    expect(validateScene(scene())).toEqual([]);
  });
});

describe("instancesOf", () => {
  it("gives an atom's periodic copies in record order, the image at no shift first", () => {
    expect(instancesOf(scene(), "atoms", "6")).toEqual(["6@0,0,0", "6@1,0,0"]);
  });

  it("gives a bond's entity its shift and rule: a copy and a second rule on one pair are separate entities", () => {
    const doc = scene();
    expect(instancesOf(doc, "bonds", "5|6|1,0,0|0")).toEqual(["5@0,0,0|6@1,0,0|0"]);
    expect(instancesOf(doc, "bonds", "5|6|0,0,0|1")).toEqual(["5@0,0,0|6@0,0,0|1"]);
  });

  it("gives the polyhedron of an entity, its rule's record", () => {
    expect(instancesOf(scene(), "polyhedra", "5|1")).toEqual(["5@0,0,0|1|0|0"]);
  });

  it("reads an atom's entity as its atom, without the image", () => {
    expect(atomEntity("6@1,0,0")).toBe("6");
  });
});

describe("the not-drawn test", () => {
  it("is false for an entity with no record in the document", () => {
    const doc = scene();
    expect(isDrawn(doc, "bonds", "5|7|0,0,0|0")).toBe(false);
    expect(isDrawn(doc, "atoms", "9")).toBe(false);
    expect(isDrawn(doc, "clusters", "0|5@0,0,0|6@0,0,0")).toBe(false);
  });

  it("is true for an entity with a record", () => {
    expect(isDrawn(scene(), "atoms", "5")).toBe(true);
    expect(isDrawn(scene(), "polyhedra", "5|0")).toBe(true);
  });
});
