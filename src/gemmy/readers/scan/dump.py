"""The LAMMPS dump machine (web/src/read/scan/README.md, Machine: LAMMPS dump). Lookahead 0. A frame's blocks are its
ITEM
lines and their bodies; a frame is emitted at the line that completes it (Decided here, 1)."""

from __future__ import annotations

from dataclasses import dataclass

from .classify import count_value, dump_header, fields, is_blank, is_integer
from .lines import Line
from .log import FrameError, FrameLog
from .machine import ScanStep

LOOKAHEAD = 0
BOX_LINES = 3
LEADING_BLOCKS = ("TIME", "UNITS")
FRAME = "frame"
TS = "timestep"
NUM = "number"
BOX = "box"
ATOMS = "atoms"
SKIP = "skip"


@dataclass(slots=True)
class Bookkeeping:
    """One frame's counts: its step, declared count, box lines, whether its ATOMS block began, its row width and
    rows."""

    timestep: int | None = None
    n: int | None = None
    box: int = 0
    box_block: bool = False
    atoms: bool = False
    columns: int = 0
    rows: int = 0
    short: int | None = None

    def is_complete(self) -> bool:
        return (
            self.timestep is not None
            and self.n is not None
            and self.box == BOX_LINES
            and self.atoms
            and self.rows == self.n
        )


@dataclass(slots=True)
class State:
    mode: str = FRAME
    cur: Bookkeeping | None = None


def step(state: State, scan: ScanStep) -> int:
    """Processes the first line of the window; returns how many lines it consumed (always 1 here)."""
    line = scan.window[0]
    log = scan.log
    text = line.body.strip(b" \t")
    item = dump_header(text.decode("utf-8", errors="replace")) if text.startswith(b"ITEM:") else None
    if not line.terminated:
        if log.open is None and _opens_item(text):
            # A cut ITEM line that may open a frame: the frame is cut, and dropped at the end of the file. Its blocks
            # are read from its start, not from the block the previous frame ended in.
            _begin(state, line, log)
            state.mode = FRAME
        _cut_line(state, line, item, log)
    elif state.mode == TS:
        _timestep_value(state, line, item, log)
    elif item is not None:
        _item(state, line, item, log)
    else:
        _body(state, line, log)
    if log.open is not None and state.cur is not None and state.cur.is_complete():
        log.complete(line.end, state.cur.timestep)
    return 1


def _cut_line(state: State, line: Line, item, log: FrameLog) -> None:
    """T1 (Decided 24): an unterminated line raises nothing. It reads as the body or block it is, but an error it would
    raise is left out, and the log keeps a frame it completes only as the first frame (the drop at the end)."""
    if item is None:
        if state.mode == BOX:
            _body(state, line, log)
        elif state.mode == ATOMS:
            _cut_atoms_row(state, line, log)
        return
    if state.mode in (TS, NUM, BOX) or log.open is None:
        return
    name, args = item
    if name == "ATOMS" and state.cur.n is not None and not state.cur.atoms:
        state.cur.atoms = True
        state.cur.columns = len(args)
        state.mode = ATOMS


def _cut_atoms_row(state: State, line: Line, log: FrameLog) -> None:
    """An unterminated ATOMS row: it is the frame's last row when it has every column and no short row precedes it."""
    if is_blank(line.body):
        return
    cur = state.cur
    if cur.rows + 1 == cur.n and cur.short is None and len(fields(line.body)) == cur.columns:
        cur.rows += 1


def _opens_item(text: bytes) -> bool:
    """Whether a cut line is the start of an ITEM line (or is one): a non-empty prefix of `ITEM:`, or a line that starts
    with it."""
    return bool(text) and (text.startswith(b"ITEM:") or b"ITEM:".startswith(text))


def _timestep_value(state: State, line: Line, item, log: FrameLog) -> None:
    """The line after an ITEM: TIMESTEP: its number, blank lines aside."""
    if is_blank(line.body):
        return
    text = line.body.strip(b" \t")
    if item is not None or not is_integer(text):
        raise log.error(log.frames, f"frame {log.frames} has an ITEM: TIMESTEP block with no number")
    state.cur.timestep = int(text)
    state.mode = FRAME


