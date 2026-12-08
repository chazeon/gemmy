# Geometry fixtures (transition 0d)

Language-neutral acceptance cases for the data model's reading and geometry (`docs/plans/data-model-end-state.md`
§1.1, §3; transition 0d). `tests/always/test_geometry_fixtures.py` checks fixture layout and schema.
`web/test/structure/normalize-geometry.test.ts` checks the `read` expectations against the TypeScript decoder and
normalizer. The `compile` sections record phase-4 acceptance expectations.

Each case is a directory:
- `input.*`: the structure or trajectory file (POSCAR, LAMMPS dump, extended XYZ or XYZ), synthetic.
- `config.json`: the config the case records its choices in. The window fixtures use legacy `x`, `y`, `z` keys in
  `cells.box`; the current compile config uses `a`, `b`, `c`.
- `expected.json`: `{"read": {...}, "compile": {...}}`, either part optional, plus `"describes"` (the end-state
  sections).

`read` (phase 1), per frame in file order:
- `fractions`: per atom `[fx, fy, fz]`, the stored fraction (in [0, 1) on periodic axes; unwrapped on open axes).
- `image_flags`: per atom `[ix, iy, iz]` (0 on open axes).
- `cells` (optional): per frame `{"origin": [x, y, z], "lattice": [[...], [...], [...]]}` in Å.
- `unwrapped`: per atom `fractions + image_flags`; given for readability, implied by the other two.
- `notes` (optional): the read's notes, `{"kind": "far-atom", "frame": f, "atom": a}` (0-based frame and canonical atom), in
  file order.
- once per case: `cell_kind` (`"file"` or `"made-up"`), `periodic` (the resolved triple) and, for a made-up box,
  `made_up_box`: `{"origin": [...], "lattice": [[...], [...], [...]]}` in Å.

`compile` (phase 4), per frame:
- `images`: the atom images `{"atom": a, "shift": [nx, ny, nz], "origin": "placed" | "pulled"}`, sorted by atom then
  shift. For atoms placed alone a case may write `{"atom": a, "x": [...], "y": [...], "z": [...], "origin": "placed"}`,
  meaning every shift in the product of the three lists.
- `groups` (optional): the placement groups, `{"id": ["molecule", m] | ["fragment", m, lowest] | ["atom", a],
  "members": [...]}`.
- once per case: `molecules` (`{"members": [...], "offsets": [[...], ...]}` per molecule, offsets in whole cells from the
  lowest member, E§3.4), `infinite` (atoms in an infinite component), `bond_shifts` (`{"a", "b", "shift"}`: `S_AB` on
  the unwrapped basis, E§3.6), `hulls` (per frame, the hull occurrence of each polyhedron).

Fractions compare within 1e-6 (they pass through Float32); integers exactly.

All cells are cubic, 10 Å (`a = b = c = 10`, origin 0) and periodic on every axis unless the case says otherwise. Atoms
placed alone are argon (no bond window reaches 3 Å); bonded atoms are carbon with an explicit rule `C-C` from 1.3 to
1.5 Å. Motion cases set `"motion": {"hysteresis": 0, "debounce": 0}` so expectations are frame by frame.

## Cases

### `window-0-1`: images in the unit window (E§3.5, edges)

POSCAR, 4 Ar: atom 0 at (0, 0, 0), a corner; atom 1 at (0, 0, 0.5), an edge; atom 2 at (0, 0.5, 0.5), a face; atom 3 at
(0.5, 0.5, 0.5). Config: periodic, no box (so [0, 1] on every axis). Compile, one frame, product form:
- atom 0: x [0, 1], y [0, 1], z [0, 1] (8)
- atom 1: x [0, 1], y [0, 1], z [0] (4)
- atom 2: x [0, 1], y [0], z [0] (2)
- atom 3: x [0], y [0], z [0] (1)

### `window-0-2`: a two-cell window (E§3.5, edges)

The same POSCAR; the fixture's `cells.box = {"x": [0, 2], "y": [0, 2], "z": [0, 2]}` (current config: `{"a": [0, 2], "b": [0, 2], "c": [0, 2]}`). Compile:
- atom 0: x, y, z all [0, 1, 2] (27)
- atom 1: x [0, 1, 2], y [0, 1, 2], z [0, 1] (18)
- atom 2: x [0, 1, 2], y [0, 1], z [0, 1] (12)
- atom 3: x [0, 1], y [0, 1], z [0, 1] (8)

