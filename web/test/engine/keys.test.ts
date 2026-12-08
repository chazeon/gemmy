// The key builders (engine/keys.ts, phase-4 contract §6.2) on hand-worked cases: canonical bond order both ways round,
// the ring's start and direction, a cluster and a ring whose smallest atom appears twice, negative shifts. The last test
// builds one of each primitive and runs the validator, which checks every key and entity against scene.ts's grammar.
import { describe, expect, it } from "vitest";
import {
  arrowKeys,
  bondKeys,
  clusterKeys,
  compareImages,
  imageKey,
  polyhedronKeys,
  ringKeys,
  topologyKey,
} from "@/build/engine/keys";
import { type AtomImage } from "@/build/engine/types";
import { type Atom, type Bond, type Point, type Scene, type Topology, validateScene } from "@/core/model/scene";
import { SCENE_SCHEMA_VERSION } from "@/core/model/scene-version";
import { parseImageKey } from "../support/image-key";

function img(atom: number, n: [number, number, number]): AtomImage {
  return { atom, n };
}

describe("image keys", () => {
  it("writes and parses the atom and its shift", () => {
    expect(imageKey(img(5, [0, -1, 2]))).toBe("5@0,-1,2");
    expect(parseImageKey("12@-1,0,2")).toEqual(img(12, [-1, 0, 2]));
  });

  it("compares by atom, then the shift lexicographically", () => {
    const sorted = [img(3, [5, 0, 0]), img(4, [-1, 0, 0]), img(4, [0, 0, 0]), img(4, [0, 1, -3]), img(4, [0, 1, 2])];
    const shuffled = [sorted[4], sorted[1], sorted[3], sorted[0], sorted[2]];
    expect([...shuffled].sort(compareImages)).toEqual(sorted);
  });
});

// Each row: the two endpoints as given, the rule, and the canonical ends, key and entity (§6.2).
const BOND_CASES: [string, AtomImage, AtomImage, number, [AtomImage, AtomImage], string, string][] = [
  [
    "two atoms given out of order",
    img(7, [1, 0, 0]),
    img(3, [0, 0, 0]),
    0,
    [img(3, [0, 0, 0]), img(7, [1, 0, 0])],
    "3@0,0,0|7@1,0,0|0",
    "3|7|1,0,0|0",
  ],
  [
    "self-image pair given forward",
    img(2, [0, 0, 0]),
    img(2, [0, 1, 0]),
    1,
    [img(2, [0, 0, 0]), img(2, [0, 1, 0])],
    "2@0,0,0|2@0,1,0|1",
    "2|2|0,1,0|1",
  ],
  [
    "self-image pair given backward",
    img(2, [0, 1, 0]),
    img(2, [0, 0, 0]),
    1,
    [img(2, [0, 0, 0]), img(2, [0, 1, 0])],
    "2@0,0,0|2@0,1,0|1",
    "2|2|0,1,0|1",
  ],
  [
    "self-image, negative first component",
    img(2, [0, 0, 0]),
    img(2, [-1, 5, 0]),
    0,
    [img(2, [-1, 5, 0]), img(2, [0, 0, 0])],
    "2@-1,5,0|2@0,0,0|0",
    "2|2|1,-5,0|0",
  ],
  [
    "negative shifts, two atoms",
    img(4, [-1, -1, 0]),
    img(9, [0, -1, -2]),
    3,
    [img(4, [-1, -1, 0]), img(9, [0, -1, -2])],
    "4@-1,-1,0|9@0,-1,-2|3",
    "4|9|1,0,-2|3",
  ],
];

describe("bond keys", () => {
  it.each(BOND_CASES)("%s", (_, a, b, rule, ends, key, entity) => {
    const built = bondKeys(a, b, rule);
    expect(built.ends).toEqual(ends);
    expect(built.key).toBe(key);
    expect(built.entity).toBe(entity);
  });
});

