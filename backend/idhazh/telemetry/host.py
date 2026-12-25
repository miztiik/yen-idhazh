"""When did one named process start, so that its identity can be pinned?"""

from __future__ import annotations

from pathlib import Path
from typing import Final

PROC: Final = Path("/proc")
_PROC_READ_LIMIT_BYTES: Final = 1 << 20
# Linux stat field 22, counted from the state after the parenthesized name.
_PROC_START_TIME_AFTER_COMM: Final = 19


def process_start_ticks(pid: int | None) -> int | None:
    """Pin only the named process; a missing or unverified identity stays unknown."""
    if pid is None or pid <= 0:
        return None
    try:
        with (PROC / str(pid) / "stat").open("rb") as reading:
            raw = reading.read(_PROC_READ_LIMIT_BYTES + 1)
    except (FileNotFoundError, ProcessLookupError, PermissionError, NotADirectoryError):
        return None
    if len(raw) > _PROC_READ_LIMIT_BYTES:
        return None
    pid_text, _, stat = raw.partition(b" (")
    _, closing, tail = stat.rpartition(b")")
    if pid_text != str(pid).encode("ascii") or not closing:
        return None
    cells = tail.split()
    if len(cells) <= _PROC_START_TIME_AFTER_COMM:
        return None
    ticks = cells[_PROC_START_TIME_AFTER_COMM]
    return int(ticks) if ticks.isdigit() else None

