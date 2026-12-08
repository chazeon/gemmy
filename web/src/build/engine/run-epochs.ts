import { type Triangle } from "@/build/rules/canonical-faces";
import { hullFacesOf } from "@/build/rules/hull";
import { withBackFaces } from "@/build/rules/polyhedra";
import { type Vec3 } from "@/core/model/ids";
import { imageKey } from "./keys";
import { type Run } from "./types";

// A ligand of a center: its atom and its shift S, the ligand's image relative to the center's (the link key's S).
export interface Ligand {
  atom: number;
  shift: Vec3;
  // The stream's original link id. The settled oracle's ligands have no machine binding.
  machine?: number;
}

// One hull occurrence: the ligand and face identities, its span, and the geometry indexed by its ligand order.
export interface Occurrence {
  epoch: string;
  hull: string;
  run: Run;
  ligands: Ligand[];
  faces: Triangle[];
}

export function hullOccurrence(ligands: Ligand[], { run, faces }: Hull, perFrame: boolean): Occurrence {
  if (perFrame) return { epoch: "0", hull: "0", run, ligands, faces };
  const ordered = faces.map(rotateFace).sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  return {
    epoch: setKey(ligands),
    hull: ordered.map((face) => face.join(",")).join(";"),
    run,
    ligands,
    faces: ordered,
  };
}

function rotateFace([a, b, c]: Triangle): Triangle {
  if (a < b && a < c) return [a, b, c];
  return b < c ? [b, c, a] : [c, a, b];
}

export interface Hull {
  run: Run;
  faces: Triangle[];
}

export function compareLigands(a: Ligand, b: Ligand): number {
  return a.atom - b.atom || a.shift[0] - b.shift[0] || a.shift[1] - b.shift[1] || a.shift[2] - b.shift[2];
}

export function setKey(set: readonly Ligand[]): string {
  return set.map((ligand) => imageKey({ atom: ligand.atom, n: ligand.shift })).join(";");
}

// The ligands' positions relative to the center on one frame (its fractions and lattice): the same at every copy of the center.
export function ligandPointsOf(
  ligands: readonly Ligand[],
  center: number,
  frame: { fractions: Float64Array; lattice: Float64Array },
): Vec3[] {
  const { fractions, lattice } = frame;
  return ligands.map((ligand): Vec3 => {
    const a = 3 * ligand.atom;
    const c = 3 * center;
    const x = fractions[a] + ligand.shift[0] - fractions[c];
    const y = fractions[a + 1] + ligand.shift[1] - fractions[c + 1];
    const z = fractions[a + 2] + ligand.shift[2] - fractions[c + 2];
    return [
      0 + x * lattice[0] + y * lattice[3] + z * lattice[6],
      0 + x * lattice[1] + y * lattice[4] + z * lattice[7],
      0 + x * lattice[2] + y * lattice[5] + z * lattice[8],
    ];
  });
}

// Classify and build the frame's hull once. A planar polygon carries the opposite winding, too.
export function frameHull(points: Vec3[]): ReturnType<typeof hullFacesOf> {
  const { faces, kind } = hullFacesOf(points);
  return { kind, faces: kind === "plane" ? withBackFaces(faces) : faces };
}
