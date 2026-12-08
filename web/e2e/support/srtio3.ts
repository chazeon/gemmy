// A synthetic SrTiO3 trajectory for the moving-quality tests (moving-quality.spec.ts): an extended XYZ file of a supercell
// of n x n x n cubic cells, five atoms each (Sr, Ti and three O), with a thermal random walk wrapped into the cell, as MD
// output is. The method of the old Python generator (tests/test_browser_scrub.py and tests/test_browser_camera_quality.py,
// deleted, git history), with a seeded generator in place of Python's random.
// The large one (16 cells: 20,480 atoms, 20 frames, a file of about 12 MB) is slow to draw in headless Chrome: its full frames
// take over 16 ms. The small one (8 cells: 2,560 atoms) is for the tests that tell the stage the structure is slow instead.

export const LARGE_CELLS = 16;
export const SMALL_CELLS = 8;
export const FRAMES = 20;
const LATTICE_A = 3.9;
const STEP_A = 0.02;

// mulberry32: a small seeded generator in [0, 1).
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A Gaussian sample by the Box-Muller transform.
function gaussian(uniform: () => number): number {
  let u = 0;
  while (u === 0) u = uniform();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * uniform());
}

// The file's text. Each frame moves every atom by a Gaussian step per axis, from the last frame's place.
export function srtio3Extxyz(seed: number, cellsPerSide: number): string {
  const uniform = seeded(seed);
  const edge = LATTICE_A * cellsPerSide;
  const sites: [string, [number, number, number][]][] = [
    ["Sr", [[0, 0, 0]]],
    ["Ti", [[0.5, 0.5, 0.5]]],
    [
      "O",
      [
        [0.5, 0.5, 0],
        [0.5, 0, 0.5],
        [0, 0.5, 0.5],
      ],
    ],
  ];
  const species: string[] = [];
  const position: number[][] = [];
  for (const [element, offsets] of sites) {
    for (const offset of offsets) {
      for (let i = 0; i < cellsPerSide; i++) {
        for (let j = 0; j < cellsPerSide; j++) {
          for (let k = 0; k < cellsPerSide; k++) {
            position.push([(i + offset[0]) * LATTICE_A, (j + offset[1]) * LATTICE_A, (k + offset[2]) * LATTICE_A]);
            species.push(element);
          }
        }
      }
    }
  }
  const header = `Lattice="${edge} 0 0 0 ${edge} 0 0 0 ${edge}" Properties=species:S:1:pos:R:3 pbc="T T T"`;
  const wrap = (x: number): string => (((x % edge) + edge) % edge).toFixed(3);
  const frames: string[] = [];
  for (let frame = 0; frame < FRAMES; frame++) {
    for (const atom of position) {
      for (let axis = 0; axis < 3; axis++) atom[axis] += gaussian(uniform) * STEP_A;
    }
    const rows = position.map((atom, index) => `${species[index]} ${wrap(atom[0])} ${wrap(atom[1])} ${wrap(atom[2])}`);
    frames.push(`${position.length}\n${header}\n${rows.join("\n")}\n`);
  }
  return frames.join("");
}
