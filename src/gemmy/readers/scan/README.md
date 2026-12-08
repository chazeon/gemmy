# The frame scanner, Python mirror

The spec is `web/src/read/scan/README.md` (with the types in `web/src/read/scan/types.ts`). This folder implements that spec
in Python. It is a mirror, not a second design: the grammar, the states, the errors and the canonical text are the
spec's, and a change to the grammar is made in both places, in the same commit series.

The core scanner modules have counterparts in both languages, so a diff reads side by side:

| Python (this folder) | TypeScript (`web/src/read/scan/`) | Holds |
|---|---|---|
| `lines.py` | `lines.ts` | the line rule, the BOM skip |
| `classify.py` | `classify.ts` | blank, fields, `match_header` (tri-state), `dump_header` |
| `log.py` | `log.ts` | `FrameLog`, the cut policy |
| `machine.py` | `machine.ts` | `ScanStep`, the per-line input passed to each machine |
| `driver.py` | `driver.ts` | the lookahead loop, the cursor |
| `sniff.py` | `sniff.ts` | format by content |
| `extxyz.py` | `extxyz.ts` | the extended XYZ machine |
| `dump.py` | `dump.ts` | the LAMMPS dump machine |
| `xdatcar.py` | `xdatcar.ts` | the XDATCAR machine |
| `frame_text.py` | (Python only) | converts byte ranges into the canonical frame text for the Python readers |

## The one public job

```python
def first_complete_frame(data: bytes, name: str) -> FrameText
```

It reads the whole file as bytes, pushes it once and then calls `finish()`. It returns the first complete frame (R4). It raises
the same framing error the TypeScript scanner raises, as `FrameError` with `frame` and `text`, and `message` is
`f"{name}: {text}"`. Its direct callers are `lammps_dump.py`, `extxyz.py` and `xdatcar.py`.

```python
@dataclass(frozen=True)
class FrameText:
    # The canonical LF text of the first complete frame, built by `frame_text.py`.
    text: str
    # The dump TIMESTEP number; None for extxyz and xdatcar.
    timestep: int | None
    # The number of complete frames in the file.
    frames: int
    # True when a cut last frame was dropped (ScanEnd.droppedTail).
    dropped_tail: bool
```

## Rules that the mirror keeps

- Offsets are file offsets, and the BOM is skipped on the first push but counted.
- Line breaks: LF, CRLF or a lone CR. No `splitlines` (the spec's line rule).
- Errors are raised at the line that decides them, in the same order as in TypeScript.
- Import rule: the `readers/scan/*.py` rule in `tests/always/test_import_boundaries.py` forbids ASE, NumPy, SciPy,
  Pydantic, tyro and fastatoms in every scope. The scanner needs only the standard library.
