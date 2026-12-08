// A small scene by hand, for the selection tests. Atom 5 is bonded to atom 6 and to its copy one cell over (rule 0), and
// a second bond on the pair 5-6 comes from rule 1. Polyhedra sit on 5: "FeO6" (rule 0) and "Fe O6" (rule 1, a name with a
// space). The record order is the pickable order the tests rely on.

import { type Scene } from "@/core/model/scene";
import { type Material } from "@/core/model/scene-shapes";
import { SCENE_SCHEMA_VERSION } from "@/core/model/scene-version";

const MATERIAL: Material = {
  type: "principled",
  base_color: [0.8, 0.1, 0.1, 1],
  roughness: 0.5,
  metallic: 0,
  alpha: 1,
};

export function scene(): Scene {
  return {
    schema_version: SCENE_SCHEMA_VERSION,
    cell: {
      origin: [0, 0, 0],
      vectors: [
        [4, 0, 0],
        [0, 4, 0],
        [0, 0, 4],
      ],
    },
    origin: [0, 0, 0],
    display_box: {
      origin: [0, 0, 0],
      vectors: [
        [4, 0, 0],
        [0, 4, 0],
        [0, 0, 4],
      ],
    },
    made_up_box: null,
    source_comment: "",
    rules: { bonds: ["Fe-O", "Fe-O thin"], polyhedra: ["FeO6", "Fe O6"], clusters: [] },
    materials: { m: MATERIAL },
    points: [
      { key: "5@0,0,0", element: "Fe", position: [0, 0, 0], fractional: [0, 0, 0], ref: "5" },
      { key: "6@0,0,0", element: "O", position: [1, 0, 0], fractional: [0.25, 0, 0], ref: "6" },
      { key: "6@1,0,0", element: "O", position: [5, 0, 0], fractional: [1.25, 0, 0], ref: "6+1_0_0" },
      { key: "7@0,0,0", element: "O", position: [0, 1, 0], fractional: [0, 0.25, 0], ref: "7" },
    ],
    topologies: [
      { key: "t:5@0,0,0|0|0|0", kind: "hull", points: ["6@0,0,0", "6@1,0,0", "7@0,0,0"], faces: [] },
      { key: "t:5@0,0,0|1|0|0", kind: "hull", points: ["6@0,0,0"], faces: [] },
    ],
    atoms: [
      { key: "5@0,0,0", point: "5@0,0,0", radius: 0.5, material: "m" },
      { key: "6@0,0,0", point: "6@0,0,0", radius: 0.4, material: "m" },
      { key: "6@1,0,0", point: "6@1,0,0", radius: 0.4, material: "m" },
      { key: "7@0,0,0", point: "7@0,0,0", radius: 0.4, material: "m" },
    ],
    bonds: [
      {
        key: "5@0,0,0|6@0,0,0|0",
        entity: "5|6|0,0,0|0",
        points: ["5@0,0,0", "6@0,0,0"],
        rule: 0,
        radius: 0.1,
        line_style: "solid",
        material: "m",
      },
      {
        key: "5@0,0,0|6@1,0,0|0",
        entity: "5|6|1,0,0|0",
        points: ["5@0,0,0", "6@1,0,0"],
        rule: 0,
        radius: 0.1,
        line_style: "solid",
        material: "m",
      },
      {
        key: "5@0,0,0|6@0,0,0|1",
        entity: "5|6|0,0,0|1",
        points: ["5@0,0,0", "6@0,0,0"],
        rule: 1,
        radius: 0.05,
        line_style: "dashed",
        materials: ["m", "m"],
      },
    ],
    polyhedra: [
      {
        key: "5@0,0,0|0|0|0",
        entity: "5|0",
        name: "FeO6",
        center: "5@0,0,0",
        ligands: ["6@0,0,0", "6@1,0,0", "7@0,0,0"],
        rule: 0,
        topology: "t:5@0,0,0|0|0|0",
        mode: "topology_locked",
        material: "m",
      },
      {
        key: "5@0,0,0|1|0|0",
        entity: "5|1",
        name: "Fe O6",
        center: "5@0,0,0",
        ligands: ["6@0,0,0"],
        rule: 1,
        topology: "t:5@0,0,0|1|0|0",
        mode: "topology_adaptive",
        material: "m",
      },
    ],
    clusters: [],
    arrows: [],
  };
}
