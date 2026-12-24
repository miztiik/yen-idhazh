"""How does a test build a census whose rows sit in every kind of file the ledger door keeps?

Through the door, never by hand. Rows are filed the way a run files them, through
`support.ledger.seed_item_health`, and each closed period's raw files are then
packed by the door's own writer into the file a compaction would leave: a year
file, a month file and daily files, each listed by its period's index, beside the
raw days not packed yet. Two months in the year prove that removing all rows of
one month removes one row group.
"""

from __future__ import annotations

from collections.abc import Sequence
from datetime import date, timedelta
from pathlib import Path
from typing import Final

from retention._trees import health_row
from support.ledger import seed_item_health

from idhazh import atomic_write, day_partition, ledger
from idhazh.contracts.file_envelope import Period
from idhazh.contracts.item_health import ItemHealthRow, ItemStage
from idhazh.contracts.ledger_index import CompactEntry, CompactIndex, EntryState
from idhazh.contracts.ledger_name import LedgerName

CENSUS: Final = LedgerName.ITEM_HEALTH

#: The days rows are filed under, by the kind of file each one sits in.
YEAR_DAYS: Final = ("2025-11-14", "2025-12-05", "2025-12-20")
MONTH_DAYS: Final = ("2026-01-08", "2026-01-22")
DAILY_DAYS: Final = ("2026-02-10", "2026-03-03")
RAW_DAYS: Final = ("2026-03-04", "2026-03-05")
FILED_DAYS: Final = (*YEAR_DAYS, *MONTH_DAYS, *DAILY_DAYS, *RAW_DAYS)

#: How many census rows each of those days holds.
ROWS_A_DAY: Final = 2

#: A day between two filed days that the daily index names with no row.
QUIET_DAY: Final = "2026-02-11"


def a_census_in_every_tier(root: Path) -> Path:
    """File the census under `root/state`, pack its closed periods, and return state."""
    state = root / ledger.STATE_DIRNAME
    for number, day in enumerate(FILED_DAYS):
        seed_item_health(
            state,
            day,
            [
                health_row(
                    day=day, run=1, number=number * ROWS_A_DAY + row, stage=ItemStage.PUBLISH
                )
                for row in range(ROWS_A_DAY)
            ],
        )
    # The daily index names every day from the first after the month file to the last packed one.
    first, last = date(2026, 2, 1), date.fromisoformat(DAILY_DAYS[-1])
    every_day = [
        (first + timedelta(days=step)).isoformat() for step in range((last - first).days + 1)
    ]
    entries = {
        Period.DAILY: [
            _packed(state, Period.DAILY, day, [[day]])
            if day in DAILY_DAYS
            else CompactEntry(covers=day, rows=0, bytes=0, state=EntryState.EMPTY)
            for day in every_day
        ],
        Period.MONTHLY: [_packed(state, Period.MONTHLY, "2026-01", [MONTH_DAYS])],
        # One row group for November and one for December.
        Period.YEARLY: [_packed(state, Period.YEARLY, "2025", [YEAR_DAYS[:1], YEAR_DAYS[1:]])],
    }
    for period, found in entries.items():
        index = CompactIndex.from_period_entries(ledger=CENSUS, period=period, entries=found)
        atomic_write.write_atomic(
            ledger.compact_index_path(state, CENSUS, period), index.to_json()
        )
    return state


def _packed(
    state: Path, period: Period, covers: str, groups: Sequence[Sequence[str]]
) -> CompactEntry:
    """Move the raw files of each group of days into one compact file, a row group a group."""
    taken = [ledger.list_raw_files(state, CENSUS, days=list(days)) for days in groups]
    raws = [raw for group in taken for raw in group]
    built = ledger.render_grouped_period(
        state,
        [ledger.load_stored([raw.path for raw in group], model=ItemHealthRow) for group in taken],
        model=ItemHealthRow,
        ledger=CENSUS,
        period=period,
        covers=covers,
        identity=raws[0].envelope.identity,
        built_from=len(raws),
    )
    atomic_write.write_atomic_bytes(built.path, built.data)
    for raw in raws:
        raw.path.unlink()
        day_partition.drop_empty_day_dirs(raw.path)
    return CompactEntry(covers=covers, rows=built.rows, bytes=len(built.data))
