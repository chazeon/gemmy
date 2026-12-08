// The type list box of the type map card (src/app/react/type-list.ts): the text forms it reads, the problems it reports, and the
// text it writes.
import { describe, expect, it } from "vitest";
import { configText, listText, parseTypeList } from "@/app/react/type-list";

const THREE = [1, 2, 3];
const FE_O_H = { "1": "Fe", "2": "O", "3": "H" };

describe("the type list box", () => {
  it("reads every positional form as the same map", () => {
    const forms = ["Fe, O, H", "Fe O H", "Fe\nO\nH", "Fe;O;H", "['Fe', 'O', 'H']", '("Fe", "O", "H")'];
    for (const text of forms) {
      expect(parseTypeList(text, THREE), text).toEqual({ map: FE_O_H, problems: [] });
    }
  });

  it("reads the numbered forms as the same map", () => {
    const forms = [
      "1: Fe, 2: O, 3: H",
      "1=Fe 2=O 3=H",
      "{1: 'Fe', 2: 'O', 3: 'H'}",
      "1:Fe,2:O,3:H",
      "3: H, 1: Fe, 2: O",
    ];
    for (const text of forms) {
      expect(parseTypeList(text, THREE), text).toEqual({ map: FE_O_H, problems: [] });
    }
  });

  it("mixes numbers and names, and the names fill the rest in order", () => {
    expect(parseTypeList("2: O, Fe, H", THREE)).toEqual({ map: FE_O_H, problems: [] });
    expect(parseTypeList("3=H Fe O", THREE)).toEqual({ map: FE_O_H, problems: [] });
  });

  it("ignores brackets, braces and quotes", () => {
    expect(parseTypeList("[ 'Fe' , \"O\" , 'H' ]", THREE)).toEqual({ map: FE_O_H, problems: [] });
  });

  it("reports a name that is not an element and keeps it in the map", () => {
    const result = parseTypeList("Fe, Qq, H", THREE);
    expect(result.map).toEqual({ "1": "Fe", "2": "Qq", "3": "H" });
    expect(result.problems).toContainEqual({ kind: "name", type: 2, name: "Qq" });
    expect(result.problems).toHaveLength(1);
  });

  it("reports a type number the file does not leave open", () => {
    const result = parseTypeList("1: Fe, 2: O, 5: H", [1, 2]);
    expect(result.map).toEqual({ "1": "Fe", "2": "O" });
    expect(result.problems).toEqual([
      { kind: "type", type: 5 },
      { kind: "count", types: 2, named: 3 },
    ]);
  });

  it("reports naming a type twice as a problem", () => {
    const result = parseTypeList("1=Fe 1=O 2=H", [1, 2]);
    expect(result.map).toEqual({ "1": "Fe", "2": "H" });
    expect(result.problems).toEqual([
      { kind: "repeat", type: 1 },
      { kind: "count", types: 2, named: 3 },
    ]);
  });

  it("reports too few and too many names as a count problem", () => {
    const few = parseTypeList("Fe, O", THREE);
    expect(few.problems).toEqual([{ kind: "count", types: 3, named: 2 }]);
    expect(few.map).toEqual({ "1": "Fe", "2": "O" });
    const many = parseTypeList("Fe, O, H, C", [1, 2]);
    expect(many.map).toEqual({ "1": "Fe", "2": "O" });
    expect(many.problems).toEqual([{ kind: "count", types: 2, named: 4 }]);
  });

  it("reports a token with an equals sign that is neither a number nor a name as a problem", () => {
    const result = parseTypeList("Fe=O, H", [1, 2]);
    expect(result.problems).toEqual([{ kind: "syntax", text: "Fe=O" }]);
  });

  it("finds no problems in a complete valid text and names every type", () => {
    const result = parseTypeList("Fe O H", THREE);
    expect(result.problems).toEqual([]);
    expect(
      Object.keys(result.map)
        .map(Number)
        .sort((a, b) => a - b),
    ).toEqual([1, 2, 3]);
  });

  it("writes the names in type order, and the text reads back", () => {
    expect(listText(FE_O_H, THREE)).toBe("Fe, O, H");
    const partial = { "1": "Na", "3": "H" };
    const text = listText(partial, THREE);
    expect(text).toBe("1: Na, 3: H");
    expect(parseTypeList(text, THREE)).toEqual({
      map: { "1": "Na", "3": "H" },
      problems: [{ kind: "count", types: 3, named: 2 }],
    });
  });

  it("writes the types table of a gemmy config", () => {
    expect(configText(FE_O_H, THREE)).toBe('[types]\n1 = "Fe"\n2 = "O"\n3 = "H"');
  });
});
