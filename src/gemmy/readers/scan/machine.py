"""What a machine is given for one line (web/src/read/scan/machine.ts, ScanStep): the window (`window[0]` is the line),
`end` (the window's last line is the last line of the input), and the frame log. The driver makes one per step."""

from __future__ import annotations

from dataclasses import dataclass

from .lines import Line
from .log import FrameLog


@dataclass(frozen=True, slots=True)
class ScanStep:
    window: list[Line]
    end: bool
    log: FrameLog
