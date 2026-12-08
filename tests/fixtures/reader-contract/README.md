# Reader contract fixtures

One folder per case. Each case has one input file and `expected.json`, computed by hand from the design values (never
produced by a reader). `expected.json` has an optional `types` map (the config's, when the case uses one). It records a
single-read result (`lattice` in Å, `elements`, `style_keys` and `fractional`, rounded to 6 decimals), an error substring
or a `read` section for frame-level expectations. Single-read cases may also include partial sites and a note. Cases
with scanner expectations include `scan.expect.json`.
The rules are in docs/plans/reader-contract.md. Each case's name starts with the rule it tests.

Cell: orthorhombic 4 Å unless the case says otherwise. "Atoms at (x, y, z)" below are the file's own coordinates.
The page reads each input as its raw bytes (a gzip file is gunzipped by the page's own decoder, by its magic bytes).

- R1-data-origin-tilted: restricted triclinic data file, origin (-1, 2, 0.5), tilt xy=-1, xz=0.5, yz=0.25. Atoms written
  as absolute positions; the origin must be subtracted. Lattice rows (4 0 0), (-1 4 0), (0.5 0.25 4).
- R1-data-tilt-order: the same cell with its tilt line `0.5 -1.0 0.25 xz xy yz`: each value is read by its label.
- R1-data-general-triclinic: the same cell as a general triclinic file (`abc origin`, `avec`, `bvec`, `cvec`).
- R1-data-rotated-triclinic: a general triclinic cell that has no restricted form: A = (2 2 0), B = (0 2 2), C = (2 0 2),
  origin (-1, 2, 0.5). Atom 1 at (-0.25, 3.5, 1.75) is fraction (0.25, 0.5, 0.125); atom 2 is (0.75, 0.25, 0.5).
- R1-dump-origin: the same box as a tilted dump, whose BOX BOUNDS are the bounding box (xlo_bound -2, not the origin -1).
- R2-data-image-flags: image flags 1 0 0 and 0 1 0; atom 1 is written at x = 5.0. Its exact x fraction is 2.25, stored
  as fraction 0.25 and image flag 2.
- R2-dump-image-flags: the same as a dump with ix iy iz columns.
- R3-dump-column-precedence: a frame with x y z (1.0) and xs ys zs (0.5); the plain columns win (0.25).
- R3-dump-frames-vary: two complete frames; the first has xs ys zs in a 0..4 box, the last has x y z in a 1..5 box.
  The single read uses frame 1 and its scaled columns in the 0..4 box.
- R3-dump-mixed-x-xs: x and y are present, z is not: the x y z triplet is incomplete, so xs ys zs (fractions, with the
  origin not subtracted) are used. The box origin is 1.
- R4-truncated-tail: three frames, the last one with one atom row of two. The scanner keeps frames 1 and 2 and drops
  frame 3. The single read returns frame 1.
- R4-cut-row: the last frame's second row stops mid-line with no newline; that frame is dropped, the first is read.
- R4-single-frame-short: one frame, two atoms declared, one row: no complete frame (error).
- R4-time-blocks: ITEM: TIME and ITEM: UNITS blocks in each frame; the single read returns frame 1, whose TIME block contains 0.0.
- R5-literal-filename: `POSCAR@1` is a POSCAR named with an `@`, not frame 1 of a POSCAR.
- R5-bom-crlf-dump: a dump with a UTF-8 byte order mark and CRLF line breaks; the BOM is not text, so the file is
  read as a dump (no types: elements X, keys 1 and 2).
- R5-gzip-by-magic: gzipped bytes in a file with no format suffix (`structure.dat`); the magic bytes and the data header
  decide.
- R5-content-over-name: an extended XYZ text in a file named `structure.data`: the content decides.
- R6-gzip-case: `box.DATA.GZ`, gzipped, upper case; read as the data file it holds.
- R7-type-labels: data file whose Atoms rows name their types `Fe` and `O`, declared in an `Atom Type Labels` section,
  with the map `1 = Fe1`, `2 = O`.
- R7-type-labels-permuted: type ids 2 then 1 in Atom Type Labels, labels in Masses, atom ids and rows permuted; no map.
  Atoms come out in ascending id.
- R7-type-labels-full: a full-style Atoms section (`id mol type q x y z`) whose type column is the label; no map.
- R8-map-over-mass: the Masses comments say Mg and O; the map says Fe1 and O, and the map wins.
- R8-map-over-element-column: a dump whose element column says Mg; the map says Fe1 and wins.
- R8-map-unknown-element-column: an element column of `Qz` (no element) under a map: the map decides and the read works.
- R9-label-elements: six labels, each giving an element by gemmy's rule (`Fe_pv`, `Xc`, `Hx`, `D1`, `fe`, `O2-`).
- R9-no-element: a map label `Qq` names no element; the error names it.
- R10-poscar-species-labels: a VASP 5 species line `Fe_pv O`: style keys keep the labels, elements are Fe and O.
- R10-poscar-count-comment: the same, with a count line `1 1 ! one of each`.
- R10-poscar-vasp4-comment: a VASP 4 POSCAR whose comment line is `Fe_pv O`: the species come from the comment.
- R10-poscar-vasp4-comment-no-element: the comment `Qq O` names no element: the error names `Qq`.
- R10-poscar-no-element: a POSCAR species label `Qq` names no element; the error names it.
- R11-extxyz-symbols: an extended XYZ with a Lattice header; keys are the symbols.
- R11-extxyz-id-order: an extended XYZ with an id column, whose rows are in the order 2, 1: the atoms stay in file
  order, O (id 2) then Fe (id 1).
- R11-extxyz-z-disagrees: the Fe atom's Z column says 8; the species Fe decides.
- R12-cif-bom: NaCl-labels.cif with a UTF-8 byte order mark and CRLF line breaks; read as the plain CIF (same result).
- R12-cif-labels: a CIF whose atom labels (`Na1`, `Cl1`) are dropped; the type symbols give the keys.
- R12-cif-disorder: Fe at occupancy 0.3 and Co at 0.7 on one site: Co (the larger) is kept, and the site is partial
  (`partial`: its index 0, occupants Co 0.7 over Fe 0.3).
- R12-cif-ordered-occupancy: one species per site at occupancy 1.0, with an occupancy column: no partial sites.
- R13-nomap-data-masses: no map; the Masses comments name the elements (24.305 is Mg, 15.999 is O).
- R13-nomap-masses-disagree: the comment `# Mg1` on a type whose mass is O's: the comment wins, its text is the label.
- R13-nomap-mass-no-comment: no comments; 24.305 is within 0.1 u of Mg only, so Mg, keyed by its type number.
- R13-nomap-dump-element: no map; the dump's element column gives Mg and O.
- R13-nomap-dump-multi-types: no map, no element column: three atoms of types 1, 2, 2 are dummy X keyed 1, 2, 2.
- R13-nomap-unnamed-types: no map and no masses: the type has no element and is the dummy X keyed by its number 1.
- R13-type-119: type 119 (past the element table) with a mass of 50.0 that is within 0.1 u of no element: dummy X, keyed 119.

Audit 4 (docs/plans/reader-contract.md, "Framing rules from audit 4"). Each error text is the substring the error must
contain; the Python readers match the same texts.
- U-A4-R-a-extxyz-short-before-frame: `frame 1 has a row with 2 fields, but` (a short row before a row of its frame).
- U-A4-R-a-extxyz-short-then-short-tail: `frame 2 has a row with 2 fields, but` (the short tail's first short row).
- U-A4-R-a-xdatcar-short-row-then-row: `frame 1 has a row with 2 fields, but` (an XDATCAR row short before a row).
- U-A4-R-b-dump-cut-middle-first-error: `frame 2 is cut short, but only the last frame may be` (the first error wins
  over the bad TIMESTEP of frame 3).
- U-A4-R-b-dump-bad-timestep-middle: `frame 2 has an ITEM: TIMESTEP block with no number` (a middle frame).
- U-A4-R-c-xdatcar-own-count-short: `frame 2 is cut short, but only the last frame may be` (frame 2 has zero rows of two).
- U-A4-R-c-xdatcar-surplus-row: `frame 1 has more atom rows than its counts line gives (2)`.
- U-A4-R-c-xdatcar-blank-title-last: the scanner emits frame 2, its blank title a header line; the single read returns frame 1; elements Fe O.
- U-A4-R-c-xdatcar-vasp4-after-vasp5: the scanner emits frame 2 (a VASP 4 own header); the single read returns frame 1; elements Fe O.
- U-A4-R-c-xdatcar-six-blank-fixed: the scanner emits frame 2 after six blank lines; the single read returns frame 1; elements Fe O.
- U-A4-R-d-dump-timestep-no-number: `frame 1 has an ITEM: TIMESTEP block with no number`.
- U-A4-R-d-dump-time-after-short-row: `frame 2 is cut short, but only the last frame may be` (a TIME block opens frame 3).
- U-A4-R-d-dump-zero-atoms: a complete frame with no atoms (lattice from the box, no elements).
- U-A4-R-d-dump-box-two-lines: `frame 1 has a BOX BOUNDS block with 2 lines, but it needs 3`.
- U-A4-R-d-dump-rows-without-box: `frame 1 has more atom rows than its ITEM: NUMBER OF ATOMS declares` (box at the end).
- U-A4-R-e-dump-blank-lines-data-name: a dump in a file named `data.test`, after 41 blank lines: read as a dump.
- U-A4-R-e-dump-tab-box: `ITEM: BOX BOUNDS` with a tab before its codes: read as a dump.
- U-A4-R-f-extxyz-bare-integer-row: `species` (a bare integer row that fits its Properties' columns is a row; the atom parse
  then fails for the missing species column).
- U-A4-R-d-dump-timestep-without-atoms: `frame 2 is cut short, but only the last frame may be` (a TIMESTEP block
  starts frame 3 before frame 2 reaches its ATOMS rows).

Scanner audit 2 (web/src/read/scan/README.md, Decided 24, the unterminated last line). Each case is a file that ends
without its final newline or in a cut line; `expected.json` records the single read of the first complete frame.
- F2-xdatcar-cut-direct-config: a configuration line cut to `Direct config` after one frame: frame 1 is read.
- F2-xdatcar-cut-lattice-row: a lattice row cut to `4 0` after one frame: frame 1 is read.
- F2-xdatcar-no-final-newline: the only frame has no final newline: it is read (the exception).
- F2-dump-cut-item-opener: a complete frame, then `ITEM: TIMEST`: frame 1 is read.
- F2-xdatcar-config-prefix-after-cut-frame: a fixed-cell frame with one of two rows, then an unterminated `Direct conf`: Decided 25 applies. Frame 2 is dropped as a cut tail and frame 1 is read.
- F2-dump-last-frame-no-final-newline: two frames, the second without its final newline: the second is dropped.
- F2-extxyz-cut-clipped-row: two frames, the second's last field cut to `-`: the second is dropped.
- F2-extxyz-no-final-newline: the only frame has no final newline: it is read (the exception).
- F2-extxyz-vec-indented: the VEC1 to VEC3 lines after the rows are indented with spaces and tabs (S2 matches them after
  the blanks, T7): the frame is read with its cell.
- F2-extxyz-properties-in-quoted-value: the second frame's comment holds `Properties=` inside a quoted value; only the
  top-level key counts (T6), so the frame is read with its own Properties.
- F2-extxyz-properties-single-quoted: `Properties='species:S:1:pos:R:3'` in single quotes, as ASE writes it: read (T6).
- F2-dump-cut-item-prefix-after-frame: a complete frame, then an unterminated `I` (rule A of Decided 24): frame 1 is read,
  droppedTail set. The box bounds are 0 4 (the shrunk input has 0 0; the scanner never reads them).
- F2-extxyz-cut-bare-vec-after-frame: frames 1 and 2 with VEC lines, frame 3 without, then an unterminated `V` (rule B):
  the scanner drops frame 3 and keeps frames 1 and 2. The single read returns frame 1.
- F2-xdatcar-blank-unterminated-last-line: a complete frame, then an unterminated blank line (rule C): nothing changes.
- F2-xdatcar-header-prefix-after-cut-frame: frame 2 has one of its rows, then a header prefix at the end. Decided 25
  applies. Frame 2 is dropped as a cut tail and frame 1 is read.

PDB and GRO (`docs/plans/reader-contract.md`, R26):
- R26-pdb-cryst1: a PDB with a CRYST1 line (8 x 9 x 10 Å, right angles) and an element column (N, C, O); atoms at (1, 2, 3),
  (2.5, 2, 3) and (4, 4.5, 6).
- R26-gro-box: a GRO water (OW, HW1, HW2: no element column, so the elements are O, H, H from the names) in a
  0.8 x 0.9 x 1.0 nm box; coordinates are nm, so the atoms are at (1, 2, 3), (2, 2, 3) and (1, 3.5, 3) Å.
