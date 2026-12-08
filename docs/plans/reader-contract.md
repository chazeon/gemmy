# The structure-reading contract

**R0 What a read gives.** Reading a structure or trajectory file gives an **atom table** and **frames** (end state §1.1).
The atom table has, per atom: `atom` (the canonical index: the row's place in frame 1, in file order; nothing is
sorted), `source_id` (the file's own id as written, a name compared as text, or none), `label` (the style key),
`element`, `residue` (or none) and the LAMMPS `type` (or none). Each frame has its cell (lattice rows and origin), the
file's pbc, its timestep (or none), and per atom a fraction of the cell from its origin plus image flags. A structure is
a trajectory of one frame. The single read the Python readers give is one frame's `Structure` (three lattice rows in Å,
and per atom an element, fractional coordinates and a style key), its atoms in the file's order.

gemmy decides what a read must give, and three readers are held to it: the ASE backend (`src/gemmy/readers`, ASE), the fastatoms backend
(the Python binding), and the page's reader (`web/src/structure`, fastatoms in wasm). None of them is the reference.

The rules are checked on the synthetic cases in `tests/fixtures/reader-contract` (`tests/test_reader_contract.py`).
Each case is named by the rule it tests, and its expected values are worked out by hand, never read from a reader.
Line breaks are LF, CRLF or a lone CR, in any file and in any mix: each ends a line, as the readers split lines.

Formats: LAMMPS data (`.data`, `.lmp`, `data.*`), LAMMPS dump (`.dump`, `.lammpstrj`, `dump.*`), VASP (POSCAR,
CONTCAR, `.vasp`), extended XYZ (`.xyz`, `.extxyz`), CIF (`.cif`). The rules below cover these five. R14 covers the rest.
VASP XDATCAR (`XDATCAR`, `.xdatcar`) is a trajectory of VASP's POSCAR layout: R19 to R24 cover it.

## Cell and positions

**R1 Origin and cell.** Positions are measured from the box origin. A data file's origin is its header's `xlo ylo zlo`
(or the `abc origin` line of a general triclinic box). A dump's origin comes from its BOX BOUNDS: for a tilted box those
bounds are the bounding box, so the origin is `x = xlo_bound - min(0, xy, xz, xy+xz)`, `y = ylo_bound - min(0, yz)`,
`z = zlo_bound`. A general triclinic box (`avec`, `bvec`, `cvec` lines with `abc origin`) gives its lattice rows as
written. Tilt values are read by their labels (`xy`, `xz`, `yz`), whatever their place on the line.
Reason: LAMMPS writes absolute coordinates, so a read that does not start from the origin shifts every atom. The
bounding-box rule is how LAMMPS writes a tilted box, and a rotated cell has no restricted form at all, so the general
form is the only way to hold it. A label names its tilt, so the position of a value on the line carries no meaning.

**R2 Image flags are applied.** A data file's image flags (the three integers after an atom's coordinates) and a dump's
`ix iy iz` columns are applied on the periodic axes: an atom's exact position is its written position plus its flags
times the cell. The read keeps them as image flags beside the wrapped fraction (R0), so nothing is lost and nothing is
folded. On an open axis a flag is not applied.
Reason: flags are what the simulation knows about where an atom has been; ignoring them made a diffusing atom jump back
across the cell, and the compile then had to guess the image. The end state measures every shift on unwrapped positions
(§3.3), so the read must keep them exact.

**R3 Coordinate columns, per frame.** For each frame, every complete triplet is read, and the position is taken from the
first of: `xu yu zu`, `xsu ysu zsu` (unwrapped, exact), then `x y z` with `ix iy iz`, `xs ys zs` with `ix iy iz`
(wrapped with flags, exact), then `x y z`, `xs ys zs` (wrapped: unwrapped by R17). Unscaled comes before scaled within
each kind; scaled columns are fractions already measured from the origin. Frames may differ in their columns and
origins, and each frame uses its own; a change of columns starts a new batch (end state §1.2).
Reason: exact forms carry the trajectory's real path; a wrapped form must be reconstructed, and reconstruction has the
half-cell limit (R17). The order is fixed so every reader picks the same triplet from a file that has several.

## Dumps and frames

