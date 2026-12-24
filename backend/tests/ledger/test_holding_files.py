"""Does the door name every file that holds a range of days, and refuse one it cannot read?

`ledger/holding_files.py` answers which files hold a row of some days and
writes nothing, so the tree is built once for the module and shared by every
test that only reads it; a test that breaks a file first works on a copy of its
own.

The tree is the census `ledger/_every_tier.py` files through the door, so its
days sit in a year file, a month file, daily files and raw files.
"""

from __future__ import annotations

import shutil
from pathlib import Path

import pytest

from idhazh import ledger
from idhazh.contracts.file_envelope import Period, Tier

from ._every_tier import CENSUS, QUIET_DAY, RAW_DAYS, a_census_in_every_tier

pytestmark = pytest.mark.contract


@pytest.fixture(scope="module")
def every_tier(tmp_path_factory: pytest.TempPathFactory) -> Path:
    """The census in every kind of file, built once, and its state root."""
    return a_census_in_every_tier(tmp_path_factory.mktemp("every-tier"))


def a_copy(state: Path, under: Path) -> Path:
    """The built tree copied to a folder of its own, and the copy's state root."""
    shutil.copytree(state.parent, under)
    return under / ledger.STATE_DIRNAME


def test_every_kind_of_file_that_holds_a_day_of_the_range_is_named(every_tier: Path) -> None:
    """A raw day, a daily file, a month file and a year file, each with the days it covers.

    Raw files first, then daily, monthly and yearly. A day whose daily file
    counts no row, and a day no file covers, are named by nothing.
    """
    days = ["2025-12-20", "2026-01-22", "2026-02-10", QUIET_DAY, RAW_DAYS[0], "2027-01-01"]

    held = ledger.find_holding_files(every_tier, CENSUS, days)

    assert [(found.tier, found.period, found.covers, found.days) for found in held] == [
        (Tier.RAW, None, RAW_DAYS[0], (RAW_DAYS[0],)),
        (Tier.COMPACT, Period.DAILY, "2026-02-10", ("2026-02-10",)),
        (Tier.COMPACT, Period.MONTHLY, "2026-01", ("2026-01-22",)),
        (Tier.COMPACT, Period.YEARLY, "2025", ("2025-12-20",)),
    ]
    assert all(found.path.is_file() for found in held)


def test_an_index_that_cannot_be_read_is_refused_rather_than_read_as_empty(
    every_tier: Path, tmp_path: Path
) -> None:
    """A reader passes over an unreadable index; a prune that did would leave the rows behind."""
    state = a_copy(every_tier, tmp_path / "copy")
    ledger.compact_index_path(state, CENSUS, Period.MONTHLY).write_text(
        "{not an index", encoding="utf-8"
    )

    with pytest.raises(ValueError, match="cannot be read"):
        ledger.find_holding_files(state, CENSUS, ["2026-01-22"])


def test_an_index_entry_whose_file_is_gone_is_refused_by_name(
    every_tier: Path, tmp_path: Path
) -> None:
    """An index that counts rows in a file nobody can open says the rows cannot be taken."""
    state = a_copy(every_tier, tmp_path / "copy")
    month = ledger.compact_file(state, CENSUS, Period.MONTHLY, "2026-01")
    assert month is not None
    month.unlink()

    with pytest.raises(ValueError, match="names 2026-01 and no file holds it"):
        ledger.find_holding_files(state, CENSUS, ["2026-01-22"])


@pytest.mark.parametrize("day", ["2026-1-22", "20260122", "2026-01"])
def test_an_invalid_utc_day_is_refused_before_a_selected_index_is_read(
    tmp_path: Path, day: str
) -> None:
    """Invalid input wins over a malformed selected index, not just a path error."""
    state = tmp_path / "state"
    index = ledger.compact_index_path(state, CENSUS, Period.DAILY)
    index.parent.mkdir(parents=True)
    index.write_text("{not an index", encoding="utf-8")

    with pytest.raises(ValueError, match="cannot be read"):
        ledger.find_holding_files(state, CENSUS, ["2026-01-22"])

    with pytest.raises(ValueError, match="is not a YYYY-MM-DD UTC day"):
        ledger.find_holding_files(state, CENSUS, [day])
