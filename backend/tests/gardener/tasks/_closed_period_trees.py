"""Which trees do the month, year and re-open parity cases plant?

Temporary: both implementations of the compaction wake these trees, so this file is deleted with
the Python task. Each plant writes through the Python ledger door, wakes the Python compaction
first where a case needs periods packed, and returns the files it left for the wake compared.
"""

from __future__ import annotations

from collections.abc import Callable
from pathlib import Path
from typing import Final

from idhazh import ledger
from idhazh.contracts.file_envelope import Period
from idhazh.contracts.ledger_index import CompactEntry, CompactIndex
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.visual_prune import VisualPruneRow

from .test_compaction import a_packed_file, a_pass, an_index, filed, quiet_days
from .test_compaction_years import (
    COMPACTION,
    MONTHS_OF_2026,
    a_finished_year,
    index_entries,
    month_file,
    without_june,
)

VISUALS: Final = LedgerName.VISUAL_PRUNES
type Wake = Callable[[], None]


def _state(root: Path) -> Path:
    return root / ledger.STATE_DIRNAME


def _packed(root: Path, period: Period, covers: str) -> Path:
    found = ledger.compact_file(_state(root), VISUALS, period, covers)
    assert found is not None, f"the planting wake packed no file for {covers}"
    return found


def _days_packed(root: Path, wake: Wake, *days: str) -> list[Path]:
    for day in days:
        filed(root, a_pass(day))
    wake()
    return [_packed(root, Period.DAILY, day) for day in days]


def _unnamed(root: Path, day: str) -> None:
    """Drop one day's entry from the daily index, as an index restored from an older commit."""
    index = ledger.compact_index_path(_state(root), VISUALS, Period.DAILY)
    entries = CompactIndex.read(index).period_entries
    an_index(root, Period.DAILY, [entry for entry in entries if entry.covers != day])


def a_closing_month(root: Path, wake: Wake) -> list[Path]:
    return _days_packed(root, wake, "2026-07-05", "2026-07-20")


def a_month_with_days_missing(root: Path, wake: Wake) -> list[Path]:
    """A hole in the index, a day file gone and a day file nobody can read."""
    first, hole, gone, broken = _days_packed(
        root, wake, "2026-07-05", "2026-07-10", "2026-07-15", "2026-07-20"
    )
    _unnamed(root, "2026-07-10")
    hole.unlink()
    gone.unlink()
    broken.write_bytes(b"not a ledger file\n")
    return [first, broken]


def a_month_a_late_file_holds(root: Path, wake: Wake) -> list[Path]:
    days = _days_packed(root, wake, "2026-07-05", "2026-07-20")
    return [*days, filed(root, a_pass("2026-07-20", run="9"))]


def a_held_month_with_an_unnamed_day(root: Path, wake: Wake) -> list[Path]:
    """A day file no entry names beside a late raw file: the month waits and takes the file in."""
    days = a_month_a_late_file_holds(root, wake)
    _unnamed(root, "2026-07-05")
    return days


def a_month_written_before_its_indexes(root: Path, wake: Wake) -> list[Path]:
    """What a pass that wrote the month file and stopped before its indexes leaves."""
    days = _days_packed(root, wake, "2026-07-05", "2026-07-20")
    daily = ledger.compact_index_path(_state(root), VISUALS, Period.DAILY)
    held = {path: path.read_bytes() for path in [daily, *days]}
    wake()
    for path, data in held.items():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    an_index(root, Period.MONTHLY, [])
    return [*days, _packed(root, Period.MONTHLY, "2026-07")]


def a_month_file_that_disagrees(root: Path, wake: Wake) -> list[Path]:
    days = _days_packed(root, wake, "2026-07-05", "2026-07-20")
    return [*days, a_packed_file(root, Period.MONTHLY, "2026-07", "2026-07-05")]


def _closed_august(
    root: Path, *, lost: tuple[str, ...] = (), quiet_through: str = "2026-09-18"
) -> Path:
    """August closed by hand, with the daily index quiet from September on.

    A wake on 2026-09-20 names late raw files only from 2026-08-21, and closes August only from
    mid-October, so no wake can leave a closed month the next one re-opens.
    """
    month = a_packed_file(root, Period.MONTHLY, "2026-08", "2026-08-05")
    entry = CompactEntry(covers="2026-08", rows=1, bytes=month.stat().st_size, lost_days=list(lost))
    an_index(root, Period.MONTHLY, [entry])
    an_index(root, Period.DAILY, quiet_days("2026-09-01", quiet_through))
    an_index(root, Period.YEARLY, [])
    return month


