# The frame scanner: the spec

The one spec for the frame grammar. It is implemented in `web/src/read/scan/` and mirrored in
`src/gemmy/readers/scan/` (see that folder's README). The types are in `types.ts`. This file restates the parts the machines need. The shared
rules, machine tables and decisions below specify the current grammar.

Files (each has a mirror of the same name in `src/gemmy/readers/scan/`):
`lines.ts` (line rule), `classify.ts` (blank, fields, numbers, `matchHeader`, `dumpHeader`), `log.ts` (`FrameLog`, the cut
policy; `FrameError` is in `types.ts` here and `log.py` in Python), `machine.ts` (the machine contract), `driver.ts` (the
lookahead loop, `createScanner`), `sniff.ts` (format by content), `extxyz.ts`, `dump.ts`, `xdatcar.ts` (the machines).
TypeScript-only helpers: `bytes.ts` (byte matchers) and `governing.ts` (external XDATCAR header lookup).

## Shared rules

- **Line rule.** A line ends at LF, CRLF or a lone CR. A CR that is the last byte of a push waits for the next byte
  unless `final`. The unterminated last line counts only at `final`. A line's offset is its first byte; a frame's
  `end` is just past its last line, including its terminator when present. No `splitlines`, in either language. `\v` and `\f` are not
  field separators.
- **BOM.** The scanner skips a UTF-8 BOM at byte zero, including one split across pushes, and counts it in offsets. A BOM at the start of any other line is text: it
  is kept in that line's content (the decoder does not strip it).
- **Blank** is a line of spaces and tabs only. A blank line is never a row.
- **Fields** are separated by spaces or tabs, and so is every trim: a line's text loses its leading and trailing spaces
  and tabs and nothing else (S5), so `\v`, `\f` and Unicode spaces stay in a value and make it not a number. The
  scanner decides every line on its bytes and decodes no text (`bytes.ts`): keywords, counts, reals and the Properties
  value are matched byte by byte, and a label or title is kept as its bytes. Invalid UTF-8 is never an error (i).
- **Numbers** (S3). The scanner has two number forms and no others (no sign on counts, no hex, `Infinity`, `NaN` or
  underscores). The grammar applies only where the scanner reads a number:
  - an integer is `[0-9]+`, with no exponent: the counts (ITEM: NUMBER OF ATOMS, the XDATCAR counts line), the TIMESTEP
    value, and the Properties widths of an extended XYZ comment. TypeScript accumulates each integer token in `BigInt` before converting it to `Number`. Python saturates a count of
    2^64 or more at 2^64: no frame has that many rows, so its frame never completes, and no error is raised for the count;
  - a real is `[+-]?([0-9]+(\.[0-9]*)?|\.[0-9]+)([eEdD][+-]?[0-9]+)?`, and it is read only where matchHeader needs one:
    the XDATCAR header's scale line and its three lattice rows. The exponent letter may be Fortran's `D` as well as `E`
    (`1.0D0` and `0.1d+01` are reals; the owner's decision). A real cut short at the end of the input (a prefix, T1) is
    an exact prefix of that grammar: at most one dot, and an exponent only after a mantissa with a digit (`.e5` is not a
    prefix, `1.e5` is a real). So `D`, `1.1.` and `0.10.1` are not prefixes, and `1`, `1.`, `1e` and `+` are.
  - the atom-row values of an extended XYZ and a dump are counted by fields and never parsed by the scanner; reading
    their values is the reader's, outside this spec.
- **Driver with lookahead.** A machine declares a lookahead `L`: 0 for extxyz and dump, 7 for XDATCAR, 8 for sniffing.
  The window is the line and its `L` lines after it, and the driver hands the window to the machine only when one more
  complete line exists after it, or `final` is set. So a window's last line is the last line of the input only at
  `final`, and only when no line follows it: that is the `atEnd` the machine is given (`at_end` in the Python scanner).
  A machine never restarts, and its state stays between pushes. This replaces every NEED_MORE. A machine with `L = 0`
  (extended XYZ, dump) is handed each complete line at once: its decision does not depend on the line after it, so it
  waits for nothing (T4). A machine with lookahead waits for the line past its window, as above.
- **Lines one at a time, no object per line.** The driver splits lines as the lookahead needs them, never a whole push
  up front. A line is a record in a ring of ten reused slots (the largest window and the line past it); its content is
  `data[from..to)`. Between pushes only the unprocessed bytes are carried (a copy from the first unprocessed line on),
  and the records in the ring are rebased onto the copy. A consumed or inactive record holds no view of the caller's
  bytes: when a push returns, the scanner keeps no reference to it (only the carried copy). A line is never split twice.
- **Row-skip path (A5).** A machine may declare `rows`: when the ring is empty, the driver asks it to consume the plain
  rows that follow, in one byte walk each, with no state object per row. It is the same state, not a second scanner. It
  stops before the row the line path decides: the last declared row of a frame, a short or wide row, an ITEM: line, or
  a remembered short row. The dump (ATOMS) and extended XYZ (ROWS) machines have it. The split and one-byte tests run
  both paths, since small pushes take the line path and whole pushes take the skip.
  The skip runs once the ring is empty: a row that sniffing queued is decided by the line path first, then the
  skip takes the rows after it (T5).
- **Cursor.** `cursor.offset` is the first byte of the first line not yet processed. Lines held for lookahead are not
  processed. A scanner resumed from a cursor is fed the bytes from `offset`, and its state is the machine states plus
  the FrameLog counters (all plain data).
- **Cut policy (`FrameLog`, `log.ts`).** The only place the policy lives. An unterminated last line is a cut line
  (Decided 24): it decides nothing, and a frame it would complete is kept only as the first frame.
  - A frame opens, then completes, or stays cut.
  - Opening a frame while the previous one is open and not complete throws
    `frame N is cut short, but only the last frame may be` (N is the previous frame).
  - At `final`, an open frame that is not complete is dropped and `end.droppedTail` is set.
  - A complete frame is emitted at the line that completes it, except an extended XYZ frame (see its section, S2).
    A later error discards nothing already emitted, including the frames the failing push completed before its error (the
    error's `emitted`, R45), but the read as a whole fails. If a shown trajectory read fails after frames are accepted, the
    page shows the error and keeps those frames seekable; if it fails before any frame is accepted, the page stops playback
    and leaves frame 1 on stage.
  - A file with no complete frame throws `no complete frame` with `frame` null.
- **Errors** are raised at the line that decides them, as `FrameError` (a class in `types.ts`, and `src/gemmy/readers/scan/log.py` in Python, with `frame` and `text`).
  The message is `${name}: ${text}`.
- **`matchHeader`** (XDATCAR, and sniffing) is tri-state: `yes`, `no`, or `prefix`. `prefix` means the lines run out
  inside a header that has at least its title and scale lines, and everything present matches. A window of one or two
  lines that is cut before its scale line is `no`. Prefix only happens at `final`, since the driver always gives 7 lines
  ahead otherwise. A configuration line cut short (its text, without spaces and tabs at either end, is a prefix of
  `Direct configuration=` or `Cartesian configuration=`, so `C` is one) is a prefix when it is the last line of a window
  and `atEnd` is set (the window's last line is the input's last line). Otherwise it is `no`.
- **Format by content** (`sniff.ts`) is the first state of the driver. It reads lines until it decides, and has no
  size limit. It uses the first non-blank line, and the blank lines before it (a header can start on one, f):
  1. A first non-blank line that starts `ITEM:` (after trim) is a dump.
  2. `matchHeader` at a blank line before the first non-blank line, or at that line, is `yes` or `prefix`: an XDATCAR.
     The XDATCAR machine reads the header from that line (START), so sniffing does not consume it.
  3. A count line followed by a comment line, and not a POSCAR (a scale number on line 2 with three lattice rows):
     extxyz. The POSCAR check reads from the first non-blank line as line 1: its scale is the line after it and its
     three lattice rows follow that (five lines from the first non-blank line). A blank line just before the first
     non-blank line is the POSCAR's title, as it is the XDATCAR's (START), so a blank-titled POSCAR shape is never
     extended XYZ: the file is a multi-frame row or none, and with no complete frame it is `no complete frame` (N3,
     fixture F3-extxyz-poscar-after-blank-title). Sniffing decides after 8 lines after
     the first non-blank line, or at `final` (Decided, 16). The TypeScript driver waits for one line past those 8 on
     non-final pushes; Python returns a dump at its first non-blank `ITEM:` line.
  4. Anything else is not a multi-frame row. The file has no complete frame: at `final` the scanner throws
     `no complete frame` (see Decided, 9).

## Machine: extended XYZ (`extxyz.ts`), L = 0

`n` is the declared count, `C` the columns (the sum of the `Properties=` widths, default 4), `f` a row's field count.
The comment is key=value pairs (T6), separated by spaces and tabs. A value is double or single quoted (a backslash
escapes the byte after it), a `{...}` or `[...]` group (nested groups count), or one word. Only a top-level key is a
key: `Properties=` inside a quoted value, or a key that ends in `Properties`, is not. `Properties` is the one key
the machine reads, through this one tokenizer. Its widths are integers (S3); a value with any other width cannot be
parsed (h). `VEC` lines are S2 below.

| State                            | Line                                                    | Action                                                                                                 | Next                         |
| -------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ---------------------------- |
| COUNT (no tail)                  | blank                                                   | stay                                                                                                   | COUNT (no tail)              |
| COUNT (tail k)                   | `VEC1`, `VEC2` or `VEC3` line, k < 3                    | part of the previous frame (S2): its end moves past this line, k+1                                     | COUNT (tail k+1)             |
| COUNT (tail)                     | any other line, blank included                          | the frame's tail ends; the line is handled below as COUNT (no tail)                                    | COUNT (no tail)              |
| COUNT                            | count line (`[0-9]+` alone)                             | open frame (start = this line), `n` = value                                                            | COMMENT                      |
| COUNT                            | other (a `VEC` line with no open tail, or a fourth one) | error `frame N should start with an atom count`, N = the count + 1                                     | error                        |
| COMMENT                          | any line, blank included                                | read `C`; unreadable `Properties` goes to BADPROPS (h). If `n = 0`, complete                           | ROWS(0), or COUNT (tail 0)   |
| ROWS(i), i<n                     | blank                                                   | skip                                                                                                   | ROWS(i)                      |
| ROWS(i)                          | bare integer (`[0-9]+` alone) and `f < C`               | R-f': the frame ends before this line, cut: cut-middle error                                           | error                        |
| ROWS(i)                          | row, previous row short                                 | error `frame N has a row with K fields, but its comment line names C columns` (R-a, K = the short one) | error                        |
| ROWS(i)                          | row, `f >= C`                                           | `i+1`. At `n`, complete                                                                                | COUNT (tail 0)               |
| ROWS(i)                          | row, `f < C`                                            | at `i+1 = n` the frame is cut; else remember "short"                                                   | TAILCUT, or ROWS(i+1, short) |
| TAILCUT                          | blank                                                   | skip                                                                                                   | TAILCUT                      |
| TAILCUT                          | count line                                              | cut-middle error                                                                                       | error                        |
| TAILCUT                          | any other line                                          | error `frame N should start with an atom count`, N = the count + 1                                     | error                        |
| BADPROPS                         | terminated line                                         | error `frame N's Properties cannot be read` (h)                                                        | error                        |
| COMMENT, ROWS, TAILCUT, BADPROPS | EOF                                                     | cut tail                                                                                               | end                          |

A frame's species are not framing (R-m). They are checked when the selected frame is parsed.

**S2, VEC lines.** Up to three lines starting `VEC1`, `VEC2` or `VEC3` (after any spaces and tabs, T7), directly after a
complete frame's rows (or its comment line when `n = 0`), belong to that frame: its `end` moves past them and they are part of its byte range.
No lookahead is needed: the machine stays in COUNT with a tail count. Any other line ends the tail (a blank line
included). A VEC line anywhere else is the usual atom-count error.

**Emission.** An extended XYZ frame is complete when its last row (or comment line) is read, but it is emitted at the
first line after its VEC lines (any line that is not a VEC line), or at `final`, not at its last row. Its `end` is the
byte after the last line it holds.

## Machine: LAMMPS dump (`dump.ts`), L = 0

`dumpHeader(line)`: the line's spaces and tabs are trimmed; `ITEM:`; then optional spaces and tabs; then a block name
matched on whole tokens (so `TIME` is not `TIMESTEP`), and the block's arguments (for ATOMS, the column names). So
`ITEM:ATOMS` and `ITEM: ATOMS` are the same block (e). `C` is the number of ATOMS columns.

A frame's bookkeeping: `step` (integer or none), `n` (count or none), `box` (lines read, of 3), `atoms` (none, or the
ATOMS state: `columns`, `rows`, `short`). A frame is **complete** when it has a step, an `n`, `box = 3`, ATOMS, and
`rows = n`. NUMBER OF ATOMS, BOX BOUNDS and ATOMS are held once per frame: a second one while the frame is open is an error (g); one with no frame open is skipped (the table). It is emitted at the line that makes it complete (a row, the
third box line, the count, the step, or the ATOMS header when `n = 0`). The block order is free before ATOMS, but ATOMS
must come after the count.

"A frame is open" means the FrameLog has one, that is, it is begun and not completed.

**Blocks:** a block's body is the lines after its `ITEM:` line, up to the next `ITEM:` line. Blank lines are skipped in
every body.

States: TS, NUM, BOX, ATOMS, SKIP (the body of TIME, UNITS, EXTRA, any other block, and the frame-less text).

Rules that apply in every state except TS, NUM and BOX (which reject an ITEM line), for an `ITEM:` line:

| Block           | Action                                                                                                                                                                           | Next  |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| TIMESTEP        | No frame open: begin one. Else if the frame has a step or ATOMS: cut-middle error. Else it belongs to this frame                                                                 | TS    |
| TIME, UNITS     | No frame open: begin one. Else if the frame has ATOMS: cut-middle error. Else it belongs to this frame                                                                           | SKIP  |
| NUMBER OF ATOMS | No frame open: skip. Else                                                                                                                                                        | NUM   |
| BOX BOUNDS      | No frame open: skip. Else                                                                                                                                                        | BOX   |
| ATOMS           | No frame open: skip. Else if `n` is not known: error `frame N has an ITEM: ATOMS block before its ITEM: NUMBER OF ATOMS`. Else the ATOMS state with its columns (a settle check) | ATOMS |
| any other       | Belongs to the frame before it, or to no frame: skip                                                                                                                             | SKIP  |

| State | Line                               | Action                                                                                                       | Next              |
| ----- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------ | ----------------- |
| TS    | blank                              | skip                                                                                                         | TS                |
| TS    | `[0-9]+` alone                     | `step` = value; settle                                                                                       | SKIP              |
| TS    | any other line, or an `ITEM:` line | error `frame N has an ITEM: TIMESTEP block with no number`                                                   | error             |
| NUM   | blank                              | skip                                                                                                         | NUM               |
| NUM   | `[0-9]+` alone                     | `n` = value; settle                                                                                          | SKIP              |
| NUM   | any other line, or an `ITEM:` line | error `frame N has an ITEM: NUMBER OF ATOMS block with no count`                                             | error             |
| BOX   | blank                              | skip                                                                                                         | BOX               |
| BOX   | non-blank, not `ITEM:`             | `box` + 1; at 3, settle, and the block's extra lines are skipped                                             | BOX, or SKIP at 3 |
| BOX   | `ITEM:` line                       | error `frame N has a BOX BOUNDS block with K lines, but it needs 3` (K = `box`)                              | error             |
| ATOMS | blank                              | skip                                                                                                         | ATOMS             |
| ATOMS | `ITEM:` line                       | the block ends; the line is handled by the table above                                                       | —                 |
| ATOMS | row, with a remembered short row   | error `frame N has a row with K fields, but its ITEM: ATOMS names C columns` (K = the remembered `f`)        | error             |
| ATOMS | row, `rows = n`                    | error `frame N has more atom rows than its ITEM: NUMBER OF ATOMS declares`                                   | error             |
| ATOMS | row of `f > C` (S1)                | error `frame N has a row with f fields, but its ITEM: ATOMS names C columns`, at once, the last row included | error             |
| ATOMS | row of `f = C`                     | `rows` + 1; settle                                                                                           | ATOMS             |
| ATOMS | row of `f < C` (S1)                | remember `short` = f. At `rows + 1 = n` the frame is cut at EOF; the next row decides it (R-a)               | ATOMS             |
| SKIP  | `ITEM:` line                       | the table above                                                                                              | —                 |
| SKIP  | any other line                     | skip (extra BOX lines, EXTRA bodies, TIME and UNITS bodies, the text of no frame)                            | SKIP              |
| any   | EOF                                | cut, if a frame is open (dropped); else end                                                                  | end               |

"Settle" means: if the frame is open and complete, emit it, with `end` after the line being read.

**End of a dump frame.** A frame is emitted at the line that completes it, and its `end` is the byte after that line.
Lines of the frame that come later (EXTRA blocks, extra BOX lines) are not in `[start, end)`.

## Machine: XDATCAR (`xdatcar.ts`), L = 7

A **header** at line `h` (`matchHeader`, window = lines `h` to `h+7`):

- the scale line is `h+1` and is a real (S3);
- three lattice rows are `h+2..h+4`, each three reals;
- VASP 4: counts at `h+5`, configuration line at `h+6`;
- VASP 5: species at `h+5`, counts at `h+6`, configuration line at `h+7`.

The title (line `h`) may be anything, blank included. Counts are integers (`[0-9]+` fields). A configuration line
(S4) is `Direct configuration=` or `Cartesian configuration=`, first after optional spaces and tabs, with the `=`
required, the words spelled as VASP writes them. What follows the `=` is not read, so `Direct configuration=` alone
(N2) is a configuration line. A header's byte range runs from its title line through its counts line's terminator. `n`, a frame's row count, is the sum of its counts. Rows are non-blank lines, and each has at least 3
fields.

**matchHeader's order** (its cost matters: it runs on every ROWS line). First the configuration pre-check: when the
window has lines `h+6` and `h+7`, and neither can be a configuration line (whole or prefix), the answer is `no` (cheap, checks the byte at the
start of two lines). Only then the numeric lines (scale, lattice, counts). A title alone, or a title and a line that
is not a scale line, is `no`.

States: START, HEADER(left), ROWS(i, short?), AFTER, TAILCUT (the frame is cut, nothing more is expected).

| State                   | Line                                                   | Action                                                                                                                       | Next                      |
| ----------------------- | ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| START                   | `matchHeader` yes at the line sniffing handed over (f) | header starts here (a blank title is a title, R19a): begin the frame at this line                                            | HEADER                    |
| START                   | any other line                                         | skip. At `final` with no header, the file has no complete frame                                                              | START                     |
| HEADER(left), left > 0  | any line                                               | a header line: `left` - 1                                                                                                    | HEADER(left-1)            |
| HEADER(0)               | the configuration line                                 | the frame's rows start after it, its header governs it                                                                       | ROWS(0)                   |
| HEADER(0), n = 0        | the configuration line                                 | the frame has no rows: it is complete at this line, its `end` after it (as a zero-atom extended XYZ or dump frame is)        | AFTER                     |
| ROWS(i)                 | `matchHeader` yes                                      | cut-middle error                                                                                                             | error                     |
| ROWS(i)                 | terminated configuration line                          | cut-middle error                                                                                                             | error                     |
| ROWS(i)                 | prefix                                                 | cut tail (at `final`): the frame is cut and dropped                                                                          | TAILCUT                   |
| ROWS(i)                 | blank                                                  | skip                                                                                                                         | ROWS(i)                   |
| ROWS(i), short absent   | row, `f ≥ 3`, `i+1 < n`                                | `i+1`                                                                                                                        | ROWS(i+1)                 |
| ROWS(n-1), short absent | row, `f ≥ 3`                                           | complete; emit; the frame's `end` is after this line                                                                         | AFTER                     |
| ROWS(i)                 | row, `f < 3`                                           | remember short                                                                                                               | ROWS(i, short)            |
| ROWS(i, short)          | row                                                    | error `frame N has a row with K fields, but each row has 3 fields` (K = the remembered `f`)                                  | error                     |
| ROWS(i, short)          | blank, `matchHeader` yes or prefix, configuration line | as for ROWS(i) (EOF is a cut)                                                                                                | as for ROWS(i)            |
| AFTER                   | `matchHeader` yes, blank title included                | a frame with its own header (R19a, the blank line decides it): begin the frame at this line; it becomes the governing header | HEADER                    |
| AFTER                   | configuration line                                     | fixed-cell frame: begins at this line, governed by the last header (with n = 0, complete at this line, as HEADER(0))         | ROWS(0), or AFTER (n = 0) |
| AFTER                   | prefix                                                 | the new frame begins here and is cut (R-i): at `final` it is dropped                                                         | TAILCUT                   |
| AFTER                   | blank                                                  | skip                                                                                                                         | AFTER                     |
| AFTER                   | any other non-blank line with a line after it          | error `frame N has more atom rows than its counts line gives (C)` (C = `n`; N = the complete frame)                          | error                     |
| TAILCUT                 | any line                                               | skip                                                                                                                         | TAILCUT                   |
| any                     | EOF                                                    | cut, if a frame is open (dropped); else end                                                                                  | end                       |

A "cut tail" at `final` is the file ending inside a frame or inside a header; `droppedTail` is set. A header whose
title is blank starts at the blank line in START and AFTER (the window is checked there, not after the blank skip).

**Bytes of an XDATCAR frame.** The governing header is the range `header` (title through counts, its blank title
included). For a variable-cell frame the header is its own, inside the span, and the body (the configuration line and
rows) starts at `header.end`. For a fixed-cell frame the header lies before the span, and the span starts at the
configuration line.

## Frame bytes (all formats)

A frame is its byte range `[start, end)`, and the scan contract reports no text for it. The decoders read those bytes
directly. A dump or extxyz frame is its lines from `start` to
`end`. An XDATCAR frame is its `header` range and its body.

## Decided here

1. **Dump end.** A dump frame is emitted at its completing line, with `end` after that line.
2. **Dump block order and blocks outside a frame.** Within a frame, ITEM: NUMBER OF ATOMS comes before ITEM: ATOMS, as
   LAMMPS writes it. An ATOMS block before the frame's count is an error, so rows are checked as they arrive. BOX BOUNDS
   and TIMESTEP may come in any order before ATOMS. A block before the first leading block (TIME, UNITS or TIMESTEP)
   belongs to no frame and is skipped. A non-blank line outside any block is skipped.
3. **Dump TIME and UNITS bodies** are skipped, like the bodies of other blocks.
4. **Dump short rows (S1).** A row with fewer fields than the ATOMS columns is short; a short row followed by another row
   of its frame is the R-a error, and a leading block or EOF makes the frame cut. A row with more fields than the columns
   is the R-a error at once, the last row included.
5. **Dump NUMBER OF ATOMS with no count** gives an error worded like the TIMESTEP one.
6. **XDATCAR ROWS checks `matchHeader` and the configuration line on every non-blank and blank line** before a row is
   counted. A header or configuration line where rows are expected is the cut-middle error.
7. **XDATCAR row width** is at least 3 fields; the R-a wording uses `3` as its C.
8. **The no-frame text** is `no complete frame` (the contract's substring), with `frame` null.
9. **Not a multi-frame row.** A file that sniffing rules out (step 4) has no complete frame, so at `final` the scanner
   throws `no complete frame` with `frame` null, as any file with no complete frame does. No file gives
   `{frames: 0, droppedTail: false}`: `end` always comes from the cut policy's close.
10. **Blank XDATCAR title after a frame (R19a).** In AFTER, a blank line is first tried as a header title (yes decides
    it), and only then skipped. Without this, a frame with a blank title after a complete frame would read as surplus
    rows (fixture U-A4-R-c-xdatcar-blank-title-last).
11. **Prefix needs two lines.** A tail of one line (a title alone) is `no` for matchHeader (R-i counts two lines or
    more). In AFTER, a non-blank line that is the file's last line is still a cut tail (Decided 26), not a surplus row.
12. **The atom-count frame number.** "should start with an atom count" names the frame that should start there: the
    count + 1. The surplus-row error of XDATCAR names the complete frame that owns the rows.
13. **Last row of a file.** A terminated row that is the last line of the file is `no` for matchHeader (its window has
    no scale line), so the row completes its frame; it is not a prefix. An unterminated one follows Decided 24.
14. **Blank rows.** Blank lines inside a dump or extended XYZ span are not rows: the decoders skip them. A blank
    extended XYZ comment line and a blank XDATCAR title are kept.
15. **Leading `#` and other text.** Sniffing reads the first non-blank line only. A `#` line (or any line that is not an
    ITEM: line, a count line or a header) before a dump's first ITEM: line is not a dump: the file is not a
    multi-frame row, and the scanner throws the no-frame error (Decided 9).
16. **Sniff waits.** The driver holds 8 lines after the first non-blank line, and one line past them, before it decides (or the push is
    final), so the decision sees the whole window: a count line and a comment line are enough to rule out a dump or an
    XDATCAR, and the POSCAR check needs five lines. Nothing is decided on a shorter window except at `final`.
17. **Blank XDATCAR title after a frame.** In AFTER, the header check (yes) comes before the blank-line skip, as the table
    says (its first row for blank lines). A blank title is therefore read as a header, not skipped.
18. **Frame bytes.** A frame is its byte range (and, for XDATCAR, its header range); the scan contract carries no frame
    text, and the decoders read the bytes. The format of a `FrameRef` is read from the ref: a header range means XDATCAR,
    a timestep means a dump, and neither means extended XYZ. The three are exclusive by construction.
19. **ITEM: block name (e).** After `ITEM:`, optional spaces and tabs, then the block name: `ITEM:ATOMS` and
    `ITEM: ATOMS` are the same block. Only spaces and tabs are whitespace here (S5), so `ITEM:` then a vertical tab
    then `ATOMS` names no block, and the frame is not complete.
20. **XDATCAR START (f).** A header starts at line 0, or at the blank line just before the first content line (a
    blank title after leading blank lines), or at the first content line. Sniffing finds it: a header on a blank line
    needs its scale line after it, so that line is the first content line, and the blank line is the one before it.
    The XDATCAR machine then reads the header from the line sniffing handed over. Fixture
    U-A5-R-h-xdatcar-blank-title-leading-blanks (three blank lines, then a header).
21. **Repeated dump block (g).** NUMBER OF ATOMS, BOX BOUNDS and ATOMS are held once per frame. A second one in the
    frame is an error naming it: `frame N has a second ITEM: <BLOCK> block`, N the frame. The shared scanner rejects a
    repeated block before either Python backend decodes the dump. Other blocks (TIME,
    UNITS, EXTRA) may repeat.
22. **Unreadable extxyz Properties (h).** A comment whose `Properties=` has a width that is not an integer (S3) cannot
    be parsed. The next line decides: if it is terminated, the error `frame N's Properties cannot be read`; if the comment
    is the last of the bytes, or the next line is unterminated, the frame is a cut tail like any other (`droppedTail`). The machine never crashes on it.

23. **Invalid UTF-8 (i).** The scanner reads a title, a comment, a header or an ITEM: line as bytes, so invalid UTF-8 in
    one is never an error. The readers decode such text with U+FFFD for each invalid byte.

24. **Unterminated last line (T1).** Only the final push can end in a line with no terminator, and the end of the file
    may have clipped it. So at the final push such a line is a cut line, in every machine:
    - It raises no framing error (a clipped line decides nothing).
    - A frame it would complete is kept only as frame 1 (`log.keeps`): a file whose only frame ends on it is read, and a
      later frame that it would end is cut, so it is dropped with `droppedTail` set. That covers a row, the comment of a
      frame with no atoms, an ATOMS or BOX line that completes a dump frame, and an XDATCAR row.
    - A frame it would begin is begun and stays open, so it is dropped with `droppedTail` set. That covers a dump ITEM:
      line that is an opener (TIMESTEP, TIME, UNITS) or the start of one (`ITEM: TIMEST`), and an XDATCAR line after a
      complete frame that is not a header, a configuration line or blank.
    - An unterminated VEC line of a frame after the first drops that frame (its tail is cut, and no frame is emitted
      from it). In frame 1 it extends the frame as usual.
    - A blank line cuts nothing. Any other unterminated last line is the start of something cut (rule A below).
    - In a header, an unterminated line that fails its position but could be the start of the line the header needs
      (a scale or lattice field, or an integer count) is a prefix, not `no`. A configuration line cut short is a prefix as
      before.
    - The row-skip path never consumes an unterminated line; the line path decides it.
      The exception keeps a file whose only frame is read: "1" "c" "Fe 0 0 0" without its final newline is one frame.
      Made exact after the integration fuzz (the rules, as worded in the triage; the code block keeps the spacing):

    ```text
    A  A non-blank unterminated last line is the start of something cut: droppedTail is true.
    B  If that line could continue the frame before it (extxyz: a prefix of VEC1, VEC2 or VEC3 — a bare "V" included — while
       that frame has fewer than three VEC lines), that frame is dropped too, unless it is the file's only frame (then it is
       kept, the exception). A dump frame is complete at its last row; a cut ITEM prefix after it starts a cut next frame
       (rule A), it does not drop the complete frame.
    C  A blank unterminated last line (spaces or tabs only) changes nothing: frames already complete stay, droppedTail false.
    D  (Replaced by Decided 25.) A header prefix at final after an incomplete frame was the cut-middle error.
    D' (Replaced by Decided 25.) A strict configuration-line prefix at final after an incomplete frame was the cut-middle
       error.
    ```

25. **A cut tail after an incomplete frame (replaces D and D').** Where rows are expected, a header prefix (matchHeader's
    prefix), or an unterminated configuration line (cut short, such as `C`, `D` or `C `, or whole), runs to the end of the
    file, so it is the cut tail: the incomplete frame before it is dropped with `droppedTail`, and no error is raised. A
    configuration line is never an atom row. Only a whole header, or a terminated whole configuration line, there is the
    cut-middle error. Why: a job killed while writing cuts a row after its first number, and the row
    before it then reads as a title with the cut number as its scale's prefix; about a fifth of the cut offsets of real
    XDATCAR files refused the whole file (fastatoms' reader-switch audit, 2026-11-30). Either reading drops the same
    frame. Fixtures F2-xdatcar-header-prefix-after-cut-frame, F2-xdatcar-config-prefix-after-cut-frame,
    F3-xdatcar-row-cut-after-first-number, F3-xdatcar-config-c-after-cut-rows, F3-xdatcar-config-c-after-complete-frame,
    F3-xdatcar-config-prefix-trailing-space and F3-xdatcar-full-config-line-unterminated (its only frame is the cut
    one, so it has no complete frame).
26. **The last line after a complete XDATCAR frame.** In AFTER, a non-blank line that is the file's last line (it has no
    lookahead) may be the first line of the next header, cut there: it begins a frame that is cut (`droppedTail`), not
    the surplus-row error. A surplus row followed by another line is still the error (U-A4-R-c-xdatcar-surplus-row).
    Fixture F3-xdatcar-lone-title-after-frame.
27. **A blank unterminated last line is no line.** Decided 24C says it changes nothing; the line splitter makes that exact
    by not making it a line at all, so every machine sees the file end at the last terminator and judges the lines before
    it as at a clean end. Why: VASP indents the scale, lattice and counts lines, so a variable-cell XDATCAR cut inside
    those leading spaces left a whitespace-only last line; the header lines before it then read as surplus rows and the
    whole file was refused (about 4% of cut offsets, fastatoms' audit, 2026-11-30). Now they are a header prefix: frame 1
    is kept with `droppedTail`. Fixture F3-xdatcar-cut-in-header-indent.
28. **Sniff: a terminated bare `Direct` is no XDATCAR evidence.** When sniffing, only an unterminated last line can be a cut
    prefix of `Direct configuration=` (or a header prefix, as Decided 25 says). So a terminated bare `Direct` as the last
    line of the text is a complete line, a POSCAR's coordinate-mode line, and sniff does not call the file an XDATCAR on
    it. Inside an XDATCAR read (the format is already known), a last line that is a prefix of the configuration line is a
    cut tail, terminated or not, exactly as Decided 25 says: either way the frame has no coordinates, so the file is cut
    off. The frame is dropped, the frames before it are kept, and the file is truncated. Why: a complete `Direct` line is a
    POSCAR's coordinate-mode line, and treating it as XDATCAR evidence made a POSCAR head sniff as XDATCAR. Fixtures
    D28-poscar-head-direct-terminated (sniff is not XDATCAR; the sniff unit test in `tests/scan/test_scan_units.py` pins it,
    as the scan's own error is the same either way), D28-xdatcar-config-direct-terminated-cut-tail (a cut tail, frame 1
    kept) and D28-xdatcar-config-direct-unterminated (the same cut without its newline: a cut tail, frame 1 kept).
    The Python driver runs a window once one line past it is held, as the TS driver does, so `at_end` is known for a
    terminated last line too.

## Open points

None. The XDATCAR lookahead is 7 (the header's span, line `h` to `h+7`), as in the design's section 2.

## Out of scope

Follows the 2026-11-29 triage (design §2) and the amendments (S5).

- R-k: a 4-line box, `1.0` as an atom count. Unknown or extra lines are skipped.
- R-n: sniff limits (no line-count rule).
- R-o: `myProperties=`, vertical tabs, Unicode whitespace.
- Hardening against random byte flips and adversarial files; no caps on line length or on values above 2^53 (S5).
- Wording of errors for malformed files outside the contract fixtures (the fuzzer compares error class and frame).
- ids above 2^53 (R16).
- Formats other than the five (R14 stays as it is).
