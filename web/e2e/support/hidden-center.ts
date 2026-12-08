// A trajectory whose O atoms are drawn only as ligands of a polyhedron around a hidden Fe (the parked case of the 4c map): a 6 A cell
// that is not periodic, the window a in [0, 1], and an Fe that is not drawn. The four O sit 1.5 A beyond the Fe along x and
// 1 A off it along y and z, so they are outside the window and drawn only through the polyhedron. Whole molecules are off.
// The Fe spends seven frames beyond the window before returning. This exceeds the R53 gap-fill limit, including after
// the retune test sets the debounce to seven frames.
const FE_X = [5.4, ...Array<number>(7).fill(7.2), 5.4];
export const HIDDEN_CENTER_FRAMES = FE_X.length;

function frame(x: number): string {
  const rows = [
    ["Fe", x, 3, 3],
    ["O", x + 1.5, 4, 4],
    ["O", x + 1.5, 4, 2],
    ["O", x + 1.5, 2, 4],
    ["O", x + 1.5, 2, 2],
  ].map(([element, ...position]) => `${element} ${position.map((value) => Number(value).toFixed(6)).join(" ")}`);
  const header = 'Lattice="6 0 0 0 6 0 0 0 6" Properties=species:S:1:pos:R:3 pbc="F F F"';
  return `${[String(rows.length), header, ...rows].join("\n")}\n`;
}

export const HIDDEN_CENTER_XYZ = FE_X.map(frame).join("");

export const HIDDEN_CENTER_CONFIG = `[cell]
periodic = [false, false, false]
whole_molecules = false

[cell.box]
a = [0.0, 1.0]

[motion]
keep_centered = false

[elements.Fe]
visible = false

[[polyhedra]]
center = "Fe"
ligands = ["O"]
min = 1.8
max = 2.4
min_coordination = 4
max_coordination = 6
topology_mode = "topology_locked"
material = "polyhedron"
`;