def late_files_into_a_closed_month(root: Path, wake: Wake) -> list[Path]:
    """Two attempts of one unit and a second unit on one day, and a day recorded lost."""
    month = _closed_august(root, lost=("2026-08-30",))
    return [
        month,
        filed(root, a_pass("2026-08-25")),
        filed(root, a_pass("2026-08-25", before=2000), attempt=2),
        filed(root, a_pass("2026-08-25", run="2")),
        filed(root, a_pass("2026-08-30")),
    ]


def unreadable_late_files(root: Path, wake: Wake) -> list[Path]:
    month = _closed_august(root)
    good = filed(root, a_pass("2026-08-25"))
    cut = good.with_name("cut-short.parquet")
    cut.write_bytes(good.read_bytes()[: good.stat().st_size // 2])
    notes = good.with_name("notes.txt")
    notes.write_bytes(b"not a ledger file\n")
    return [month, good, cut, notes]


def only_an_unreadable_late_file(root: Path, wake: Wake) -> list[Path]:
    month = _closed_august(root)
    notes = _state(root) / "raw" / VISUALS.value / "2026" / "08" / "25" / "notes.txt"
    notes.parent.mkdir(parents=True)
    notes.write_bytes(b"not a ledger file\n")
    return [month, notes]


def a_late_file_for_a_month_gone(root: Path, wake: Wake) -> list[Path]:
    _closed_august(root).unlink()
    return [filed(root, a_pass("2026-08-25"))]


def a_late_file_for_an_unreadable_month(root: Path, wake: Wake) -> list[Path]:
    month = _closed_august(root)
    month.write_bytes(b"not a ledger file\n")
    return [month, filed(root, a_pass("2026-08-25"))]


def a_late_file_before_new_days(root: Path, wake: Wake) -> list[Path]:
    month = _closed_august(root, quiet_through="2026-09-16")
    late = ("2026-08-25", "2026-09-17", "2026-09-18")
    return [month, *(filed(root, a_pass(day)) for day in late)]


def a_refused_reopen_before_a_new_day(root: Path, wake: Wake) -> list[Path]:
    month = _closed_august(root, quiet_through="2026-09-17")
    month.write_bytes(b"not a ledger file\n")
    return [month, filed(root, a_pass("2026-08-25")), filed(root, a_pass("2026-09-18"))]


def late_files_over_the_day_cap(root: Path, wake: Wake) -> list[Path]:
    month = _closed_august(root)
    return [month, *(filed(root, a_pass("2026-08-25", run=run)) for run in ("1", "2", "3"))]


def a_finished_year_of_months(root: Path, wake: Wake) -> list[Path]:
    """2026 held as twelve month files beside January 2027, every day since quiet."""
    a_finished_year(root.parent).rename(root)
    return [month_file(root, month) for month in [*MONTHS_OF_2026, "2027-01"]]


def a_year_with_an_unreadable_month(root: Path, wake: Wake) -> list[Path]:
    held = a_finished_year_of_months(root, wake)
    month_file(root, "2026-06").write_bytes(b"not a ledger file\n")
    entries = [
        CompactEntry(
            covers=month,
            rows=2,
            bytes=month_file(root, month).stat().st_size,
            set_aside=2 if month == "2026-03" else 0,
        )
        for month in [*MONTHS_OF_2026, "2027-01"]
    ]
    index_entries(root, Period.MONTHLY, entries)
    return held


def a_year_with_a_month_file_gone(root: Path, wake: Wake) -> list[Path]:
    """June's entry names a file that is gone."""
    held = a_finished_year_of_months(root, wake)
    gone = month_file(root, "2026-06")
    gone.unlink()
    return [path for path in held if path != gone]


def a_year_missing_a_month(root: Path, wake: Wake) -> list[Path]:
    held = a_year_with_a_month_file_gone(root, wake)
    without_june(root)
    return held


def a_year_missing_a_month_a_raw_day_waits_in(root: Path, wake: Wake) -> list[Path]:
    return [*a_year_missing_a_month(root, wake), filed(root, a_pass("2026-06-10"))]


def a_year_with_a_month_no_entry_names(root: Path, wake: Wake) -> list[Path]:
    held = a_finished_year_of_months(root, wake)
    without_june(root)
    return held


def a_year_file_no_entry_names(root: Path, wake: Wake) -> list[Path]:
    held = a_finished_year_of_months(root, wake)
    months = [month_file(root, month) for month in MONTHS_OF_2026]
    own = ledger.persist_period(
        _state(root),
        [row for path in months for row in ledger.load_stored([path], model=VisualPruneRow)],
        model=VisualPruneRow,
        ledger=VISUALS,
        period=Period.YEARLY,
        covers="2026",
        identity=COMPACTION,
        built_from=len(months),
    )
    return [*held, own]
