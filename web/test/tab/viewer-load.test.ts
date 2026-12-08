// The viewer's pure load helpers (web/src/app/tab/load-budgets.ts, structure-load.ts, read-input.ts,
// view/scene/drop.ts): the budgets, the saved-map cut and the sidecar names.
import { describe, expect, it } from "vitest";
import { baseAtomBudgetProblem, sidecarBudgetProblem } from "@/app/tab/load-budgets";
import { namedMessage } from "@/core/errors";
import { restrictMap } from "@/read/structure/types";
import { groupFiles, isSidecarName } from "@/view/scene/drop";

// The dropped names grouped as the page groups them (structures by name, the rest as sidecars).
function groupNames(names: string[]) {
  const groups = groupFiles(names, (name) => name);
  return { structures: groups.structures.map((group) => group.file), others: groups.others };
}

describe("viewer load helpers", () => {
  it("a base structure past the budget is refused before its bonds are derived", () => {
    const problem = baseAtomBudgetProblem("big.cif", 200_001);
    expect(typeof problem).toBe("string");
    expect(baseAtomBudgetProblem("ok.cif", 200_000)).toBeNull();
  });

  it("sidecars within the budget are read and more are refused", () => {
    expect(sidecarBudgetProblem([1000, 2000])).toBeNull();
    expect(sidecarBudgetProblem([60 * 1024 * 1024])).toContain("MB together");
  });

  it("a load error is named by its file", () => {
    expect(namedMessage("config.toml", "bad key")).toBe("config.toml: bad key");
    expect(namedMessage("config.toml", "config.toml is not valid TOML")).toBe("config.toml is not valid TOML");
  });

  it("restrict keeps only the unresolved types", () => {
    expect(restrictMap({ 1: "Fe", 2: "O", 3: "Mg" }, [1, 3])).toEqual({ 1: "Fe", 3: "Mg" });
  });

  it("a sidecar name is a sidecar whatever the structure rule", () => {
    expect(isSidecarName("POSCAR.toml")).toBe(true);
    expect(isSidecarName("scene.json.gz")).toBe(true);
    expect(isSidecarName("POSCAR")).toBe(false);
  });

  it("a structure name is grouped and a sidecar name is not", () => {
    expect(groupNames(["POSCAR.toml", "POSCAR", "labels.json"])).toEqual({
      structures: ["POSCAR"],
      others: ["POSCAR.toml", "labels.json"],
    });
  });
});
