// Test-only: the synthetic trajectory texts the trajectory tests share, built inline so each expected value can be worked
// out from the text beside it. (The same builders stay in tests/trajectory_text.py for the pytest files that still run.)

export const AXES = 3;
export const LATTICE_4A = "4 0 0 0 4 0 0 0 4";
export const LATTICE_5A = "5 0 0 0 5 0 0 0 5";
export const DUMP_BOX = "0.0 4.0\n0.0 4.0\n0.0 4.0";
export const EXTXYZ_OPTIONS = { fileName: "traj.xyz" };
export const DUMP_OPTIONS = { fileName: "traj.dump", configTypes: { "1": "Fe1", "2": "O1" } };

export function cartesianOf(fractional: number[], lattice: number[][]): number[] {
  return [0, 1, 2].map((axis) => [0, 1, 2].reduce((sum, row) => sum + fractional[row] * lattice[row][axis], 0));
}

// One extended XYZ frame whose atoms are given in fractional coordinates; the file holds them as Cartesian (Å).
export function extxyzFractional(lattice: number[][], pbc: boolean[], atoms: [string, number[]][]): string {
  const cell = lattice
    .flat()
    .map((x) => x.toFixed(12))
    .join(" ");
  const flags = pbc.map((periodic) => (periodic ? "T" : "F")).join(" ");
  const rows = atoms.map(([element, fractional]) => {
    const [x, y, z] = cartesianOf(fractional, lattice);
    return `${element} ${x.toFixed(12)} ${y.toFixed(12)} ${z.toFixed(12)}`;
  });
  const header = `Lattice="${cell}" Properties=species:S:1:pos:R:3 pbc="${flags}"`;
  return `${[String(atoms.length), header, ...rows].join("\n")}\n`;
}

// One extended XYZ frame; the positions are Cartesian (Å).
export function extxyzCartesian(lattice: string, pbc: string, rows: [string, number, number, number][]): string {
  const body = rows.map(([element, x, y, z]) => `${element} ${x} ${y} ${z}`).join("\n");
  return `${rows.length}\nLattice=${lattice} Properties=species:S:1:pos:R:3 pbc="${pbc}"\n${body}\n`;
}

// One LAMMPS dump frame with scaled columns; each row is (id, type, xs, ys, zs).
export function dumpFrame(timestep: number, rows: [number, number, number, number, number][]): string {
  const atoms = rows.map(([i, t, x, y, z]) => `${i} ${t} ${x} ${y} ${z}`).join("\n");
  return (
    `ITEM: TIMESTEP\n${timestep}\nITEM: NUMBER OF ATOMS\n${rows.length}\n` +
    `ITEM: BOX BOUNDS pp pp pp\n${DUMP_BOX}\nITEM: ATOMS id type xs ys zs\n${atoms}\n`
  );
}

// An Fe atom crosses the x = 1 face. Its raw fractional x is 0.95, 0.05, 0.10 (the file wraps it). Unwrapped: frame 2 is
// 0.95 + minimum_image(0.05 - 0.95) = 0.95 + 0.10 = 1.05, and frame 3 is 1.05 + minimum_image(0.10 - 0.05) = 1.10.
// The O atom stays at 0.5 in every axis. An extended XYZ frame has no timestep (R18), so each is null.
export const EXTXYZ_CROSSING = [
  extxyzCartesian(`"${LATTICE_4A}"`, "T T T", [
    ["Fe", 3.8, 2.0, 2.0],
    ["O", 2.0, 2.0, 2.0],
  ]),
  extxyzCartesian(`"${LATTICE_4A}"`, "T T T", [
    ["Fe", 0.2, 2.0, 2.0],
    ["O", 2.0, 2.0, 2.0],
  ]),
  extxyzCartesian(`"${LATTICE_4A}"`, "T T T", [
    ["Fe", 0.4, 2.0, 2.0],
    ["O", 2.0, 2.0, 2.0],
  ]),
].join("");

// Three frames of one Fe (id 1) and two O (ids 2 and 3). Frame 2 lists its rows shuffled (3, 1, 2). Fe crosses the face
// (raw x 0.90, 0.05, 0.10): unwrapped 0.90, 1.05, 1.10. id 3 moves 0.75, 0.80, 0.85; id 2 stays at 0.25. The timesteps
// are the ITEM: TIMESTEP values 100, 200, 300. The atoms come out in id order, so atom i is the same atom in every frame
// (the reader sorts by id; a shuffled frame would otherwise fail R16 or move the wrong atom).
export const DUMP_SHUFFLED = [
  dumpFrame(100, [
    [1, 1, 0.9, 0.5, 0.5],
    [2, 2, 0.25, 0.25, 0.25],
    [3, 2, 0.75, 0.75, 0.75],
  ]),
  dumpFrame(200, [
    [3, 2, 0.8, 0.75, 0.75],
    [1, 1, 0.05, 0.5, 0.5],
    [2, 2, 0.25, 0.25, 0.25],
  ]),
  dumpFrame(300, [
    [1, 1, 0.1, 0.5, 0.5],
    [2, 2, 0.25, 0.25, 0.25],
    [3, 2, 0.85, 0.75, 0.75],
  ]),
].join("");
