# Scanner expectations (scan.expect.json)

The scanner-level expectation of a case, for the frame grammar in `web/src/read/scan/README.md` (design section 7.1). It
sits next to the case's input file. `expected.json` (the reader-level contract, read by `tests/readers/test_reader_contract.py`)
is not changed by it.

## Where it lives

- A case folder holds its input file, `expected.json`, and, once converted, `scan.expect.json`.
- The input is the one file that is neither `expected.json`, `scan.expect.json` nor `README.md`.
- Only three cases have a `scan.expect.json` so far. Track C converts the rest.

## Shape

A case with frames:

```json
{
  "frames": [
    {"number": 1, "timestep": 0, "start": 0, "end": 152, "canonical": "ITEM: TIMESTEP\n0\n..."}
  ],
  "droppedTail": false
}
```

A case with a framing error (the R15 case `R15-extxyz-cut-middle-frame` is the example; its file is not converted):

```json
{"error": {"frame": 2, "text": "frame 2 is cut short, but only the last frame may be"}}
```

Fields:
- `frames`: the complete frames in file order. Their `number` values are 1..n with no gap.
- `number`: from 1, the `FrameRef.number`.
- `timestep`: the dump TIMESTEP integer, or `null` for extxyz and xdatcar.
- `start`, `end`: file offsets (bytes, a BOM counted), `end` exclusive. Both are line boundaries.
- `canonical`: the canonical frame text, as `FrameTextOf` in `web/src/read/scan/types.ts` defines it. Written as a JSON
  string with `\n` escapes.
- `droppedTail`: `true` when the last frame was cut and dropped (`ScanEnd.droppedTail`).
- `error.frame`: the frame the error names, or `null` when no frame is named (the no-complete-frame case).
- `error.text`: the exact text of the error, after `name: `. It is compared for equality, not as a substring.

Offsets and canonical texts are worked out by hand from the file's bytes. A canonical text of a file with no blank
lines and LF endings is the bytes of its span, which is how the three converted cases were checked.

## What a harness checks

For each case, a scanner (TypeScript in node, Python in-process) is run in three ways, and each must give the same
result:
1. One push of the whole file, with `final` set.
2. Every two-part split of the file (the second push carries `final`).
3. One byte at a time.

For `frames`, the list of `(number, start, end, timestep, canonical)` must be equal, with the canonical text computed
by the frame text function. `droppedTail` must equal. For `error`, the thrown error's `frame` and `text` must be equal.

## The three converted cases

| Case | Format | Shape |
|---|---|---|
| `R3-dump-frames-vary` | LAMMPS dump | two frames, timesteps 0 and 1, the second is the last |
| `R19-xdatcar-variable-cell` | XDATCAR | three frames, each with its own header (variable cell) |
| `R24-extxyz-cut-last-row` | extended XYZ | two complete frames, the third cut (`droppedTail` true) |