**R4 Frames.** A dump is scanned block by block; an `ITEM:` line may be indented. A `TIMESTEP` block with no number (its line is not a number, or the next `ITEM:` line comes first) is an error naming the
frame, complete or not. A `TIMESTEP` line that the file ends on has no number yet, and its frame is cut.
A frame begins at the first `ITEM: TIME`,
`ITEM: UNITS` or `ITEM: TIMESTEP` block after the previous frame's atom rows, so the header blocks LAMMPS writes before a
TIMESTEP block belong to the frame they precede. It ends before the next `ITEM: TIMESTEP` block, or before the next
`ITEM: TIME` or `ITEM: UNITS` block once its `ITEM: ATOMS` rows have begun. Other blocks (such as `ITEM: EXTRA`) belong to
the frame before them. A dump whose blocks have no TIMESTEP block has no complete frame. A frame is complete when it has a TIMESTEP block
with a number, a `NUMBER OF ATOMS` block with a count above 0, a `BOX BOUNDS` block of exactly 3 lines, and an
`ITEM: ATOMS` block with exactly that many rows, each row having exactly as many fields as the `ITEM: ATOMS` line names
columns. A block with more rows than its count is an error naming the frame ("frame N has more atom rows than its ITEM:
NUMBER OF ATOMS declares"). A row whose field count differs is a cut row when it is the frame's last row (and the frame
is then cut short, R15); any other such row is an error naming the frame ("frame N has a row with K fields, but its ITEM:
ATOMS names M columns"). A frame cut short (the tail of a dump still being written, a row missing, a row short, a BOX
BOUNDS block of the wrong length) ends where its bytes end and is dropped when it is the last frame. The first complete
frame is read (frame 1). A dump with no complete frame is an error whose text contains `no complete frame`.
Reason: the page shows the structure a multi-frame file starts from, its frame 1; the motion worker reads the later frames
from frame 2 on (phase-1 contract §8.1, behavior change b). A frame cut short is never read, wherever it stands. The block layout is the format itself, and LAMMPS writes its
metadata blocks in the header, so a reader that stops at an unknown block would lose the frame. A row or block that does
not match the header is a broken file, so it is never read as a frame's data.

## Formats and names

**R5 Format: content first.** The format is decided from the text when the text has a strong signature: a dump's first
non-blank line starts with `ITEM:` (any block: LAMMPS writes its header blocks first); a data file has a header line
`N atoms`, `N atom types`, `xlo xhi` or `abc origin` (lammps-data); a POSCAR has a scale number on line 2 and three
numbers on each of lines 3 to 5 (vasp); an XDATCAR's first configuration line is line 8 (VASP 5) or line 7 (VASP 4), after
a POSCAR header and after any leading blank lines (xdatcar); an extended XYZ's first non-blank line is an atom count
followed by a comment line, and `Lattice=` is not required (extxyz); a CIF starts with `data_` (cif). The XDATCAR test comes
before the extended XYZ one, and a count line followed by a POSCAR scale number on line 2 is a POSCAR, not an extended XYZ. An extended XYZ's
comment line is free text, so it is never read as a data header (`100 atoms`). A POSCAR's title may be blank: a scale number
on the first non-blank line, with the three cell rows after it, is a POSCAR (or an XDATCAR, when its configuration line is where an
XDATCAR's is), never an extended XYZ.
Only when the text has none of these does the file name decide (R6). Gzip is detected by the two magic bytes `1f 8b`, never by the name.
Reason: a file name is a label someone typed, and it is often wrong (a `dump.step` copied from a POSCAR, a data file
saved as `.txt`). The text is what the reader parses, so it decides. The magic bytes are the one certain sign of gzip,
and a `.gz` name can be a lie in either direction.

**R6 Names.** A file name is literal: an `@` is part of the name, never a frame selector (`POSCAR@1` is a POSCAR named
with an `@`). The name's `.gz` suffix is dropped in any case (`.GZ`) before the format is matched. The page and the
Python readers match the same suffixes and name prefixes (`.data`, `.lmp`, `data.`, `.dump`, `.lammpstrj`, `dump.`,
POSCAR, CONTCAR, `.vasp`, `.xyz`, `.extxyz`, `.cif`, XDATCAR, `.xdatcar`). A name that contains `XDATCAR` is not a
POSCAR: `XDATCAR` does not contain `CONTCAR`, and the POSCAR rule tests the name for `POSCAR` or `CONTCAR` only.
Reason: the name is what the user typed. Both ASE and the fastatoms binding read `name@N` as frame N, which is not what
the user meant by a file named that way.

**R14 Other formats.** A file in a format outside the five (ASE's own formats, such as `.traj`) is read by the ASE
backend, by ASE's guess from the name. The fastatoms backend and the page refuse it.
Reason: gemmy accepted these formats before the contract; the ASE backend keeps them, and the fastatoms reader and the
page only read what they are written for, so an unknown format is refused there with its name, not guessed.

## Types, maps and labels

**R7 Type labels.** In a data file, an atom's type may be written as a label, in any atom style (atomic, full,
molecular: the type is the column the style gives it), and the Masses section may name a type by its label. The label
resolves to its number by the `Atom Type Labels` section. The atoms stay in the file's row order (R0).
Reason: LAMMPS accepts a label wherever the numeric type goes, so the label has to resolve before any type is used.

**R8 The map.** A `types` map from the config decides each atom's element and style key (the map's label). It is
applied before any element column or mass in the file is used, and an element column whose symbol names no element does
not fail a mapped read.
Reason: the map is the user's decision. The file's element or mass columns can be stale, or describe a potential other
than the one the user means, so they must not override the map. An unknown symbol in a column the map has overridden
cannot matter.

