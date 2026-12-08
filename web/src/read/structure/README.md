# structure/: the page's reader

Layer 2 (see `docs/architecture.md`). Turns a structure file's text or bytes into a `Structure`. No DOM, no worker
globals: the same code runs in node, the page, `compile.js` and the motion worker.

## Owns

- A file's head (`head.ts`; its scan is `head-scan.ts`, its frame 1 decode `head-decode.ts`, its
  census and ids `head-census.ts`): the head normally decodes and normalizes frame 1, through the decoder (`decode/`)
  and the normalizer, and gives the `Structure` the page compiles, its ids, its unresolved types and census, and the
  scanner's cursor. If the first frame exceeds the head cap, it uses the last complete frame as a single structure. A
  file whose format or types the head cannot tell is a prompt (`FormatPause`, `TypesPause`); its `resume` answers it
  from the retained bytes, and resolving a type map re-decodes the frame with that map. The fastatoms wasm (`web/vendor/fastatoms`, never edited) is reached through `fastatoms.ts` (the
  setup and the content guess) and `fastatoms-readers.ts` (the readers the head is given).
- The rules fastatoms does not meet, applied before it reads: LAMMPS data (`lammps-data.ts`, text) and dump
  (`read/structure/decode/dump.ts`, bytes: its id and element columns, edited by `dump-bytes.ts`), POSCAR and extended XYZ species
  (`species-text.ts`), the type map (`types.ts`).
- `format-guess.ts`: the format card's guess of a dropped file from its head (TPR magic, the chemfiles rows, the scanner's sniff).
- Partly occupied CIF sites (`partial.ts`), the element rule of a label (`label-elements.ts`; the element table is
  `core/model/elements.ts`, the made-up box of a file with no cell is `core/geom/made-up-box.ts`, R27), PDB, GRO and TPR
  sniffing for chemfiles (`chem-sniff.ts`; the element guess is `read/binary/element-guess.ts`).
- A trajectory's read in two stages: `decode/` (one adapter per backend: `fastatoms.ts` for the
  text formats, `chemfiles.ts` for the binary ones, `createDecoder` in `index.ts`) turns bytes into `DecodedRun`s with no
  policy applied, and `normalize/` (`normalize.ts` over `ids.ts`, `positions.ts`, `unwrap.ts`, `atom-table.ts`) applies the
  rules: R16 (same atoms as frame 1, rows placed by id), R17 (molecule-aware unwrap, `unwrapStep`), R2, R3, R27, R29, R30.
  `unwrap-forest.ts` is frame 1's molecules (using `bond-windows.ts` and `covalent-radii.json`, the covalent-radius bond
  windows shared with detection); `read-types.ts` the private types of the hand-offs (`text-column.ts` stores atom id
  columns as UTF-8 byte slices); `triplet.ts` R3's choice.
- Atom identity (`atom-identity.ts`): the file index (the atom's index everywhere: nothing is renumbered), ref text and
  point id, and the conversions between them. Convert there, never by hand.
- The neighbor source the compile reads (`neighbors.ts`: the unit cell, `far(cutoff)` the `FarMask` of atoms the search
  leaves out, and `neighbors(cutoff)`, the pairs among the others in file indices). A far atom stays in the structure and
  in every frame; the mask is on the folded basis (wrapped on a periodic axis, exact on an open one), so only an open
  axis or a cell-less structure has far atoms. `far-atoms.ts` holds the note's wording.

## Entry points

| Name                                       | File                                    | Use                                                            |
| ------------------------------------------ | --------------------------------------- | -------------------------------------------------------------- |
| `readHead(source, name, answers, readers)` | `head.ts`                               | a file's head: frame 1 as a `Structure`, or a prompt to resume |
| `createDecoder(setup)`                     | `read/structure/decode/index.ts`        | the decoder of one read (`decode(batch)`, `decodeWhole`)       |
| `normalizeHead`, `normalizeBatch`          | `read/structure/normalize/normalize.ts` | frame 1's context, then each decoded run's frames              |
| `READERS`, `readerFor`, `readerNamed`      | `readers.ts`                            | the formats table, one row each; a file name picks its row     |
| `neighborSource`, `pairsAmong`             | `neighbors.ts`                          | the compile's neighbor graph, and the run's search over points |
| `Structure`, `AtomRecord`                  | `structure.ts`                          | the type the compile reads; only the reader fills it           |
| `unwrapStep`                               | `read/structure/normalize/unwrap.ts`    | R17's molecule-aware step                                      |

`fastatoms.ts`, `neighbors.ts` and `decode/{fastatoms,dump,fill,read-frames}.ts` import the vendored fastatoms package.
`read-prep.ts` is what the head and the decoder share.

## Rules

- A rule change is made with a fixture in `tests/fixtures/reader-contract/`.
- Framing (where one frame ends) is the scanner's, `web/src/read/scan/README.md`; `grammar.ts` holds only the text rules.
- A new format is a row in `readers.ts`, not a branch in `fastatoms.ts`.
- Imports: no three, react, `app/react/`, `app/stage/`, `app/tab/`, `app/shell/`, DOM global or worker global; only `fastatoms.ts`,
  `decode/{fastatoms,dump,fill,read-frames}.ts` and `neighbors.ts` import fastatoms. Checked by `tests/always/test_ts_boundaries.py`.

## Tests

- The `structure` area in [`tests/areas.toml`](../../../../tests/areas.toml) lists its files. The Python side is
  `tests/readers/test_reader_contract.py` (single-read expectations across the Python backends and the page),
  `tests/structure/test_ts_stages.py`, `tests/structure/test_ts_far_atoms.py` and `tests/structure/test_reader_edge_parity.py`. The Vitest files are in
  `web/test/structure/`, among them `head.test.ts`, which holds every structure fixture's head to
  `web/test/fixtures/head-snapshot.json` (a digest per read, in its line endings and with and without a type map), and the
  `normalize*` and `decode-fastatoms` tests. `reader-contract-read.test.ts` checks the frame-level `read` sections.
- `tests/readers/test_reader_audit4.py` and `tests/structure/test_reader_edge_parity.py`: framing edge cases against both languages.
- `tests/binary/test_ts_chemfiles.py` keeps the two-process GRO race test (the race is between processes, so it cannot run in one
  Vitest process).

## Twin

`src/gemmy/readers/` (`src/gemmy/readers/README.md`). Both meet one contract; the fixtures are the parity test. The
Python side may read through ASE, which has strict expected failures named by rule in `test_reader_contract.py`. The text
rules are written twice: `lammps-data.ts` / `lammps_data.py`, `read/structure/decode/dump.ts` / `lammps_dump.py`,
`species-text.ts` / `species_text.py`, `types.ts` / `typemap.py`.