def _item(state: State, line: Line, item, log: FrameLog) -> None:
    """An ITEM line: the leading blocks open or continue a frame, the others belong to the frame before them."""
    name, args = item
    if state.mode == NUM:
        raise log.error(log.frames, f"frame {log.frames} has an ITEM: NUMBER OF ATOMS block with no count")
    if state.mode == BOX:
        raise log.error(
            log.frames,
            f"frame {log.frames} has a BOX BOUNDS block with {state.cur.box} lines, but it needs {BOX_LINES}",
        )
    if name == "TIMESTEP":
        if log.open is None or state.cur.timestep is not None or state.cur.atoms:
            _begin(state, line, log)
        state.mode = TS
    elif name in LEADING_BLOCKS:
        if log.open is None or state.cur.atoms:
            _begin(state, line, log)
        state.mode = SKIP
    elif name == "NUMBER OF ATOMS":
        if log.open is None:
            state.mode = SKIP
        elif state.cur.n is not None:
            raise _second(log, name)
        else:
            state.mode = NUM
    elif name == "BOX BOUNDS":
        if log.open is None:
            state.mode = SKIP
        elif state.cur.box_block:
            raise _second(log, name)
        else:
            state.cur.box_block = True
            state.cur.box = 0
            state.mode = BOX
    elif name == "ATOMS":
        _atoms_block(state, args, log)
    else:
        state.mode = SKIP


def _second(log: FrameLog, block: str) -> FrameError:
    """The error for a block that a frame has already had: each of these blocks appears once in a frame."""
    return log.error(log.frames, f"frame {log.frames} has a second ITEM: {block} block")


def _begin(state: State, line: Line, log: FrameLog) -> None:
    log.begin(line.start)
    state.cur = Bookkeeping()


def _atoms_block(state: State, args: list[str], log: FrameLog) -> None:
    if log.open is None:
        state.mode = SKIP
        return
    if state.cur.atoms:
        raise _second(log, "ATOMS")
    if state.cur.n is None:
        raise log.error(log.frames, f"frame {log.frames} has an ITEM: ATOMS block before its ITEM: NUMBER OF ATOMS")
    state.cur.atoms = True
    state.cur.columns = len(args)
    state.mode = ATOMS


def _body(state: State, line: Line, log: FrameLog) -> None:
    if is_blank(line.body):
        return
    if state.mode == NUM:
        text = line.body.strip(b" \t")
        if not is_integer(text):
            raise log.error(log.frames, f"frame {log.frames} has an ITEM: NUMBER OF ATOMS block with no count")
        state.cur.n = count_value(text)
        state.mode = FRAME
    elif state.mode == BOX:
        state.cur.box += 1
        if state.cur.box == BOX_LINES:
            state.mode = SKIP
    elif state.mode == ATOMS:
        _atoms_row(state, line, log)


def _atoms_row(state: State, line: Line, log: FrameLog) -> None:
    cur = state.cur
    number = log.frames
    if not line.terminated:
        # T1: an unterminated row counts as the frame's last row only when it has every column; any other unterminated
        # row leaves the frame open, and the log drops it (dump.ts unterminatedRow).
        if cur.short is None and cur.rows + 1 == cur.n and len(fields(line.body)) == cur.columns:
            cur.rows += 1
        return
    if cur.short is not None:
        raise log.error(
            number, f"frame {number} has a row with {cur.short} fields, but its ITEM: ATOMS names {cur.columns} columns"
        )
    if cur.rows == cur.n:
        raise log.error(number, f"frame {number} has more atom rows than its ITEM: NUMBER OF ATOMS declares")
    width = len(fields(line.body))
    if width > cur.columns:
        raise log.error(
            number, f"frame {number} has a row with {width} fields, but its ITEM: ATOMS names {cur.columns} columns"
        )
    if width == cur.columns:
        cur.rows += 1
    else:
        cur.short = width