**R9 A label's element.** The element of a label is gemmy's rule (`gemmy.elements.element_of_label`): the leading letters
name it. `Fe_pv` and `fe` are Fe, `Hx` is H, `D1` is H (deuterium), `Xc` is the dummy X, `O2-` is O. A label that names no
element is an error that names the label.
Reason: one element rule for every label gemmy reads (a map, a POSCAR species, a Masses comment, a CIF type symbol), so
that a map and a POSCAR written for the same species agree.

**R10 POSCAR.** A VASP 5 species line (line 6) names the species, and each species label is the style key of its atoms;
the element is the label's element (R9). The counts line (line 7) may carry a comment after `!`. A VASP 4 file has no
species line: its species are the words of the comment (line 1) if every one of them names an element (R9), and it is an
error that names the word otherwise. No POTCAR or OUTCAR is read for species.
Reason: the POSCAR is the structure, so the species it names are the species of the structure. A POTCAR or an OUTCAR
is another file, and its species can disagree with the POSCAR it is paired with. The label is the user's name for the
species (`Fe_pv` keeps its pseudopotential), so it stays the key.

**R11 Extended XYZ.** The `Lattice=` header is the cell. Each atom's species symbol is its element and its style key. A
`Z` column is not used when a species column is present: it is the second copy of the same fact. The rows stay in the
file's order, whatever their `id` column says (R0, case R11-extxyz-id-order).
Reason: the species is what the writer named the atom. A `Z` column can be copied from another file and disagree with it,
and when they disagree the species is the one the file's own tools (ASE) take as the symbol.

