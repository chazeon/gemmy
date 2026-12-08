import { type Page } from "@playwright/test";

// Fe crosses the periodic seam and Ti keeps a ligand just past its nominal cutoff.
export const CHECKPOINT_FRAME = 138;
export const CHECKPOINT_FRAMES = CHECKPOINT_FRAME + 4;

function frame(after: boolean): string {
  const sites = (element: string, x: number, y: number, last: number) => [
    [element, x, y, 6],
    ["O", x, y + 2, 6],
    ["O", x, y - 2, 6],
    ["O", x, y, 8],
    ["O", x, y + (last === 4 ? 0 : 1.6), last],
  ];
  const atoms = [
    ...sites("Fe", after ? 10.2 : 9.8, 3.5, 4),
    ...sites("Ti", 5, 10.5, after ? 6 - Math.sqrt(2.36 ** 2 - 1.6 ** 2) : 4),
  ];
  return [
    "10",
    'Lattice="10 0 0 0 14 0 0 0 12" Properties=species:S:1:pos:R:3 pbc="T T T"',
    ...atoms.map((atom) => atom.join(" ")),
    "",
  ].join("\n");
}

export const CHECKPOINT_XYZ =
  frame(false).repeat(CHECKPOINT_FRAME) + frame(true).repeat(CHECKPOINT_FRAMES - CHECKPOINT_FRAME);

export const CHECKPOINT_CONFIG = `bonds = []
clusters = []

[cell]
whole_molecules = false

[motion]
keep_centered = false
hysteresis = 0.05
debounce = 3
window = 64

[[polyhedra]]
center = "Fe"
ligands = ["O"]
min = 1.5
max = 1.99
min_coordination = 4
image_centers = true

[[polyhedra]]
center = "Ti"
ligands = ["O"]
min = 1.5
max = 2.26
min_coordination = 4
image_centers = true
`;

export function watchPreview(page: Page) {
  const draws: unknown[] = [];
  const seeds: unknown[] = [];
  page.on("console", (message) => {
    const text = message.text();
    const checkpoint = "GEMMY_CHECKPOINT ";
    const trace = "GEMMY_FOCUS_EDIT ";
    if (text.startsWith(checkpoint)) seeds.push(JSON.parse(text.slice(checkpoint.length)));
    if (!text.startsWith(trace)) return;
    const phase = JSON.parse(text.slice(trace.length));
    if (phase.phase === "provisional-first-draw") draws.push(phase);
  });
  return { draws, seeds };
}