describe("polyhedron, arrow and topology keys", () => {
  it("keys a polyhedron by its center image, rule, epoch and hull", () => {
    expect(polyhedronKeys(img(5, [1, 0, -1]), 2, "1@0,0,0;2@0,0,0;3@0,0,0", "0,1,2")).toEqual({
      key: "5@1,0,-1|2|1@0,0,0;2@0,0,0;3@0,0,0|0,1,2",
      entity: "5|2",
    });
  });

  it("keys an arrow by its start image and shell group", () => {
    expect(arrowKeys(img(3, [1, 0, 0]), 2)).toEqual({ key: "3@1,0,0|2", entity: "3|2" });
  });

  it("prefixes the owner's key for its topology", () => {
    expect(topologyKey("5@1,0,-1|2|0|1")).toBe("t:5@1,0,-1|2|0|1");
  });
});

describe("cluster keys", () => {
  it("sorts the members by image and shifts the entity to the smallest atom at n = 0", () => {
    const built = clusterKeys(2, [img(5, [1, 0, 0]), img(3, [1, 0, 0])]);
    expect(built.members).toEqual([img(3, [1, 0, 0]), img(5, [1, 0, 0])]);
    expect(built.key).toBe("2|3@1,0,0|5@1,0,0");
    expect(built.entity).toBe("2|3@0,0,0|5@0,0,0");
  });

  it("keeps the smallest list when the smallest atom occurs twice", () => {
    // Shifting by 2@0,-1,0 gives 2@0,0,0 first; shifting by 2@0,0,0 gives 2@0,-1,0 first, the smaller list.
    const built = clusterKeys(0, [img(7, [0, 0, 0]), img(2, [0, -1, 0]), img(2, [0, 0, 0])]);
    expect(built.members).toEqual([img(2, [0, -1, 0]), img(2, [0, 0, 0]), img(7, [0, 0, 0])]);
    expect(built.key).toBe("0|2@0,-1,0|2@0,0,0|7@0,0,0");
    expect(built.entity).toBe("0|2@0,-1,0|2@0,0,0|7@0,0,0");
  });
});

// Each row: the cycle as given (any start and direction), the rule, the canonical members, key and entity (§6.2).
const RING_CASES: [string, AtomImage[], number, AtomImage[], string, string][] = [
  [
    "starts at the smallest image, toward the smaller neighbor",
    [img(5, [0, 1, 0]), img(2, [0, 0, 0]), img(1, [0, 0, 0])],
    0,
    [img(1, [0, 0, 0]), img(2, [0, 0, 0]), img(5, [0, 1, 0])],
    "0|1@0,0,0|2@0,0,0|5@0,1,0",
    "0|1@0,0,0|2@0,0,0|5@0,1,0",
  ],
  [
    "goes backward when the forward neighbor is larger",
    [img(3, [0, 0, 0]), img(9, [0, 0, 0]), img(2, [0, 0, 0]), img(1, [0, 0, 0])],
    0,
    [img(1, [0, 0, 0]), img(2, [0, 0, 0]), img(9, [0, 0, 0]), img(3, [0, 0, 0])],
    "0|1@0,0,0|2@0,0,0|9@0,0,0|3@0,0,0",
    "0|1@0,0,0|2@0,0,0|9@0,0,0|3@0,0,0",
  ],
  [
    "smallest atom twice: the entity takes the occurrence giving the smaller list",
    [img(4, [1, 0, 0]), img(6, [1, 0, 0]), img(4, [0, 0, 0]), img(7, [0, 0, 0])],
    0,
    [img(4, [0, 0, 0]), img(6, [1, 0, 0]), img(4, [1, 0, 0]), img(7, [0, 0, 0])],
    "0|4@0,0,0|6@1,0,0|4@1,0,0|7@0,0,0",
    "0|4@-1,0,0|6@0,0,0|4@0,0,0|7@-1,0,0",
  ],
];

describe("ring keys", () => {
  it.each(RING_CASES)("%s", (_, cycle, rule, members, key, entity) => {
    const built = ringKeys(rule, cycle);
    expect(built.members).toEqual(members);
    expect(built.key).toBe(key);
    expect(built.entity).toBe(entity);
  });
});

