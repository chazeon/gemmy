# The frame scanner, Python mirror

The spec is `web/src/scan/README.md` (with the types in `web/src/scan/types.ts`). This folder implements that spec
in Python. It is a mirror, not a second design: the grammar, the states, the errors and the canonical text are the
spec's, and a change to the grammar is made in both places, in the same commit series.

The files mirror `web/src/scan/` one for one, so a diff reads side by side:

| Python (this folder) | TypeScript (`web/src/scan/`) | Holds |
|---|---|---|
| `lines.py` | `lines.ts` | the line rule, the BOM skip |
| `classify.py` | `classify.ts` | blank, fields, `match_header` (tri-state), `dump_header` |
| `log.py` | `log.ts` | `FrameLog`, the cut policy |
| `driver.py` | `driver.ts` | the lookahead loop, the cursor |
| `sniff.py` | `sniff.ts` | format by content |
| `extxyz.py` | `extxyz.ts` | the extended XYZ machine |
| `dump.py` | `dump.ts` | the LAMMPS dump machine |
| `xdatcar.py` | `xdatcar.ts` | the XDATCAR machine |
| `frame_text.py` | `frame-text.ts` | the canonical frame text |

## The one public job

```python
def last_complete_frame(data: bytes, name: str) -> FrameText
```

It reads the whole file as bytes and pushes it once with `final=True`. It returns the last complete frame. It raises
the same framing error the TypeScript scanner raises, as `FrameError` with `frame` and `text`, and `message` is
`f"{name}: {text}"`. Its users are ASE, the fastatoms binding and `record.py`.

```python
@dataclass(frozen=True)
class FrameText:
    # The canonical text of the last complete frame (LF, the rules of FrameTextOf in web/src/scan/types.ts).
    text: str
    # The dump TIMESTEP number; None for extxyz and xdatcar.
    timestep: int | None
    # The complete frames in the file: text is frame `frames`, and the page's "kept N frames" note uses it.
    frames: int
    # True when a cut last frame was dropped (ScanEnd.droppedTail).
    dropped_tail: bool
```

## Rules that the mirror keeps

- Offsets are file offsets, and the BOM is skipped on the first push but counted.
- Line breaks: LF, CRLF or a lone CR. No `splitlines` (the spec's line rule).
- Errors are raised at the line that decides them, in the same order as in TypeScript.
- Import rule: the `readers/*.py` row of `tests/test_import_boundaries.py` (no ASE, numpy, scipy, pydantic, tyro or
  fastatoms at module level). The scanner needs only the standard library, so it follows that row too.