### `window-0-1.5`: a non-integer window, inclusive at its edge (E§3.5)

POSCAR, cubic 12 Å, 4 Ar at x = 0, 0.25, 0.5, 0.75 (y = z = 0.5). The fixture's `cells.box = {"x": [0, 1.5]}` (current config: `{"a": [0, 1.5]}`). Compile, y and z
[0] for every atom:
- atom 0 (x 0): x [0, 1]
- atom 1 (x 0.25): x [0, 1]
- atom 2 (x 0.5): x [0, 1] (1.5 is inside: the window is inclusive, with `eps`)
- atom 3 (x 0.75): x [0]

### `window-shifted`: a window below zero (E§3.5)

The `window-0-1.5` POSCAR; the fixture's `cells.box = {"x": [-0.5, 0.5]}` (current config: `{"a": [-0.5, 0.5]}`). Compile, y and z [0]:
- atom 0 (x 0): x [0]
- atom 1 (x 0.25): x [0]
- atom 2 (x 0.5): x [-1, 0] (at -0.5 and 0.5, both edges)
- atom 3 (x 0.75): x [-1]

### `molecule-across-face`: a molecule split on frame 1 (E§3.4, member offsets)

POSCAR, 2 C: atom 0 at (0.92, 0.5, 0.5), atom 1 at (0.06, 0.5, 0.5): 1.4 Å apart across the x face. Config: the C-C rule,
`cells.whole_molecules = true`. Read: fractions as given, flags 0. Compile:
- `bond_shifts`: `{"a": 0, "b": 1, "shift": [1, 0, 0]}` (the search's S = +1, both flags 0)
- `molecules`: members [0, 1], offsets [[0, 0, 0], [1, 0, 0]]
- the center is (0.92 + 1.06) / 2 = 0.99 on x, inside [0, 1), so the molecule's shift is 0
- `images`: atom 0 shift [0, 0, 0] placed; atom 1 shift [1, 0, 0] placed (drawn at 1.06). No pulled image: each bond end
  is already placed.

### `periodic-chain`: an infinite component (E§3.4, winding)

POSCAR with a = 2.8 Å, b = c = 10 Å, 2 C at x = 0.25 and 0.75 (y = z = 0.5): bonded at 1.4 Å inside the cell and across
the x face. The loop's total shift is +1, so the component is infinite. Config: the C-C rule (`complete: "ends"`),
`cells.whole_molecules = true`. Compile:
- `infinite`: [0, 1]; `molecules`: []
- `bond_shifts`: `{"a": 0, "b": 1, "shift": [0, 0, 0]}` and `{"a": 0, "b": 1, "shift": [-1, 0, 0]}` (canonical: the
  smaller atom first, E§5.2)
- `images`: atom 0 [0, 0, 0] placed; atom 0 [1, 0, 0] pulled (from atom 1, drawn at 1.25); atom 1 [-1, 0, 0] pulled (from
  atom 0, drawn at -0.25); atom 1 [0, 0, 0] placed. Pulled images pull nothing further (one hop).

### `dissociation`: a molecule that comes apart (E§3.4, fragments)

LAMMPS dump (`ITEM: ATOMS id element x y z`, box 0 10 on every axis, `pp pp pp`), 4 frames, 2 C. Frames 1-2: x = 4.0 and
5.4 (bonded, 1.4 Å). Frames 3-4: x = 4.0 and 7.0 (3.0 Å, broken). y = z = 5. Config: the C-C rule,
`cells.whole_molecules = true`, `motion: {hysteresis: 0, debounce: 0}`. Compile, `groups` per frame:
- frames 1-2: `{"id": ["molecule", 0], "members": [0, 1]}`
- frames 3-4: `{"id": ["fragment", 0, 0], "members": [0]}` and `{"id": ["fragment", 0, 1], "members": [1]}`
- `images`: on every frame, atom 0 and atom 1 at shift [0, 0, 0], placed.

### `unwrapped-input`: unwrapped positions taken as given (E§3.2; behavior change 2)

LAMMPS dump `ITEM: ATOMS id element xu yu zu`, box 0 10, 3 frames, 1 Ar at xu = 9, 15, 21 (y = z = 5): steps of 6 Å, more
than half a cell, which wrapped reconstruction would fold. Read:
- unwrapped x 0.9, 1.5, 2.1; fractions x 0.9, 0.5, 0.1; flags x 0, 1, 2 (y, z: 0.5 and 0).

### `image-flags`: wrapped positions with flags (E§3.2)

LAMMPS dump `ITEM: ATOMS id element x y z ix iy iz`, box 0 10, 3 frames, 1 Ar: (x, ix) = (9, 0), (3, 1), (7, 1). Read:
- unwrapped x 0.9, 1.3, 1.7; fractions x 0.9, 0.3, 0.7; flags x 0, 1, 1.

### `column-switch`: exact anchors around a wrapped span (E§3.2)

LAMMPS dump, 4 frames, 1 Ar, box 0 10. Frames 1-2 `id element xu yu zu` with xu = 9, 11. Frame 3 `id element x y z` with
x = 3 (wrapped only). Frame 4 `id element xu yu zu` with xu = 15. Frame 3 is reconstructed from frame 2 (1.1) by the
minimum image: 0.3 + 1 = 1.3. Read:
- unwrapped x 0.9, 1.1, 1.3, 1.5; fractions x 0.9, 0.1, 0.3, 0.5; flags x 0, 1, 1, 1.

### `changing-cell`: NPT (E§3.1)

LAMMPS dump `ITEM: ATOMS id element xs ys zs`, 3 frames, 1 Ar at xs = ys = zs = 0.5. The box changes per frame, every
axis alike: bounds 0 10 on frame 1, 0 11 on frame 2, 0 12 on frame 3. Read: fractions 0.5 on every frame, flags 0;
`cells` 10, 11 and 12 Å (so the Cartesian position is 5, 5.5, 6 Å).

### `slab-skew`: a tilted cell, periodic in plane, open along z (E§3.1)

Extended XYZ, one frame, `Lattice="10 0 0 5 8.660254 0 0 0 10" pbc="T T F"`, 3 Ar (Cartesian, Å):
- atom 0 (5, 4.330127, 13): fractions (0.25, 0.5, 1.3), flags 0 (z open: unwrapped, not wrapped)
- atom 1 (12, 4.330127, 5): fractions (0.95, 0.5, 0.5), flags 0
- atom 2 (-1, 4.330127, 5): unwrapped (-0.35, 0.5, 0.5), so fractions (0.65, 0.5, 0.5), flags (-1, 0, 0) (frame 1 as read)
Read: `periodic` [true, true, false], `cell_kind` "file".

### `no-cell-walk`: a cell-less run leaving its made-up box (E§3.1, §1.1)

Plain XYZ, 2 frames, 2 Ar. Frame 1: (0, 0, 0) and (4, 0, 0). Frame 2: (0, 0, 0) and (10, 0, 0). The made-up box is frame 1's
extent plus 2 Å on every side, for every frame: origin (-2, -2, -2), lattice diag(8, 4, 4). Read: `cell_kind` "made-up",
`periodic` [false, false, false];
- frame 1: fractions (0.25, 0.5, 0.5) and (0.75, 0.5, 0.5)
- frame 2: (0.25, 0.5, 0.5) and (1.5, 0.5, 0.5) (open: never wrapped); flags 0.

### `large-opposite-flags`: image flags far apart (E§3.2, §3.6; the Int32 range)

LAMMPS dump `ITEM: ATOMS id element x y z ix iy iz`, box 0 10, one frame, 2 C: atom 0 x = 9.3, ix = 1000000; atom 1
x = 0.7, ix = -1000000 (y = z = 5, other flags 0). Config: the C-C rule. Read: fractions x 0.93 and 0.07, flags x 1000000
and -1000000 (unwrapped 1000000.93 and -999999.93). Compile: `bond_shifts` `{"a": 0, "b": 1, "shift": [2000001, 0, 0]}`
(S = +1 from the search, plus 1000000 - (-1000000)).

### `config-opened-axis`: a periodic source axis opened by the config (E§3.2, exact position first)

LAMMPS dump `ITEM: ATOMS id element x y z ix iy iz`, box 0 10, `pp pp pp`, one frame, 1 Ar at (5, 5, 3) with flags
(0, 0, 2). Config `cells.periodic = [true, true, false]`. The exact source z is 3 + 2 × 10 = 23 Å; z is open, so it is
stored unwrapped. Read: `periodic` [true, true, false]; fractions (0.5, 0.5, 2.3), flags (0, 0, 0).

### `hull-change`: a new hull within one ligand set (E§4.2, polyhedron topology)

LAMMPS dump `ITEM: ATOMS id element x y z`, box 0 10, 2 frames, 1 Fe at (5, 5, 5) with 6 O at ±2 Å along each axis. In
frame 2 the +z ligand moves to (5 + 1.4142, 5 + 1.4142, 5), still 2 Å from Fe, between the +x and +y ligands: the
ligand set is unchanged and frame 1's faces around +z are no longer valid. Config: a polyhedron rule Fe with O ligands
(1.6 to 2.4 Å, `topology_mode: "topology_adaptive"`), `motion: {hysteresis: 0, debounce: 0}`. Compile: one epoch over
both frames; `hulls` per frame: [0] then [1] (a new hull occurrence in frame 2). With `topology_locked` it would stay
[0], [0] (phase 4 adds that variant as its own test).

### `box-flip`: a tilted box that LAMMPS flips mid-run (E§3.2, unwrapping across a cell change)

LAMMPS dump `ITEM: BOX BOUNDS xy xz yz pp pp pp` with `ITEM: ATOMS id element xs ys zs`, 2 frames, 1 Ar that does not
move. a = (10, 0, 0), c = (0, 0, 10). Frame 1: b = (4.9, 10, 0) (xy = 4.9). Frame 2: b = (-5.1, 10, 0) (xy = -5.1: LAMMPS
flipped the tilt by -a; the lattice is the same). Write the BOX BOUNDS as LAMMPS does for a tilted box (the x bounds are
the bounding box: `xlo + min(0, xy)` and `xhi + max(0, xy)`, R1). The atom sits at Cartesian (5.43, 7, 5) in both frames:
scaled (0.2, 0.7, 0.5) in frame 1 and (0.9, 0.7, 0.5) in frame 2. A minimum-image step on the scaled x (+0.7, so -0.3)
would move it by a whole cell; the read must not. Read:
- frame 1: fractions (0.2, 0.7, 0.5), flags 0
- frame 2: fractions (0.9, 0.7, 0.5), flags 0 (the same Cartesian position)
- `cells`: the two lattices above, origin 0

### `rule-only-bond`: a pair only a config rule bonds, in a sparse trajectory (E§3.2, §3.4)

LAMMPS dump `ITEM: ATOMS id element x y z`, box 0 10, 2 frames, 2 Ar (no default bond window reaches 3 Å). Config: a
bond rule `{"a": "Ar", "b": "Ar", "min": 2.5, "max": 4.0}`, `cells.whole_molecules = true`. Frame 1: x = 1.0 and 4.0.
Frame 2: x = 5.6 and 9.2 (steps of 4.6 and 5.2 Å: sparse frames). y = z = 5. Unwrapped one atom at a time, the second
atom's step is taken as -4.8 and the bonded pair tears (6.4 Å apart). The read walks the pair as one molecule (its
center steps by 4.9 Å), so it stays bonded. Read:
- frame 1: fractions x 0.1 and 0.4, flags 0
- frame 2: fractions x 0.56 and 0.92, flags 0 (unwrapped 0.56 and 0.92)
Compile: `molecules`: members [0, 1], offsets [[0, 0, 0], [0, 0, 0]]; one bond on both frames.

### `far-atom-late`: an atom that is far only on a later frame (R28; behavior change 3)

LAMMPS dump (`ITEM: BOX BOUNDS pp pp ff`, box 0 10, so z is open), 4 frames, 3 C: atom 0 at (4, 5, 5), atom 1 at
(5.4, 5, 5), atom 2 at (2.6, 5, 5), each 1.4 Å from atom 0. On frames 3 and 4 atom 1 is at z = 2e8 Å (2e7 cells), far
beyond what a neighbor search reaches. Config: the C-C rule, `cells.periodic = [true, true, false]`, `motion:
{hysteresis: 0, debounce: 0}`. Read: every frame is kept, with its fractions (atom 1's z is 20000000 on frames 3 and 4);
`notes` holds one far-atom note, frame 2 atom 1 (the first frame it is far, not repeated on frame 4). The run compile leaves atom 1
out of those frames' pair search: the bond 0-1 ends after frame 2, the bond 0-2 lives on all four frames
(`web/test/engine/behavior-run-far-rule.test.ts`).
