"""Write a synthetic extended-XYZ trajectory for timing motion playback (docs/plans/motion.md §5.4).

The cell is the public stishovite example (SiO2), repeated to the supercell whose atom count is nearest --atoms. Frame 0
is the ideal lattice; every later frame adds one Gaussian step to each atom's walk. Each frame is wrapped back into the
cell, as MD output is. Nothing here is research data: the structure is public and the walk is seeded.
"""

import argparse
from pathlib import Path

import numpy as np
from ase import Atoms
from ase.io import read, write

REPO = Path(__file__).resolve().parents[1]
SEED_CELL = REPO / "examples" / "stishovite" / "POSCAR"
DEFAULT_STEP = 0.02  # Angstrom, the standard deviation of each atom's displacement per frame
DEFAULT_SEED = 0
DEFAULT_FRAMES = 500
MAX_REPEATS = 60  # the largest repeat along each of the first two axes that the supercell search tries


def supercell_repeats(atoms_per_cell: int, target: int) -> tuple[int, int, int]:
    """The repeat (nx, ny, nz) whose atom count is nearest the target.

    For each (nx, ny) the best nz is the rounded quotient target / (atoms_per_cell * nx * ny), clamped to at least 1: it
    is the nearest whole number of layers, so no other nz gets closer. Only nx and ny are searched. 60 per in-plane axis
    gives 3600 candidate pairs, far more than the handful of cells that set the error, so a larger bound would not
    change the answer for the sizes benchmarked here (up to 50000 atoms).
    """
    best: tuple[int, int, int] = (1, 1, 1)
    best_error = abs(atoms_per_cell - target)
    for nx in range(1, MAX_REPEATS + 1):
        for ny in range(1, MAX_REPEATS + 1):
            nz = max(1, round(target / (atoms_per_cell * nx * ny)))
            error = abs(atoms_per_cell * nx * ny * nz - target)
            if error < best_error:
                best, best_error = (nx, ny, nz), error
    return best


def write_frame(out: Path, atoms: Atoms, positions: np.ndarray, append: bool) -> None:
    """Set the positions, wrap them into the cell and append the frame to out."""
    atoms.set_positions(positions)
    atoms.wrap()
    write(out, atoms, format="extxyz", append=append)


def make_trajectory(out: Path, atoms_target: int, frames: int, step: float, seed: int) -> int:
    """Write the trajectory to out; returns the atom count."""
    cell = read(SEED_CELL)
    nx, ny, nz = supercell_repeats(len(cell), atoms_target)
    atoms = cell.repeat((nx, ny, nz))
    atoms.pbc = True  # one working copy, reused for every frame: no per-frame copy of the supercell
    lattice = atoms.get_positions()
    rng = np.random.default_rng(seed)
    walk = np.zeros_like(lattice)
    out.parent.mkdir(parents=True, exist_ok=True)
    write_frame(out, atoms, lattice + walk, append=False)
    for _ in range(1, frames):
        walk += rng.normal(0.0, step, size=walk.shape)
        write_frame(out, atoms, lattice + walk, append=True)
    return len(atoms)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("out", type=Path, help="the .xyz file to write (required; the repo is never written)")
    parser.add_argument("--atoms", type=int, required=True, help="target atom count; the nearest supercell is used")
    parser.add_argument("--frames", type=int, default=DEFAULT_FRAMES, help="number of frames")
    parser.add_argument("--step", type=float, default=DEFAULT_STEP, help="random-walk step per frame, in Angstrom")
    parser.add_argument("--seed", type=int, default=DEFAULT_SEED, help="random seed")
    args = parser.parse_args()
    count = make_trajectory(args.out, args.atoms, args.frames, args.step, args.seed)
    print(f"wrote {args.frames} frames of {count} atoms to {args.out}")


if __name__ == "__main__":
    main()
