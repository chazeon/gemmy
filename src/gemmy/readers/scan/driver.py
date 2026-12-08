"""The driver (web/src/read/scan/README.md, Driver with lookahead): feeds lines to the format's machine, holding each
line
until
the machine's lookahead is there or the push is final. Format by content is its first state. A machine never restarts,
and its state stays between pushes. `first_complete_frame` is the public job: the whole file, one final push."""

from __future__ import annotations

import copy
from collections import deque
from dataclasses import dataclass
from itertools import islice

from . import dump, extxyz, xdatcar
from .classify import is_blank
from .frame_text import frame_text
from .lines import Line, Lines
from .log import FrameLog, FrameRef, ScanEnd
from .machine import ScanStep
from .sniff import DUMP, EXTXYZ, UNDECIDED, XDATCAR, Sniffer

MACHINES = {DUMP: dump, EXTXYZ: extxyz, XDATCAR: xdatcar}


@dataclass(frozen=True)
class ScanCursor:
    """Where a scanner stands. `offset` is the first byte of the first line not yet processed. `row` is None until the
    format is decided. `state` is the machine's state and the open frame, as they were before that line."""

    offset: int
    frames: int
    row: str | None
    state: object


@dataclass(frozen=True)
class FrameText:
    """The first complete frame of a file: its canonical text, its dump timestep, the complete frames in the file and
    whether a cut last frame was dropped."""

    text: str
    timestep: int | None
    frames: int
    dropped_tail: bool


class Scanner:
    def __init__(self, name: str, cursor: ScanCursor | None = None) -> None:
        self._held: deque[Line] = deque()
        self._sniffer = Sniffer()
        self._row: str | None = UNDECIDED
        self._state: object = None
        self._log = FrameLog(name)
        self._end: ScanEnd | None = None
        if cursor is None:
            self._lines = Lines(0, bom_checked=False)
        else:
            self._lines = Lines(cursor.offset, bom_checked=cursor.row is not None or cursor.offset > 0)
            if cursor.row is not None:
                machine_state, open_frame = cursor.state
                self._row = cursor.row
                self._state = copy.deepcopy(machine_state)
                completed = cursor.frames - (open_frame is not None)
                self._log = FrameLog(name, cursor.frames, completed, copy.deepcopy(open_frame))

    @property
    def row(self) -> str | None:
        return None if self._row is UNDECIDED else self._row

    @property
    def end(self) -> ScanEnd | None:
        return self._end

    @property
    def cursor(self) -> ScanCursor:
        offset = self._held[0].start if self._held else self._lines.offset
        if self.row is None:
            return ScanCursor(offset, self._log.frames, None, None)
        return ScanCursor(
            offset, self._log.frames, self.row, (copy.deepcopy(self._state), copy.deepcopy(self._log.open))
        )

    def push(self, data: bytes) -> list[FrameRef]:
        """Takes the next bytes; returns the frames that complete in them, in file order."""
        for line in self._lines.feed(data, final=False):
            self._take(line)
        return self._drain()

    def finish(self) -> list[FrameRef]:
        """Takes the end of the input (an unterminated last line is a cut line) and returns the frames that complete in
        it, in file order. The scanner's end is set."""
        last: Line | None = None
        for line in self._lines.feed(b"", final=True):
            self._take(line)
            last = line
        self._decide(final=True)
        self._run(final=True)
        if self.row == EXTXYZ:
            extxyz.eof(self._state, self._log)
        if last is not None and not last.terminated:
            self._log.drop_cut(last.end)
            # Rule A (Decided 24): a non-blank unterminated last line is the start of something cut, unless it ends
            # a kept frame (driver.ts push).
            if not is_blank(last.body) and self._log.kept != last.end:
                self._log.cut_tail()
        self._end = self._log.finish()
        return self._drain()

    def _drain(self) -> list[FrameRef]:
        emitted, self._log.emitted = self._log.emitted, []
        return emitted

    def _take(self, line: Line) -> None:
        """Holds the line, then decides and runs the machine on the lines that have their window. The decision and the
        steps never wait for the final push: a line is held only until its window is there."""
        if self._row is UNDECIDED and is_blank(line.body) and not self._sniffer.has_text:
            # Before the first text line the held lines are blank, and only the last of them can be the title of an
            # XDATCAR header (the sniff's lead line), so the earlier ones are dropped.
            self._held.clear()
        self._held.append(line)
        # An unterminated line is the last line of the file: it ends the input, as the final push does.
        ends = not line.terminated
        if self._row is UNDECIDED:
            self._sniffer.add(line)
            self._decide(final=ends)
        self._run(final=ends)

    def _decide(self, final: bool) -> None:
        if self._row is UNDECIDED:
            verdict = self._sniffer.decide(final)
            if verdict is not UNDECIDED:
                self._row = verdict
                if verdict is not None:
                    self._state = MACHINES[verdict].State()

    def _run(self, final: bool) -> None:
        """Runs the machine on the held lines while their window is complete. At the end of the input (`final`) the
        window that reaches the last held line is the last window, so every held line is run."""
        if self.row is None or self._row is UNDECIDED:
            return
        machine = MACHINES[self._row]
        # A window runs once one line past it is held (as web/src/read/scan/driver.ts does), so `at_end` is known from
        # the
        # held lines and a window at the end of a terminated file is not run before the end is seen.
        ahead = 1 if machine.LOOKAHEAD == 0 else machine.LOOKAHEAD + 2
        while self._held and (len(self._held) >= ahead or final):
            window = list(islice(self._held, machine.LOOKAHEAD + 1))
            end = final and len(self._held) <= machine.LOOKAHEAD + 1
            for _ in range(machine.step(self._state, ScanStep(window, end, self._log))):
                self._held.popleft()


def create_scanner(name: str, cursor: ScanCursor | None = None) -> Scanner:
    """A scanner for the file called `name`, from its start or resumed from a cursor."""
    return Scanner(name, cursor)


def first_complete_frame(data: bytes, name: str) -> FrameText:
    """The first complete frame of a multi-frame file (R4: the page and the Python single read show frame 1): one
    final push of the whole file, so an error in a later frame is still raised. A cut last frame is dropped."""
    scanner = create_scanner(name)
    frames = scanner.push(data) + scanner.finish()
    first = frames[0]
    header = None if first.header is None else data[first.header.start : first.header.end]
    text = frame_text(scanner.row, data[first.start : first.end], first, header)
    return FrameText(
        text=text, timestep=first.timestep, frames=scanner.end.frames, dropped_tail=scanner.end.dropped_tail
    )
