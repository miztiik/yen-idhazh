"""Which tree makes one wake expire a year, pack finished years, close a month and pack new days?

Temporary: both implementations of the compaction wake it, so this file is deleted with the
Python task. The packed periods are filed through the Python ledger door, and every index
names each period since the oldest one, so no step finds a gap.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import date
from pathlib import Path
from typing import Final

from idhazh.contracts.file_envelope import Period
from idhazh.contracts.ledger_index import CompactEntry, EntryState

from .test_compaction import a_packed_file, a_pass, an_index, filed, quiet_days

#: The day of the wake: 2026 is past its thirty-six months, 2027 and 2028 are finished years
#: still held by their months, October 2029 is due to close and the last days of 2029 are new.
EVERY_STEP_TODAY: Final = date(2030, 1, 2)
MONTHS: Final = tuple(
    f"{year}-{month:02d}" for year in (2027, 2028, 2029) for month in range(1, 13)
)[:33]


def _entries(files: dict[str, Path], covers: tuple[str, ...]) -> list[CompactEntry]:
    """Each period with its own file, or looked at and holding no row."""
    return [
        CompactEntry(covers=held, rows=1, bytes=files[held].stat().st_size)
        if held in files
        else CompactEntry(covers=held, rows=0, bytes=0, state=EntryState.EMPTY)
        for held in covers
    ]


def one_wake_of_every_step(root: Path, wake: Callable[[], None]) -> list[Path]:
    """One file a period that holds rows, and the raw days the wake is to pack."""
    year = {"2026": a_packed_file(root, Period.YEARLY, "2026", "2026-03-05")}
    months = {
        month: a_packed_file(root, Period.MONTHLY, month, f"{month}-05")
        for month in ("2027-06", "2029-09")
    }
    days = {
        day: a_packed_file(root, Period.DAILY, day, day) for day in ("2029-10-05", "2029-10-20")
    }
    an_index(root, Period.YEARLY, _entries(year, ("2026",)))
    an_index(root, Period.MONTHLY, _entries(months, MONTHS))
    indexed = tuple(entry.covers for entry in quiet_days("2029-10-01", "2029-12-29"))
    an_index(root, Period.DAILY, _entries(days, indexed))
    new = [filed(root, a_pass(day)) for day in ("2029-12-30", "2029-12-31")]
    return [*year.values(), *months.values(), *days.values(), *new]
