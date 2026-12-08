# readers/: structure input for the outer process

Compile side only (numpy and ASE may be used inside functions; never at module level). Turns a structure file into a
`Structure` of plain records (`record.py`), the same shape for every backend and for the compile stages.

## Owns

- `load_structure(path, types)` in `__init__.py`: the one entry point.
- The backend choice, once per process (`selection.py`). `GEMMY_READER` can select it explicitly. Automatic selection
  uses `fastatoms` when usable, falls back to `ase` silently when fastatoms is absent, and warns when fastatoms is
  installed but unusable. `backend_for` always routes PDB and GRO (`ASE_ONLY_FORMATS`) to `ase`. `reset_reader_choice`
  is for tests; `problem(name)` says why a backend is unusable.
- The backends: `fastatoms_reader.py` (the Python binding of the page's C++ reader) and `ase_reader.py` (ASE, corrected
  to the contract afterwards).
- What both backends share: `formats.py` (format by content, then name; gzip by magic bytes; `LAMMPS_FORMATS`,
  `FASTATOMS_FORMATS`, `ASE_ONLY_FORMATS`), `text.py` (decoding and the line splitter), `species_text.py` (POSCAR and
  extended XYZ species), `lammps_data.py`, `lammps_dump.py` (first complete frame), `typemap.py` (the LAMMPS map and
  the no-map rule), `extxyz.py`, `xdatcar.py` (the first complete frame of each).
- `md_text.py`: PDB and GRO first-frame atoms, residues and element guessing for `ase_reader.py`.
- `scan/`: the frame scanner's Python mirror, `scan/README.md`.

## Rules

- The contract is `docs/plans/reader-contract.md`. It is the spec for this folder and for `web/src/read/structure/`.
- Import rules (CLAUDE.md table, `tests/always/test_import_boundaries.py`): no ase, numpy, scipy, pydantic, tyro or fastatoms at
  module level; no `compile`, `config` or `cli`.
- A reader returns what the contract says, not what ASE says: a correction lives in the backend that needs it, with the
  rule number in a comment.
- A single read of a multi-frame file gives its first complete frame (R4), in Python and on the page alike. The page
  normally shows frame 1 and plays the later frames. If the first frame exceeds the head cap, the page opens the last
  complete frame as a single structure and shows a note. Owner's decision, 2026-12-03 (phase-1 contract §8.3).

## Tests

- `tests/readers/test_reader_contract.py` checks single-read expectations of each fixture in `tests/fixtures/reader-contract/`
  through the available backends and the page. A backend that cannot meet a rule is a strict expected failure named by
  its rule. `web/test/structure/reader-contract-read.test.ts` checks multi-frame `read` sections.
- `tests/readers/test_reader_formats.py`, `test_reader_selection.py`, `test_reader_text.py`, `test_reader_audit4.py`,
  `test_dump_reader.py`. Edge parity is in `tests/structure/test_reader_edge_parity.py`, and the scan tests are
  `tests/scan/test_scan_*.py`.

## Twin

`web/src/read/structure/` (`web/src/read/structure/README.md`). The fixtures are the parity test. Rules written twice:
`lammps_data.py` / `lammps-data.ts`, `lammps_dump.py` / `web/src/read/structure/decode/dump.ts`, `species_text.py` / `species-text.ts`,
`typemap.py` / `types.ts`, `md_text.py` / `web/src/read/binary/element-guess.ts`, and the scanner in `scan/` / `web/src/read/scan/` (`tests/scan/test_scan_differential.py`).
