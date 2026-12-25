"""Does the canary pack its fixture ledgers the way the gardener packs production?

The canary's `state/` sits in a tree of its own rather than at the repository
root, and the gardener's compaction declarations name `state/...` folders. So
the compaction packs the tree that holds that `state/`: run over the repository,
it would pack the repository's own ledgers and leave the fixture days raw.
"""

from __future__ import annotations

from pathlib import Path

import pytest

from idhazh import config
from idhazh.contracts.council_run_record import CouncilRunRecord
from idhazh.contracts.feed_health import FeedHealthRow
from idhazh.contracts.file_envelope import Period
from idhazh.contracts.ledger_index import CompactIndex
from idhazh.contracts.ledger_name import LedgerName
from utilities import build_canary_day


def ledger_prefix(which: LedgerName) -> tuple[str, ...]:
    for family in config.load().ledgers.families:
        for entry in family.ledgers:
            if entry.name == which:
                return entry.prefix
    raise AssertionError(f"{which.value} is not registered")


def compact_index_path(state: Path, which: LedgerName, period: Period) -> Path:
    return state / "compact" / Path(*ledger_prefix(which)) / "index" / f"{period.value}.json"


def compact_path(state: Path, which: LedgerName, period: Period, covers: str) -> Path:
    parts = covers.split("-")
    leaf = parts.pop()
    folders = parts if parts else [leaf]
    return (
        state
        / "compact"
        / Path(*ledger_prefix(which))
        / period.value
        / Path(*folders)
        / f"{leaf}.parquet"
    )


def test_the_fixture_ledgers_pack_and_keep_a_later_raw_write(
    tmp_path: Path,
) -> None:
    """`canary/` stands for the tree the canary builds.

    Each ledger given a fixture row is packed. A new ledger with no row still
    initializes its indexes so a later pass can distinguish it from a lost index.
    The later raw write verifies backend storage independently of site staging.
    The config lent to the tree for the pack is given back, so none is published.
    """
    state = tmp_path / "canary" / "state"
    state.mkdir(parents=True)

    filed = build_canary_day.file_published_fixture_rows(state)
    build_canary_day.pack_fixture_ledgers(state)
    build_canary_day.file_unpacked_fixture_day(state)

    assert not (tmp_path / "canary" / "config").exists()
    assert filed, "the fixture files rows into some published ledgers"
    for which in build_canary_day.PACKED_LEDGERS:
        for period in Period:
            held = CompactIndex.read(compact_index_path(state, which, period))
            assert (held.ledger, held.period) == (which, period)
            assert held.expired_through is None
            if which not in filed:
                assert held.period_entries == []

    raw_day = state / "raw" / "item-health" / build_canary_day.UNPACKED_DATE.replace("-", "/")
    assert raw_day.is_dir()
    assert list(raw_day.glob("*.parquet"))
    assert not (
        state / "raw" / "item-health" / "index" / f"{build_canary_day.UNPACKED_DATE}.json"
    ).exists()


def test_the_canary_feed_results_reach_the_packed_days_the_voices_page_reads(
    tmp_path: Path,
) -> None:
    """The page reads feed results from packed days alone, so each canary day is packed.

    Filed by the canary's own builder and packed by the call the build makes, then
    read back day by day: every row it filed is in a packed file, and none twice.
    """
    state = tmp_path / "canary" / "state"
    filed = build_canary_day.health(state)

    build_canary_day.pack_fixture_ledgers(state)

    days = (build_canary_day.YESTERDAY, build_canary_day.DATE)
    for day in days:
        packed = compact_path(state, LedgerName.FEED_HEALTH, Period.DAILY, day)
        assert packed.is_file(), f"{day} was not packed"
    rows = build_canary_day.read_ledger_rows(
        state, LedgerName.FEED_HEALTH, list(days), model=FeedHealthRow
    )
    assert len(rows) == filed
    assert len({(row.run_id, row.feed_id) for row in rows}) == filed


def test_published_council_records_keep_completed_and_failed_steps(tmp_path: Path) -> None:
    state = tmp_path / "state"
    build_canary_day.file_published_fixture_rows(state)
    which = LedgerName.COUNCIL_RUN_RECORDS
    date = build_canary_day.DATE
    filed = build_canary_day.read_ledger_rows(
        state, which, [date], model=CouncilRunRecord
    )

    build_canary_day.pack_fixture_ledgers(state)

    packed = build_canary_day.read_ledger_rows(
        state, which, [date], model=CouncilRunRecord
    )
    assert packed == filed
    assert sorted((row.outcome.value, row.fault) for row in packed) == [
        ("completed", None),
        ("failed", "raised"),
    ]
    assert all(row.started_at == f"{date}T22:04:11Z" for row in packed)


def test_canary_packing_does_not_initialize_over_a_lost_yearly_index(tmp_path: Path) -> None:
    """A genuinely established fixture tree keeps the production lost-expiry refusal."""
    state = tmp_path / "canary" / "state"
    state.mkdir(parents=True)
    build_canary_day.pack_fixture_ledgers(state)
    which = build_canary_day.PACKED_LEDGERS[0]
    compact_index_path(state, which, Period.YEARLY).unlink()
    with pytest.raises(RuntimeError, match=r"index/yearly\.json is missing"):
        build_canary_day.pack_fixture_ledgers(state)
