import { parseSceneConfig, type SceneConfig } from "@/build/config/config";
import { setElementStyleVisible } from "@/build/config/config-edit-element-styles";

export const FRAMES = Number(process.env.EDIT_REPLAY_FRAMES ?? 200);
const TUNING = { hysteresis: 0.2, debounce: 2 };
// The frame the page shows while it edits.
export const SHOWN = 5;

// An Al with six O (at 1.85 to 2.35 A along +x +y +z -x -y -z) and two H on the 111 diagonal at 1.67 A, drifting together in a 10 A cell.
// Both rules see something at every frame, and the window 1.8-2.4 holds six O where 1.8-2.2 holds four.
export function dumpText(frameCount: number, hydrogenOffset: (frame: number) => number = () => 0.964): string {
  const cell = 10;
  const dirs = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
    [-1, 0, 0],
    [0, -1, 0],
    [0, 0, -1],
  ];
  const frames: string[] = [];
  for (let t = 0; t < frameCount; t++) {
    const base = [5 + 0.01 * t, 5, 5];
    const rows: [number, number, number[]][] = [[1, 1, [0, 0, 0]]];
    for (const [i, d] of dirs.entries()) rows.push([2 + i, 2, d.map((x) => x * (1.85 + 0.1 * i))]);
    const h = hydrogenOffset(t);
    rows.push([8, 3, [h, h, h]], [9, 3, [-h, -h, -h]]);
    const atoms = rows
      .map(([id, type, offset]) => `${id} ${type} ${offset.map((x, k) => (base[k] + x) / cell).join(" ")}`)
      .join("\n");
    frames.push(
      `ITEM: TIMESTEP\n${t}\nITEM: NUMBER OF ATOMS\n9\nITEM: BOX BOUNDS pp pp pp\n0.0 10.0\n0.0 10.0\n0.0 10.0\nITEM: ATOMS id type xs ys zs\n${atoms}\n`,
    );
  }
  return frames.join("");
}

export function configWith(bond: Record<string, unknown> = {}, polyhedron: Record<string, unknown> = {}): SceneConfig {
  return parseSceneConfig({
    cells: { whole_molecules: false },
    motion: { hysteresis: TUNING.hysteresis, debounce: TUNING.debounce },
    bonds: [{ a: "Al", b: "H", match: "elements", min_distance: 0, max_distance: 2, ...bond }],
    polyhedra: [
      {
        name: "AlO6",
        center: "Al",
        ligands: ["O"],
        min_distance: 1.8,
        max_distance: 2.4,
        min_coordination: 4,
        max_coordination: 6,
        topology_mode: "topology_locked",
        ...polyhedron,
      },
    ],
  });
}

export const BASE = configWith();
export const HIDDEN = configWith({ visible: false });
export const HIDDEN_SOLID = configWith({}, { visible: false });
export const HIDDEN_CENTER = setElementStyleVisible(BASE, "Al", false);
export const WINDOW = configWith({}, { max_distance: 2.2 });
export const PAINTED = configWith({ color: [0.1, 0.8, 0.1] });
export const RETUNED: SceneConfig = { ...BASE, motion: { ...BASE.motion, debounce: 4 } };