// One of each primitive in one document. Every point, material, topology and rule it names exists, so the validator
// checks the keys, entities and references together.
function oneOfEach(): Scene {
  const points = new Map<string, Point>();
  const atoms: Atom[] = [];
  const point = (key: string, ref = ""): string => {
    if (!points.has(key)) points.set(key, { key, element: "C", position: [0, 0, 0], fractional: [0, 0, 0], ref });
    return key;
  };
  const atom = (image: AtomImage): string => {
    const key = imageKey(image);
    if (!atoms.some((a) => a.key === key)) atoms.push({ key, point: point(key), radius: 1, material: "m0" });
    return key;
  };
  const topologies: Topology[] = [];
  const bonds: Bond[] = [];

  const bond = bondKeys(img(7, [1, 0, 0]), img(3, [0, 0, 0]), 0);
  bonds.push({
    key: bond.key,
    entity: bond.entity,
    points: [atom(bond.ends[0]), atom(bond.ends[1])],
    rule: 0,
    radius: 0.1,
    line_style: "solid",
    material: "m0",
  });

  const ligands = [img(1, [1, 0, -1]), img(2, [1, 0, -1]), img(3, [1, 0, -1])].map(atom);
  const polyhedron = polyhedronKeys(img(5, [1, 0, -1]), 0, "0", "0");
  const center = atom(img(5, [1, 0, -1]));
  topologies.push({ key: topologyKey(polyhedron.key), kind: "hull", points: ligands, faces: [[0, 1, 2]] });

  const molecule = clusterKeys(0, [img(7, [0, 0, 0]), img(2, [0, -1, 0]), img(2, [0, 0, 0])]);
  const moleculeMembers = molecule.members.map(atom);
  const moleculeCentroid = point(`c:${molecule.key}`);
  topologies.push({ key: topologyKey(molecule.key), kind: "hull", points: moleculeMembers, faces: [[0, 1, 2]] });

  const ring = ringKeys(1, [img(5, [0, 1, 0]), img(2, [0, 0, 0]), img(1, [0, 0, 0])]);
  const ringMembers = ring.members.map(atom);
  const ringCentroid = point(`c:${ring.key}`);
  topologies.push({ key: topologyKey(ring.key), kind: "ring", points: [...ringMembers, ringCentroid], faces: [] });

  const arrowStart = img(3, [1, 0, 0]);
  const arrow = arrowKeys(arrowStart, 0);
  const arrowPoint = atom(arrowStart);

  const box = {
    origin: [0, 0, 0],
    vectors: [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ],
  } as Scene["cell"];
  return {
    schema_version: SCENE_SCHEMA_VERSION,
    cell: box,
    origin: [0, 0, 0],
    display_box: box,
    made_up_box: box,
    source_comment: "",
    rules: { bonds: ["C-C"], polyhedra: ["octa"], clusters: ["molecule", "ring"] },
    materials: { m0: { type: "principled", base_color: [1, 1, 1, 1], roughness: 0.5, metallic: 0, alpha: 1 } },
    points: [...points.values()],
    topologies,
    atoms,
    bonds,
    polyhedra: [
      {
        key: polyhedron.key,
        entity: polyhedron.entity,
        name: "FeO3",
        center,
        ligands,
        rule: 0,
        topology: topologyKey(polyhedron.key),
        mode: "topology_locked",
        material: "m0",
      },
    ],
    clusters: [
      {
        key: molecule.key,
        entity: molecule.entity,
        members: moleculeMembers,
        centroid: moleculeCentroid,
        rule: 0,
        topology: topologyKey(molecule.key),
        material: "m0",
      },
      {
        key: ring.key,
        entity: ring.entity,
        members: ringMembers,
        centroid: ringCentroid,
        rule: 1,
        topology: topologyKey(ring.key),
        material: "m0",
      },
    ],
    arrows: [
      {
        key: arrow.key,
        entity: arrow.entity,
        point: arrowPoint,
        vector: [1, 0, 0],
        mode: "arrow",
        anchor: "tail",
        radius: 0.1,
        material: "m0",
      },
    ],
  };
}

describe("built keys against the grammar", () => {
  it("passes the validator with one of each primitive", () => {
    expect(validateScene(oneOfEach())).toEqual([]);
  });
});
