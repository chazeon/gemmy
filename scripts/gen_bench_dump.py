"""A synthetic LAMMPS dump for the load benchmark (scripts/bench_load_memory.sh), the shape of a real AlOOH run.

8,192 atoms in 2,048 AlOOH units (types 1 Al, 2 O, 3 H, the types the benchmark's config names), 4,001 frames by
default, columns `id type xs ys zs` (scaled, wrapped, six significant digits) under a triclinic `BOX BOUNDS xy xz yz`
header, about 1.1 GB: the same counts, columns and size as the dump the benchmark was first measured on, so its stages
cost the same. Each unit has Al on a lattice site, one O 1.9 A from it along x, another along y, and an H 0.98 A from
the second O, so the config's O-H bond rule and Al-O polyhedron rule find their pairs; every frame moves each atom a
small thermal step from its site. Deterministic (fixed seed), so two machines make the same file.

    uv run python scripts/gen_bench_dump.py OUT [--frames N]
"""

import argparse
from pathlib import Path

import numpy as np

SPACING = 2.86  # A per lattice cell: the real run's volume per AlOOH unit
CELLS = (16, 16, 8)  # 2,048 units
AL_O = 1.9
O_H = 0.98
THERMAL = 0.05  # A, each atom's step from its site per frame


def unit_sites() -> tuple[np.ndarray, np.ndarray]:
    """Each atom's site (Cartesian, A) and type, in id order: the units' Al, then their O pairs, then their H."""
    grid = np.array([(i, j, k) for i in range(CELLS[0]) for j in range(CELLS[1]) for k in range(CELLS[2])], float)
    al = grid * SPACING
    o1 = al + [AL_O, 0, 0]
    o2 = al + [0, AL_O, 0]
    h = o2 + [0, 0, O_H]
    sites = np.concatenate([al, np.stack([o1, o2], axis=1).reshape(-1, 3), h])
    types = np.concatenate([np.full(len(al), 1), np.full(2 * len(al), 2), np.full(len(al), 3)])
    return sites, types


def write_dump(out: Path, frames: int) -> None:
    sites, types = unit_sites()
    box = np.array(CELLS, float) * SPACING
    ids = np.arange(1, len(sites) + 1)
    rng = np.random.default_rng(7)
    header_box = "".join(f"0.0000000000000000e+00 {length:.16e} 0.0000000000000000e+00\n" for length in box)
    with out.open("w") as f:
        for frame in range(frames):
            scaled = ((sites + rng.normal(0.0, THERMAL, sites.shape)) / box) % 1.0
            f.write(f"ITEM: TIMESTEP\n{2_000_000 + 500 * frame}\nITEM: NUMBER OF ATOMS\n{len(sites)}\n")
            f.write(f"ITEM: BOX BOUNDS xy xz yz pp pp pp\n{header_box}ITEM: ATOMS id type xs ys zs\n")
            rows = np.column_stack([ids, types, scaled])
            np.savetxt(f, rows, fmt=["%d", "%d", "%.6g", "%.6g", "%.6g"])


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("out", type=Path)
    parser.add_argument("--frames", type=int, default=4001)
    args = parser.parse_args()
    write_dump(args.out, args.frames)


if __name__ == "__main__":
    main()
