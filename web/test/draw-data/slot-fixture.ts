// Test-only (the slot layout): a small hand-built run that has every drawable kind, and the drift run the engine compiles. The small
// run: three atoms in a 10 Å cube, a bond on frame 1 in one material and a bond on frame 2 in two, an arrow on atom 1 whose anchor
// and material change on frame 2, and a cluster of the three atoms whose hull is one triangle.
import { type RunScene } from "@/build/engine/run-types";
import { flatLattice } from "@/core/geom/lattice";
import { type Material } from "@/core/model/scene-shapes";

export const CUBE = flatLattice([
  [10, 0, 0],
  [0, 10, 0],
  [0, 0, 10],
]);
export const MATERIAL: Material = {
  type: "plain",
  base_color: [1, 1, 1, 1],
  roughness: 0.5,
  metallic: 0,
  alpha: 1,
};
export const WHOLE = { start: 0, end: 2 };
export const ATOM_POINTS = ["0@0,0,0", "1@0,0,0", "2@0,0,0"];
export const CLUSTER = "0|0@0,0,0|1@0,0,0|2@0,0,0";

// The small run's layout-relevant fields. `radius` is the atoms' radius, so a restyle is a new radius over the same topology.
export function smallRun(radius = 0.5): RunScene {
  const [first, second, third] = ATOM_POINTS;
  return {
    frameCount: 2,
    lattice: Float64Array.from([...CUBE, ...CUBE]),
    origin: new Float64Array(6),
    translation: new Float64Array(6),
    rules: { bonds: ["a-b", "b-c"], polyhedra: [], clusters: [null] },
    bondReach: [4, 4],
    materials: { m1: MATERIAL, m2: MATERIAL, m3: MATERIAL, unused: MATERIAL },
    made_up_box: null,
    source_comment: "small",
    warnings: [],
    window: { low: [0, 0, 0], high: [1, 1, 1], kinds: ["periodic", "periodic", "periodic"] },
    points: [
      ...ATOM_POINTS.map((key, atom) => ({
        key,
        image: { atom, n: [0, 0, 0] as [number, number, number] },
        members: [],
        segments: [{ run: WHOLE, payload: { element: "C", ref: `${atom}` } }],
      })),
      {
        key: `c:${CLUSTER}`,
        image: null,
        members: [...ATOM_POINTS],
        segments: [{ run: WHOLE, payload: { element: "", ref: "" } }],
      },
    ],
    topologies: [
      {
        key: `t:${CLUSTER}`,
        segments: [
          {
            run: WHOLE,
            payload: { kind: "hull", points: [...ATOM_POINTS], faces: [[0, 1, 2]] },
          },
        ],
      },
    ],
    atoms: ATOM_POINTS.map((key) => ({
      key,
      segments: [{ run: WHOLE, payload: { point: key, radius, material: "m1" } }],
    })),
    bonds: [
      {
        key: `${first}|${second}|0`,
        entity: "0|1|0,0,0|0",
        rule: 0,
        segments: [
          {
            run: { start: 0, end: 1 },
            payload: { points: [first, second], radius: 0.1, line_style: "solid", material: "m1" },
          },
        ],
      },
      {
        key: `${second}|${third}|1`,
        entity: "1|2|0,0,0|1",
        rule: 1,
        segments: [
          {
            run: { start: 1, end: 2 },
            payload: { points: [second, third], radius: 0.1, line_style: "dashed", materials: ["m1", "m2"] },
          },
        ],
      },
    ],
    polyhedra: [],
    clusters: [
      {
        key: CLUSTER,
        entity: CLUSTER,
        rule: 0,
        segments: [
          {
            run: WHOLE,
            payload: {
              members: [...ATOM_POINTS],
              centroid: `c:${CLUSTER}`,
              topology: `t:${CLUSTER}`,
              material: "m2",
            },
          },
        ],
      },
    ],
    arrows: [
      {
        key: `${second}|0`,
        entity: "1|0",
        segments: [
          {
            run: { start: 0, end: 1 },
            payload: {
              point: second,
              vector: [0, 0, 1],
              mode: "arrow",
              anchor: "tail",
              radius: 0.1,
              material: "m1",
            },
          },
          {
            run: { start: 1, end: 2 },
            payload: {
              point: second,
              vector: [0, 0, 1],
              mode: "arrow",
              anchor: "tip",
              radius: 0.1,
              material: "m3",
            },
          },
        ],
      },
    ],
  };
}

export const QUAD_POINTS = ["0@0,0,0", "1@0,0,0", "2@0,0,0", "3@0,0,0"];
export const QUAD_CLUSTER = "0|1|2|3@0,0,0";

// A cluster over four atoms whose hull is a quad split along the diagonal 0-2 into two triangles. The test's frames fold it.
export function quadRun(): RunScene {
  return {
    frameCount: 2,
    lattice: Float64Array.from([...CUBE, ...CUBE]),
    origin: new Float64Array(6),
    translation: new Float64Array(6),
    rules: { bonds: [], polyhedra: [], clusters: [null] },
    bondReach: [],
    materials: { m2: MATERIAL },
    made_up_box: null,
    source_comment: "quad",
    warnings: [],
    window: { low: [0, 0, 0], high: [1, 1, 1], kinds: ["periodic", "periodic", "periodic"] },
    points: [
      ...QUAD_POINTS.map((key, atom) => ({
        key,
        image: { atom, n: [0, 0, 0] as [number, number, number] },
        members: [],
        segments: [{ run: WHOLE, payload: { element: "C", ref: `${atom}` } }],
      })),
      {
        key: `c:${QUAD_CLUSTER}`,
        image: null,
        members: [...QUAD_POINTS],
        segments: [{ run: WHOLE, payload: { element: "", ref: "" } }],
      },
    ],
    topologies: [
      {
        key: `t:${QUAD_CLUSTER}`,
        segments: [
          {
            run: WHOLE,
            payload: {
              kind: "hull",
              points: [...QUAD_POINTS],
              faces: [
                [0, 1, 2],
                [0, 2, 3],
              ],
            },
          },
        ],
      },
    ],
    atoms: QUAD_POINTS.map((key) => ({
      key,
      segments: [{ run: WHOLE, payload: { point: key, radius: 0.5, material: "m2" } }],
    })),
    bonds: [],
    polyhedra: [],
    clusters: [
      {
        key: QUAD_CLUSTER,
        entity: QUAD_CLUSTER,
        rule: 0,
        segments: [
          {
            run: WHOLE,
            payload: {
              members: [...QUAD_POINTS],
              centroid: `c:${QUAD_CLUSTER}`,
              topology: `t:${QUAD_CLUSTER}`,
              material: "m2",
            },
          },
        ],
      },
    ],
    arrows: [],
  };
}
