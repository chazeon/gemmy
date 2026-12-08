// The selection readout (src/app/stage/readout.ts) on a small document: a benzene ring of six C_dna atoms, a ring cluster whose
// center is a computed centroid, a He-centered polyhedron over the same six atoms (He6), and a C_dna-O bond. The readout names
// each object by its species label, never by its element. The readout of the ring counts its six real members and no
// zero-length bond to the centroid; a ring atom's host is He, never the cluster's centroid. An entity the frame does not draw
// reads "not drawn" and keeps its title.
import { describe, expect, it } from "vitest";
import { describe as describeSelection, readout, readoutOf, readoutTitle } from "@/app/stage/readout";
import { type Point, type Scene } from "@/core/model/scene";
import { SCENE_SCHEMA_VERSION } from "@/core/model/scene-version";

const RING_RADIUS = 1.4; // angstroms: a C-C distance of a benzene ring
const MEMBERS = 6;
const BOX = {
  origin: [0, 0, 0] as [number, number, number],
  vectors: [
    [10, 0, 0],
    [0, 10, 0],
    [0, 0, 10],
  ] as never,
};

const atomKey = (atom: number) => `${atom}@0,0,0`;

function point(atom: number, label: string, element: string, position: [number, number, number]): Point {
  const fractional = position.map((x) => x / 10) as [number, number, number];
  return { key: atomKey(atom), element, label, position, fractional, ref: String(atom) };
}

function scene(): Scene {
  const ring = Array.from({ length: MEMBERS }, (_, k) => {
    const angle = (2 * Math.PI * k) / MEMBERS;
    return point(k, "C_dna", "C", [RING_RADIUS * Math.cos(angle), RING_RADIUS * Math.sin(angle), 0]);
  });
  const he = point(6, "He", "He", [0, 0, 0]);
  const oxygen = point(7, "O", "O", [RING_RADIUS + 1, 0, 0]);
  const members = ring.map((member) => member.key);
  const centroid = `c:0|${members.join("|")}`;
  const computed: Point = { key: centroid, element: "X", position: [0, 0, 0], fractional: [0, 0, 0], ref: "" };
  const material = "m";
  return {
    schema_version: SCENE_SCHEMA_VERSION,
    cell: BOX,
    origin: [0, 0, 0],
    display_box: BOX,
    made_up_box: null,
    source_comment: "",
    rules: { bonds: ["C_dna-O"], polyhedra: ["He6"], clusters: ["ring6"] },
    materials: { m: { type: "principled", base_color: [1, 0, 0, 1], roughness: 0.5, metallic: 0, alpha: 1 } },
    points: [...ring, he, oxygen, computed],
    topologies: [],
    atoms: [...ring, he, oxygen].map((p) => ({ key: p.key, point: p.key, radius: 0.5, material })),
    bonds: [
      {
        key: `${ring[0].key}|${oxygen.key}|0`,
        entity: "0|7|0,0,0|0",
        points: [ring[0].key, oxygen.key],
        rule: 0,
        radius: 0.1,
        line_style: "solid",
        material,
      },
    ],
    polyhedra: [
      {
        key: `${he.key}|0|0|0`,
        entity: "6|0",
        name: "He6",
        center: he.key,
        ligands: members,
        rule: 0,
        topology: `t:${he.key}|0|0|0`,
        mode: "topology_locked",
        material,
      },
    ],
    clusters: [
      {
        key: `0|${members.join("|")}`,
        entity: `0|${members.join("|")}`,
        members,
        centroid,
        rule: 0,
        topology: "t",
        material,
      },
    ],
    arrows: [],
  };
}

const doc = scene();
const fixed = (x: number) => x.toFixed(3);

describe("the selection readout of a document", () => {
  it("counts a cluster's six members and no centroid bond, around a centroid", () => {
    const ring = readoutOf(doc, { collection: "clusters", instance: doc.clusters[0].key });
    expect(ring).toMatchObject({
      kind: "polyhedron",
      name: "ring₆",
      center: "centroid at (0.0000, 0.0000, 0.0000)",
      delta: "0.00",
    });
    expect(ring).toMatchObject({ bonds: `6 × ${fixed(RING_RADIUS)}`, mean: fixed(RING_RADIUS) });
  });

  it("names a cluster whose rule has no name by its members' formula", () => {
    const unnamed = { ...doc, rules: { ...doc.rules, clusters: [null] } };
    const ring = readoutOf(unnamed, { collection: "clusters", instance: doc.clusters[0].key });
    expect(ring).toMatchObject({ kind: "polyhedron", name: "C_dna₆" });
  });

  it("names the atom a polyhedron is centered on, with its fractional position", () => {
    const he = readoutOf(doc, { collection: "polyhedra", instance: doc.polyhedra[0].key });
    expect(he).toMatchObject({ kind: "polyhedron", name: "He₆", center: "He at (0.0000, 0.0000, 0.0000)" });
    expect(he).toMatchObject({ bonds: `6 × ${fixed(RING_RADIUS)}` });
  });

  it("names an atom by its label, not its element, and gives it its real center as host", () => {
    const atom = readoutOf(doc, { collection: "atoms", instance: atomKey(0) });
    expect(atom).toMatchObject({ kind: "atom", label: "C_dna", ref: "0", host: "He", neighbors: fixed(RING_RADIUS) });
    expect(atom).not.toHaveProperty("element");
  });

  it("names a bond by its two labels, with the references of its ends", () => {
    const bond = readoutOf(doc, { collection: "bonds", instance: doc.bonds[0].key });
    expect(bond).toMatchObject({ kind: "bond", name: "C_dna–O bond", length: fixed(1) });
    if (bond.kind !== "bond") throw new Error("a bond readout");
    expect(bond.ends.map((end) => end.label)).toEqual(["C_dna", "O"]);
    expect(bond.ends.map((end) => end.ref)).toEqual(["0", "7"]);
  });
});

describe("the card of a selection the frame does not draw", () => {
  const found = { instance: doc.polyhedra[0].key };

  it("keeps the name it had while the entity is drawn, and says not drawn", () => {
    describeSelection({ collection: "polyhedra", entity: "6|poly-he6", found }, doc);
    expect(readoutTitle(readout.value)).toBe("He₆");
    describeSelection({ collection: "polyhedra", entity: "6|poly-he6", found: null }, doc);
    expect(readout.value).toEqual({ kind: "absent", name: "He₆" });
  });

  it("names an entity that was never drawn by its kind, and shows nothing for no selection", () => {
    describeSelection({ collection: "bonds", entity: "1|2|0,0,0|bond-9", found: null }, doc);
    expect(readout.value).toEqual({ kind: "absent", name: "Bond" });
    describeSelection(null, null);
    expect(readout.value).toEqual({ kind: "none" });
  });
});