**R12 CIF.** The cell comes from the `_cell_` lines. A site's element is the element of its type symbol (R9); the atom
labels (`Na1`) are dropped, and the style key is the element symbol. A disordered site (sites at one position, with
occupancies that share it) keeps the site with the largest occupancy, at that site's place in the file's order. The
reader also reports each kept site whose occupants are not one species at 1.0 (mixed, or a vacancy), with its occupants
and their occupancies, largest first: `Structure.partial`, one entry per such atom.
Reason: a scene shows one atom per place, so the occupant with the largest share is the one the structure is most
likely to hold. Labels are numbering of the sites, not species names, so they are not keys.
Open (owner, 2026-12-04, "maybe"): keep a CIF atom's site label as its label. fastatoms already gives each atom its site
label through the symmetry expansion (`labels`: `O1` x8, `Mg1`, `Mg2` for an MgSiO3 CIF), so it is a gemmy-only change
(this rule, the page's CIF reader row, the Python fastatoms backend, CIF goldens). For: mineral CIFs name crystallographic
sites (antigorite's `SiT1`, `MgM1`, `MgM2`), which label rules could tell apart. Against: CIFs that number every atom
(`O1` to `O48`) fill the Labels tab. To decide by looking: a throwaway branch once fastatoms' CIF label-element fix is in.

**R13 No map.** Without a map, each type takes its element and style key from the first of these that applies:
1. an `Atom Type Labels` entry: the label is the key, and its element is R9's;
2. a Masses comment that names an element (`# Mg`, `# Mg1`): the element it names (R9), and the comment's text is the key;
3. a mass within 0.1 u of exactly one element: that element, and the label is the type number (a mass alone names
   no label, so a mass-only type is labeled by its number);
4. otherwise the dummy X, keyed by the type number.
For a dump, step 2 is its element column: a symbol that names an element gives the element, and the key is the symbol.
A type number outside 1 to 118 never indexes an element table, so it falls to step 4 unless a label or comment names it.
Reason: a name the author wrote for a type is the author's decision, so it outranks any inference. A comment is the
author's intent for that type, while a mass is an inference, so the comment wins when they disagree. A mass identifies an
element only when it is within 0.1 u of one, and an unknown type is the dummy X rather than a guess, so the reader never
invents a species. Keying an unnamed type by its number keeps unnamed types apart.

## Trajectories (the page's reader only, for now)

A trajectory read gives every frame of a file, not one. Only the page's reader (`web/src/structure/trajectory.ts`)
does this so far; the Python readers follow in the Blender phase (`docs/plans/motion.md` §7). Formats: extended XYZ,
LAMMPS dump and VASP XDATCAR. The single-frame rules above still hold for each frame.

**R15 Every complete frame.** The frames are given in file order. A blank line is never a row: an extended XYZ's rows and an
XDATCAR's are its non-blank lines after the header. A dump frame is complete as in R4; an extended XYZ
frame is complete when its count line, its comment line and that many atom rows are all there, and after its rows the
next non-blank line must be an atom count: anything else is an error naming that frame ("frame N should start with an
atom count"), so rows beyond the count are errors. A frame cut short is dropped when it is the file's last frame, and the
read says how many frames it kept. A cut frame before another frame is an error naming it: only the end of a file can
still be being written, so a cut in the middle means the file is broken. The error is raised as soon as the next frame
starts, so a stream does not wait for the end of the file. A file with one complete frame is a trajectory of one frame.
A file with none is R4's error. Only a frame's last row decides whether it is cut (a row short of the declared columns);
a short row before it is a parser error naming the frame.
Reason: the same as R4. A run still being written ends in a cut frame, and every frame before it is good.
The cut policy in one place: a cut last frame is dropped (the previous complete frame is the last); a cut middle frame is
an error; no complete frame is an error.

**R16 Same atoms in every frame.** Every frame has the same number of atoms, with the same ids when frame 1 has them
(each id unique within a frame), and, where the format stores them per frame, the same names and types. Every frame's rows
are placed by their ids against frame 1's (one lookup each, never a sort), so a dump whose rows are shuffled between
frames still lines up, and frame 1's file order is the atom order. A file without ids promises that its row order is the
identity. A frame that differs is an error naming that frame and what differs (the count, a duplicate or missing id, the
first atom whose name or type changed); the frames before it are kept (R-b). Periodic axes are no longer compared: the
resolved axes are one triple for the run (R25, end state §3.1).
An id is a name, not a number (owner, 2026-12-02): an integer, a word or a UUID, kept as the text the file writes and
compared as text, never parsed. So `7` and `007` are different ids, and no id is too large (the old 2^53 limit is gone).
Reason: motion follows each atom from frame to frame, so atom *i* must be the same atom in every frame, and an id is
only a key that finds it.

**R17 Unwrapped positions.** Exact frames (R3's unwrapped or flagged triplets) are anchors and are never moved. A run
of wrapped frames is unwrapped from the frame before it: frame 1 as read when it is wrapped, and each later wrapped frame
from the previous frame's unwrapped coordinates, one molecule at a time (the walk below). When a wrapped frame follows an
anchor, it is unwrapped from the anchor. A frame whose bonded pair's vector jumps by about a cell from the previous frame
is named in a `half-cell` note: the reconstruction may be wrong there; the read goes on.
The walk links frame 1's pairs by the default element windows and by the config's bond rules (the `rule-only-bond`
fixture), so placement's molecules (E§3.4) are never torn by the unwrap; on wrapped input a structural bond-rule edit is
therefore a normalization edit. Across a cell change (an NPT step, a LAMMPS tilt flip) a wrapped step is taken through
Cartesian in the new frame's cell, never as a minimum image of the scaled coordinates (the `box-flip` fixture).
Python reads one frame (R24) and unwraps nothing.
- *Molecules* are frame 1's bonded components: two atoms are linked when their distance on frame 1 lies in their element
  pair's default bond window (structure/bond-windows.ts: from 0.4 A to the sum of the covalent radii plus 15%; two metals
  get no window) or in a config bond rule's window. When no two atoms are linked, the file's residues are the molecules
  instead (a residue's atoms linked to its first atom). Otherwise every atom is a molecule of its own. Each molecule is
  walked once from its lowest atom (in breadth-first order), which gives every other atom one *parent*: the atom that
  reached it.
- *Inside a molecule*, each atom's place relative to its parent is unwrapped: the change of the parent-to-atom vector
  since the previous frame is taken as the minimum image (each periodic component moved into [-0.5, 0.5) by a whole
  number) and added to the previous frame's vector. The molecule's root (its lowest atom) steps by its own minimum image.
- *The molecule as a whole* then moves by a whole number of cells per periodic axis, chosen so that the step of its center
  (the mean of its atoms) from the previous frame is in [-0.5, 0.5).
Axes that are not periodic are as read. An atom alone is unwrapped by its own step's minimum image. When every step (of an
atom and of a linked pair) is under half a cell, this gives the same coordinates as unwrapping each atom on its own; it
differs only when frames are far apart, where it keeps every molecule's frame-1 shape.
Reason: a file written wrapped makes an atom jump across the cell when it crosses a face, so steps are unwrapped. Per atom
alone, a file with frames far apart (steps near half a cell) tears molecules: chignolin `2.gro` (Zenodo
10.5281/zenodo.6349893) tore a 1.5 A bond to 57 A at frame 765, and its ring shapes stretched across the box. A bond
vector changes far less between frames than an atom moves, so linked pairs keep their molecule whole. Exact input needs
no reconstruction, so it is never moved. The links are fixed by frame 1 and the config's bond rules.

**R18 A cell and a timestep per frame.** Each frame keeps its own lattice rows. Its timestep is a dump's
`ITEM: TIMESTEP` value. An extended XYZ frame has none, so it is null.

## VASP XDATCAR (trajectories)

An XDATCAR is VASP's trajectory file: a POSCAR header, then one configuration per frame. Its rows are the atoms as
POSCAR's are (R10 for the species), so the rules of the POSCAR read hold for each frame. The rules below are the
trajectory's.

**R19 Frames and layouts.** A frame is a configuration line (`Direct configuration= N` or `Cartesian configuration= N`)
and the rows the header's counts give (one per atom). The file has one of two layouts, and the file's own text says
which:
- *fixed cell*: one header (lines 1 to 7 for VASP 5, lines 1 to 6 for VASP 4), then every frame is a configuration
  line and its rows. The header's cell and species are every frame's.
- *variable cell*: every frame repeats the header, so each frame has its own cell and its own species line.
The layout is told by the line after the first frame's rows: a configuration line means fixed cell, and a header line
means variable cell. A file with one frame has one layout, whichever it is. Frame 1's text is its header, its
configuration line and its rows, in both layouts, so it reads as one POSCAR.
Reason: VASP writes the fixed layout for runs at a fixed cell and the variable one for runs whose cell changes (NPT),
and a reader that takes one layout for both would misread the other. The header lines are a fixed count, so the layout
is told from the text, with no option.

**R20 Direct and Cartesian.** A configuration line says how its rows are given. `Direct` rows are fractional
coordinates of the frame's own cell. `Cartesian` rows are in Å, and each is converted to fractions with the frame's own
cell, as a POSCAR's are. Each frame has its own configuration kind, so one file may mix them.
Reason: the two kinds are both VASP's, and the cell that converts a Cartesian row is the one the frame gives, so a
variable-cell file converts each frame with its own cell.

**R21 Species.** The species are a POSCAR's (R10): a VASP 5 species line names them and each label is the atoms'
style key. A VASP 4 file (no species line) names its species in its first line, and each word must name an element
(R9); a word that names none is an error that names it, as for a POSCAR. In a fixed-cell file the species are the
header's. In a variable-cell file each frame's species must be frame 1's (R16).
Reason: the header is the structure's species, as for a POSCAR. A VASP 4 file's first line is its only source of them,
so it is checked the same way a POSCAR's is.

**R19a Header start.** An XDATCAR frame's header starts at line 0 when the file's signature is there (a configuration line at
line 7 or 8 from there), so a blank title line is the header's first line; leading blank lines are skipped only when that
test fails. A header's lines include its blank lines, and its atom count is its counts line.
Reason: a blank title is a title, and a leading-blank skip would take it out of a 7-line header, reading the rest as a
6-line one.
Known limit: a VASP 4 variable-cell file with exactly one blank line before a frame's header. Its configuration line is
index 7 from that blank line, which passes the signature test, so the frame starts at the blank line and is read as a
7-line header. The rule is followed as written; no code change is made for it.

**R22 Cut-short frames.** R15 applies to XDATCAR frames: a frame whose rows are not all there is cut short. Only the last
frame may be cut, and it is dropped, with the note saying how many frames were kept. A cut frame before another frame is
an error that names it. A frame with its own header that is short of its counts ends where the next frame's header
begins, so that header's lines are never its rows. A file whose only frame is cut has no complete frame, as in R4.
Reason: a VASP run still writing the file ends in a cut frame, and every frame before it is good.

**R23 Unwrapped, and no timesteps.** R17 applies to the fractional coordinates of each frame (its Cartesian rows
converted first, R20). A frame has no timestep (R18): the configuration number `N` is a label VASP writes for the
configuration, not a time, so the frame's timestep is null. The readout shows the frame number (`frame k / N`) and no
timestep.
Reason: an unwrapped step is the same whatever the label, and a number that is not a time must not be shown as one.

**R24 A single read gives the first complete frame.** A multi-frame XDATCAR read as one structure (`gemmy compile`, the
page's single read) gives its first complete frame, as a dump and an extended XYZ do (R4). A cut-short last frame is dropped
(R22), and a framing error in a later frame is still the read's error. The Python readers do not refuse the file. The rule is
checked on a three-frame extended XYZ and a two-frame dump.
Reason: the single read is the same for every trajectory format, and it is the page's frame 1 (phase-1 contract §8.3: the
owner's decision, 2026-12-03). The page's trajectory view starts at frame 1 (docs/plans/motion.md §2), and so does its compile.

## Periodic axes

**R25 pbc.** A read gives `pbc`, the three flags of the axes the file says are periodic. A POSCAR and a CIF are periodic on
all three. An extended XYZ gives its `pbc` key (`T T F`), and all three when it has none. A LAMMPS data file has no
boundary, so all three. A LAMMPS dump gives an axis periodic when its BOX BOUNDS code on that axis contains `p` (LAMMPS writes `pp` for a
periodic axis; a code such as `pf` or `sp` is periodic too, and `ff`, `ss` or `sm` are not). Each reader gives the same flags for the same file.
Reason: the file is what says which axes are periodic, and a config that leaves `cells.periodic` out takes these flags
(README, "Which atoms are shown"). The rule is the same in Python and on the page, which read each format through their
own backends, so the flags must be stated once here.
A trajectory (R15 to R24) gives each frame the flags of its file's single read: XDATCAR all three, an extended XYZ
trajectory its `pbc` key (all three without one), and a dump the BOX BOUNDS codes of its first frame. The flags do not
change between frames: the resolved axes are one triple for the run (R16).

## PDB and GRO

**R26 PDB and GRO.** The page opens a PDB (`.pdb`, `.ent`) or a GRO (`.gro`) on its own, reading it with chemfiles. The
atoms are at the file's positions (a GRO's nanometers become ångströms) in the file's cell (CRYST1, or the box line), and
all three axes are periodic. A file with no cell gets a made-up one (R27).
An atom's element is the PDB element column when the file has one. Otherwise (a GROMACS PDB, and every GRO) it is guessed
from the atom name by the MD convention: leading digits are dropped and the first letter names the element (`CA` in a
protein residue is carbon, `OW` and `HW1` are oxygen and hydrogen); a two-letter element is read only for a single-atom
ion, a name equal to its residue's (`NA` in `NA`) or one that carries its charge (`NA+`, `CL-`). Style keys are the
atom names as written (`CA`, `OW`, `HW1`, `HW2`: two names are two labels even when they are one element), and a label's
element is never read from its spelling: `labels.elements` (label to element) in the config gives it, else the file's
element column, else the guess above. The Python readers do not meet this yet (the fastatoms binding reads neither format, and ASE's guessed read
fails or gives the dummy element); the table in tests/test_reader_contract.py records each.

## Framing rules from audit 4 (R-a to R-f)

These rules come from the audit of the reader unification (Codex, audit 4). They amend the rules above where the two
differ: R4 (a dump's `NUMBER OF ATOMS` count may be 0, and a short `BOX BOUNDS` block is an error), R5 (a count line
is an extended XYZ unless its three lattice rows follow a scale line, and the decision is made on whole lines), R15
(a short row before another row is an error, and a count line inside a frame's declared rows is a row), R19a and R19
(a header is located by its own signature), and R22. Each rule has a `U-A4-` fixture, and each error names its frame
with the wording given here.

**R-a Short row before another row.** Within one frame, in any format, a row with fewer fields than the frame's columns
that is followed by another atom row of the same frame is an error naming the frame. Only a frame's last row may be
short (then the frame is cut, R15). The wording: `frame N has a row with K fields, but` followed by the format's column
words: a dump `its ITEM: ATOMS names C columns`, an extended XYZ `its comment line names C columns`, an XDATCAR
`each row has C fields`.
Reason: a row short in the middle of a frame is a broken row, not a cut: a cut can only be at the end of the bytes.

**R-b Stop at the first error.** A framing error (a cut middle frame, a short row, a bad TIMESTEP, surplus rows) is
reported as soon as the reader finds it, and nothing after it is read, indexed, decoded or kept. This holds for the
stream, the frame index, the pooled coordinator (which stops on the index's error, and reads no more of the file),
the whole-text selectors and the Python last-frame selection. A cut middle frame is found when the next frame starts,
so the error for it is the first error of a file that has a later bad frame.
Reason: the first error is the one the user can act on. Reading on would find later errors that are the same break
seen again, and would read the whole file before reporting an error near its start.

**R-c XDATCAR headers and surplus rows.** A frame's header is found by its own signature, never by the length of the
header before it: a line starts a header when its scale line follows it, its three lattice rows follow that, and a
configuration line is six lines below the scale line (VASP 4) or seven (VASP 5), counted from the title. A frame's rows
are the non-blank lines up to the next configuration line or the next header, so six blank lines before a fixed-cell
configuration are not a boundary. A header's physical lines are kept, a blank title included. A frame with more rows
than its counts give is an error (`frame N has more atom rows than its counts line gives (C)`), in either layout.
Reason: the boundary has to be the next frame's own start. Taking the current header's length as the boundary reads
a complete frame as cut, or consumes the next frame's header as rows.

**R-d LAMMPS dump blocks.** A frame opens at its leading block (`ITEM: UNITS`, `TIME` or `TIMESTEP`, whichever comes
first after the previous frame's atom rows). An `ITEM: TIMESTEP` block whose next line is an `ITEM:` line is an error
(`frame N has an ITEM: TIMESTEP block with no number`); a TIMESTEP block the bytes end on is a cut frame. A `NUMBER OF
ATOMS` count of 0 with an empty `ITEM: ATOMS` block is a complete frame with no atoms. A `BOX BOUNDS` block has exactly
3 lines: fewer lines followed by another `ITEM:` block is an error (`frame N has a BOX BOUNDS block with K lines, but it
needs 3`), and the bytes ending inside it is a cut frame. Row widths and the row count are checked whether or not the
box is complete.
Reason: a frame whose leading block is a TIMESTEP without a number cannot be told from a broken file, and a box that is
short before the next block is broken, not cut.

**R-e Format and item names by content.** The format is decided from the first non-blank line wherever it is (a file
with blank lines before its content is read by its content). `ITEM:` names are matched on token boundaries, with any
whitespace (spaces or tabs) between their words (`ITEM: BOX BOUNDS<TAB>pp pp pp` is a `BOX BOUNDS` block).
Reason: the file name is a label, and a tab is a space for LAMMPS.

**R-f extended XYZ rows.** Inside a frame's declared rows, a bare-integer line that has fewer fields than the frame's columns
ends the frame there (the frame is cut, R15) and starts a new frame. With a Properties key whose columns fit the integer
(`id:I:1`), it is a row of the frame. A count line that is not a bare integer inside the rows is a row (R-a applies).
`2\nProperties=id:I:1\n7\n8\n` is one frame of two rows, which then fails the atom parse for its missing species column.
Reason: a count line short of the columns cannot be a row of this frame, so it is the next frame's count; a row that
fits its columns is a row, whatever its text.

**R-d' every TIMESTEP starts a frame.** Each `ITEM: TIMESTEP` block starts a new frame (with the UNITS and TIME blocks
just before it). A frame that has not reached its ATOMS rows when the next TIMESTEP block comes is cut: if it is not the
last frame, it is the cut-middle-frame error (R15). Frames never merge.
Reason: a missing ATOMS block is a cut frame, and the next TIMESTEP is where it ends; joining it to the next frame would
read two frames as one.

Changes these rules make to the fixtures above: U-R4-box-bounds-two-lines is an error now (R-d), and the U-A4-R-f fixture
has a species error (its row fits Properties' columns, so the atom parse fails). R15-extxyz-cut-middle-frame is unchanged
(R-f', the cut frame).

## A structure with no cell

**R27 No cell.** A read with at least one atom and no cell (an extended XYZ or plain XYZ with no `Lattice`, a PDB or GRO
with no cell, a DCD, XTC or TRR with no cell, chemfiles' infinite cell) is given a made-up cell: an axis-aligned box
around the atoms' extent (minimum to maximum on each axis) with `NO_CELL_MARGIN` = 2.0 Å on every side, so each side is
the extent + 4 Å. The atoms keep the file's coordinates, and the box starts below them: its corner, the atoms' minimum
minus the margin (negative for atoms near zero), is recorded as the frame's cell origin, as R1 records a dump's `xlo ylo
zlo`. Nothing is moved. Positions are fractions from that origin, as for every file. Every later frame uses frame 1's box
(the cell kind is fixed by frame 1, R29), and an atom that walks out of it has a fraction outside [0, 1] on that open
axis, never wrapped. All three axes are non-periodic (R25). Only a file that gives Cartesian positions gets a box. A file
whose positions are fractions of its cell (a POSCAR, an XDATCAR, a CIF; chosen: every one, Direct or Cartesian, since a
POSCAR's kind is not read for this) with a zero cell has no positions, and is refused: `<file>: its cell is zero, so its
fractional positions have no place` (case R27-poscar-zero-lattice). A structure with no atom and no cell is still
refused (`<file> has no cell; give it a lattice (non-periodic axes can be a box around the atoms).`).
The page says so in its details card: `No cell in the file: shown in a non-periodic box around its atoms.`, and starts
with the cell box hidden (View, Cell box shows it).
Reason: gemmy works in fractional coordinates, and a molecule, a cluster or a single frame of a free run has no cell to
give. The frame keeps its origin, so no file's positions are moved to start the box at zero (decided by the owner,
2026-12-01); whether shown coordinates add the origin back is one decision for every file, made in phase 4 (the output
transform, transition §6a). The numbers are `NO_CELL_MARGIN` in readers/record.py and web/src/geom/made-up-box.ts
(tests/test_shared_constants.py holds them equal), and the cases are R27-xyz-no-lattice (the origin) and
R27-xyz-no-lattice-frames (a later frame walking out).

**R29 The cell kind is fixed by frame 1.** A run whose frame 1 has a cell keeps a cell on every frame: a later frame with
none is an error naming it (case R29-extxyz-later-frame-no-cell). A run whose frame 1 has none uses frame 1's made-up box
throughout (R27); a cell that appears on a later frame is ignored, with a `cell-ignored` note (case
R29-extxyz-later-cell-ignored).

**R30 Formats that cannot say whether they are wrapped.** An extended XYZ gives positions without saying whether they are
wrapped. It is read as wrapped (R17), unless the config's `input.convention` is `"unwrapped"`, in which case its
positions are taken as unwrapped (exact anchors). Cases R30-extxyz-wrapped-by-default and
R30-extxyz-unwrapped-convention.

**Open axes.** A non-periodic axis never behaves as periodic, wherever the flags come from (the file's, a made-up box's or
`cells.periodic`): its fractions are not snapped to an integer or wrapped, the display box has no image copies along it,
bond ends, bond closing and polyhedra find no neighbor across it, the supercell is 1 along it, and a trajectory is not
unwrapped and has no wandering images along it. The README's "Which atoms are shown" says the same; each stage reads the one
resolved flag triple.
