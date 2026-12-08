// What a drop holds, grouped (web/src/view/scene/drop.ts): each structure file is a structure, named by its format's row in
// read/structure/readers.ts, and every other file is a sidecar (or, with no structure, a scene file).
import { describe, expect, it } from "vitest";
import { groupFiles, sourcesOf } from "@/view/scene/drop";

// groupFiles over the names (the objects are the names themselves): structures as [file, format], and the others.
function groups(names: string[]) {
  const found = groupFiles(names, (name) => name);
  return {
    structures: found.structures.map(({ file, reader }) => [file, reader?.name ?? null]),
    others: found.others,
  };
}

// sourcesOf over the names (the objects are { name }): each source's kind, its file name and its sidecars' names.
function sources(names: string[]) {
  const files = names.map((name) => ({ name })) as unknown as File[];
  const found = sourcesOf(files) as unknown as { kind: string; file: unknown; sidecars?: unknown[] }[];
  return found.map((source) => ({
    kind: source.kind,
    name: (source.file as unknown as { name: string }).name,
    sidecars: source.sidecars?.map((file) => (file as unknown as { name: string }).name) ?? null,
  }));
}

describe("drop groups", () => {
  it("a structure is grouped with its format and the rest are sidecars", () => {
    expect(groups(["POSCAR", "config.toml", "labels.json", "ice.cif"])).toEqual({
      structures: [
        ["POSCAR", "vasp"],
        ["ice.cif", "cif"],
      ],
      others: ["config.toml", "labels.json"],
    });
  });

  it("each structure file is its own structure", () => {
    const found = groups(["a.xyz", "b.extxyz", "data.nacl"]);
    expect(found.structures).toEqual([
      ["a.xyz", "extxyz"],
      ["b.extxyz", "extxyz"],
      ["data.nacl", "lammps-data"],
    ]);
    expect(found.others).toEqual([]);
  });

  it("with no structure every file is a scene file", () => {
    expect(groups(["scene.json", "other.json.gz"])).toEqual({
      structures: [],
      others: ["scene.json", "other.json.gz"],
    });
  });

  it("a file no name rule takes is a structure of unknown format", () => {
    // Alone: a structure with no row, so the card asks its format; it is not a scene file.
    expect(groups(["traj.atom"])).toEqual({ structures: [["traj.atom", null]], others: [] });
  });

  it("an unknown name next to a POSCAR is a second structure", () => {
    expect(groups(["POSCAR", "frames.txt"])).toEqual({
      structures: [
        ["POSCAR", "vasp"],
        ["frames.txt", null],
      ],
      others: [],
    });
  });

  it("an unknown name next to a scene file is a structure with the scene as its sidecar", () => {
    expect(groups(["traj.atom", "scene.json"])).toEqual({ structures: [["traj.atom", null]], others: ["scene.json"] });
    expect(sources(["traj.atom", "scene.json"])).toEqual([
      { kind: "structure", name: "traj.atom", sidecars: ["scene.json"] },
    ]);
  });

  it("each structure is a structure tab with the other files as sidecars", () => {
    expect(sources(["POSCAR", "config.toml"])).toEqual([
      { kind: "structure", name: "POSCAR", sidecars: ["config.toml"] },
    ]);
    const found = sources(["a.xyz", "labels.json", "b.cif"]);
    expect(found.map((source) => [source.name, source.sidecars])).toEqual([
      ["a.xyz", ["labels.json"]],
      ["b.cif", ["labels.json"]],
    ]);
  });

  it("with no structure the files are scene tabs", () => {
    expect(sources(["scene.json"])).toEqual([{ kind: "file", name: "scene.json", sidecars: null }]);
  });
});
