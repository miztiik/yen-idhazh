"""Does build_live_snapshot settle bounded uncompacted tail days without touching state/?"""

from __future__ import annotations

import hashlib
import json
import shutil
from pathlib import Path
from typing import Final

import pytest
from gardener._garden import planner_raw_fixture
from support.paths import CONFIG_DIR

from idhazh import ledger
from idhazh.contracts.base import ServerJob
from idhazh.contracts.file_envelope import Format, Period, WriterIdentity
from idhazh.contracts.ledger_index import CompactEntry, CompactIndex
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.live_index import LiveIndex
from idhazh.contracts.seen import PublishedRow, SeenRow
from idhazh.ledger import live_snapshot

pytestmark = pytest.mark.contract

_GIT_SHA: Final = "a" * 40
_SHA_ONE: Final = "1" * 64
_SHA_TWO: Final = "2" * 64
_SHA_THREE: Final = "3" * 64
_SHA_FOUR: Final = "4" * 64


def _identity(
    day: str,
    *,
    run_number: int = 1,
    attempt: int = 1,
    shard: int = 0,
    producer: str = "assemble",
) -> WriterIdentity:
    return WriterIdentity(
        run_id=f"{day}-{run_number}",
        attempt=attempt,
        job=ServerJob.ASSEMBLE,
        shard=shard,
        producer=producer,
        git_sha=_GIT_SHA,
    )


def _write_compact_index(
    state_dir: Path,
    ledger_name: LedgerName,
    period: Period,
    covers_list: list[str],
) -> Path:
    entries = [
        CompactEntry(covers=covers, rows=1, bytes=128)
        for covers in covers_list
    ]
    index = CompactIndex.from_period_entries(
        ledger=ledger_name,
        period=period,
        entries=entries,
    )
    path = ledger.compact_index_path(state_dir, ledger_name, period)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(index.to_json(), encoding="ascii")
    return path


def _published_row(url_key: str, day: str, item_id: str) -> PublishedRow:
    return PublishedRow(
        version=PublishedRow.schema_version(),
        url_key=url_key,
        published_on=day,
        item_id=item_id,
    )


def _seen_row(url_key: str, first_seen_at: str, first_seen_run: str) -> SeenRow:
    return SeenRow(
        version=SeenRow.schema_version(),
        url_key=url_key,
        first_seen_at=first_seen_at,
        first_seen_run=first_seen_run,
    )


def _write_published(
    state_dir: Path,
    day: str,
    rows: list[PublishedRow],
    *,
    attempt: int = 1,
    run_number: int = 1,
) -> Path:
    written = ledger.persist(
        state_dir,
        rows,
        ledger=LedgerName.PUBLISHED,
        covers=day,
        identity=_identity(day, run_number=run_number, attempt=attempt),
        fmt=Format.PARQUET,
    )
    assert len(written) == 1
    return written[0]


def _write_seen(
    state_dir: Path,
    day: str,
    rows: list[SeenRow],
    *,
    attempt: int = 1,
) -> Path:
    written = ledger.persist(
        state_dir,
        rows,
        ledger=LedgerName.SEEN,
        covers=day,
        identity=_identity(day, attempt=attempt, producer="plan"),
        fmt=Format.PARQUET,
    )
    assert len(written) == 1
    return written[0]


def test_builds_uncompacted_tail_deduplicates_attempts_and_preserves_state(
    tmp_path: Path,
) -> None:
    state_dir = tmp_path / "state"
    out_dir = tmp_path / "out"

    # Compact through 2026-11-10.
    daily_idx = _write_compact_index(
        state_dir, LedgerName.PUBLISHED, Period.DAILY, ["2026-11-10"]
    )
    monthly_idx = _write_compact_index(state_dir, LedgerName.PUBLISHED, Period.MONTHLY, [])
    yearly_idx = _write_compact_index(state_dir, LedgerName.PUBLISHED, Period.YEARLY, [])

    # 2026-11-10 raw stray (at watermark) must not be emitted.
    raw_10 = _write_published(
        state_dir,
        "2026-11-10",
        [_published_row(_SHA_ONE, "2026-11-10", "ai-001")],
    )
    # 2026-11-11: attempt 1 wrote two rows; attempt 2 of same unit replaced it with one row.
    raw_11_a1 = _write_published(
        state_dir,
        "2026-11-11",
        [
            _published_row(_SHA_ONE, "2026-11-11", "ai-010"),
            _published_row(_SHA_TWO, "2026-11-11", "ai-011"),
        ],
        attempt=1,
    )
    raw_11_a2 = _write_published(
        state_dir,
        "2026-11-11",
        [_published_row(_SHA_THREE, "2026-11-11", "ai-012")],
        attempt=2,
    )
    # 2026-11-12: one row.
    raw_12 = _write_published(
        state_dir,
        "2026-11-12",
        [_published_row(_SHA_FOUR, "2026-11-12", "ai-020")],
    )

    before_bytes = {
        path: path.read_bytes()
        for path in (daily_idx, monthly_idx, yearly_idx, raw_10, raw_11_a1, raw_11_a2, raw_12)
    }

    result = live_snapshot.build_live_snapshot(
        state_dir=state_dir,
        output_dir=out_dir,
        config_dir=CONFIG_DIR,
        today="2026-11-12",
    )

    assert result.index_path == out_dir / "state" / "live" / "index.json"
    assert result.index_path.is_file()
    parsed = LiveIndex.from_json(result.index_path.read_text(encoding="utf-8"))
    assert parsed == result.index
    assert list(parsed.ledgers) == [LedgerName.PUBLISHED]

    record = parsed.ledgers[LedgerName.PUBLISHED]
    assert record.compact_through == "2026-11-10"
    assert [entry.covers for entry in record.days] == ["2026-11-11", "2026-11-12"]
    assert record.days[0].rows == 1
    assert record.days[1].rows == 1

    parquet_11 = out_dir / "state" / "live" / "published" / "2026" / "11" / "11.parquet"
    parquet_12 = out_dir / "state" / "live" / "published" / "2026" / "11" / "12.parquet"
    assert parquet_11.is_file()
    assert parquet_12.is_file()
    assert not (out_dir / "state" / "live" / "published" / "2026" / "11" / "10.parquet").exists()

    # Verify settled rows keep highest attempt (attempt 2 replaced attempt 1).
    settled_11 = ledger.load([parquet_11], model=PublishedRow)
    assert [row.url_key for row in settled_11] == [_SHA_THREE]
    assert hashlib.sha256(parquet_11.read_bytes()).hexdigest() == record.days[0].file_sha256
    assert parquet_11.stat().st_size == record.days[0].bytes

    settled_12 = ledger.load([parquet_12], model=PublishedRow)
    assert [row.url_key for row in settled_12] == [_SHA_FOUR]
    assert hashlib.sha256(parquet_12.read_bytes()).hexdigest() == record.days[1].file_sha256

    # state/raw/ and state/compact/ remain completely untouched.
    for path, expected in before_bytes.items():
        assert path.is_file()
        assert path.read_bytes() == expected


def test_evicts_newly_compacted_day_on_next_day(tmp_path: Path) -> None:
    state_dir = tmp_path / "state"
    out_day1 = tmp_path / "out-day1"
    out_day2 = tmp_path / "out-day2"

    _write_compact_index(state_dir, LedgerName.PUBLISHED, Period.DAILY, ["2026-11-10"])
    _write_published(
        state_dir,
        "2026-11-11",
        [_published_row(_SHA_ONE, "2026-11-11", "ai-101")],
    )
    _write_published(
        state_dir,
        "2026-11-12",
        [_published_row(_SHA_TWO, "2026-11-12", "ai-102")],
    )

    first = live_snapshot.build_live_snapshot(
        state_dir=state_dir,
        output_dir=out_day1,
        config_dir=CONFIG_DIR,
        today="2026-11-12",
    )
    assert [d.covers for d in first.index.ledgers[LedgerName.PUBLISHED].days] == [
        "2026-11-11",
        "2026-11-12",
    ]

    # Gardener compacts 2026-11-11 overnight; now today is 2026-11-13.
    _write_compact_index(
        state_dir, LedgerName.PUBLISHED, Period.DAILY, ["2026-11-10", "2026-11-11"]
    )
    second = live_snapshot.build_live_snapshot(
        state_dir=state_dir,
        output_dir=out_day2,
        config_dir=CONFIG_DIR,
        today="2026-11-13",
    )
    record = second.index.ledgers[LedgerName.PUBLISHED]
    assert record.compact_through == "2026-11-11"
    assert [d.covers for d in record.days] == ["2026-11-12"]
    assert not (out_day2 / "state" / "live" / "published" / "2026" / "11" / "11.parquet").exists()
    assert (out_day2 / "state" / "live" / "published" / "2026" / "11" / "12.parquet").is_file()


def test_uncompacted_ledger_builds_live_days_with_null_watermark(tmp_path: Path) -> None:
    state_dir = tmp_path / "state"
    out_dir = tmp_path / "out"

    _write_seen(
        state_dir,
        "2026-11-12",
        [_seen_row(_SHA_ONE, "2026-11-12T06:00:00Z", "2026-11-12-1")],
    )

    result = live_snapshot.build_live_snapshot(
        state_dir=state_dir,
        output_dir=out_dir,
        config_dir=CONFIG_DIR,
        today="2026-11-12",
    )
    assert list(result.index.ledgers) == [LedgerName.SEEN]
    record = result.index.ledgers[LedgerName.SEEN]
    assert record.compact_through is None
    assert [d.covers for d in record.days] == ["2026-11-12"]
    assert (out_dir / "state" / "live" / "seen" / "2026" / "11" / "12.parquet").is_file()


def test_max_tail_days_bounds_scanned_days_when_gardener_is_behind(tmp_path: Path) -> None:
    state_dir = tmp_path / "state"
    out_dir = tmp_path / "out"
    custom_config = tmp_path / "config"
    custom_config.mkdir()
    shutil.copyfile(CONFIG_DIR / "ledgers.json", custom_config / "ledgers.json")
    app_payload = json.loads((CONFIG_DIR / "idhazh.json").read_text(encoding="utf-8"))
    app_payload["ledger"]["live_max_tail_days"] = 2
    (custom_config / "idhazh.json").write_text(json.dumps(app_payload), encoding="utf-8")

    # Compact watermark is 10 days behind; raw files exist for 09, 10, 11, 12.
    _write_compact_index(state_dir, LedgerName.PUBLISHED, Period.DAILY, ["2026-11-02"])
    for day, item in (
        ("2026-11-09", "ai-209"),
        ("2026-11-10", "ai-210"),
        ("2026-11-11", "ai-211"),
        ("2026-11-12", "ai-212"),
    ):
        _write_published(
            state_dir,
            day,
            [_published_row(_SHA_ONE, day, item)],
        )

    result = live_snapshot.build_live_snapshot(
        state_dir=state_dir,
        output_dir=out_dir,
        config_dir=custom_config,
        today="2026-11-12",
    )
    assert result.index.max_tail_days == 2
    record = result.index.ledgers[LedgerName.PUBLISHED]
    assert record.compact_through == "2026-11-02"
    assert [d.covers for d in record.days] == ["2026-11-11", "2026-11-12"]
    assert not (out_dir / "state" / "live" / "published" / "2026" / "11" / "10.parquet").exists()
    assert not (out_dir / "state" / "live" / "published" / "2026" / "11" / "09.parquet").exists()


def test_unreadable_raw_file_increments_set_aside_while_readable_rows_settle(
    tmp_path: Path,
) -> None:
    state_dir = tmp_path / "state"
    out_dir = tmp_path / "out"

    good = _write_published(
        state_dir,
        "2026-11-12",
        [_published_row(_SHA_ONE, "2026-11-12", "ai-301")],
    )
    # Place a corrupt raw file beside the valid file on 12Nov.
    corrupt_12 = good.parent / "corrupt-file.parquet"
    corrupt_12.write_bytes(b"not-a-valid-parquet-file")

    # Place a day with ONLY an unreadable file (11Nov) -> 0 settled rows, skipped.
    only_corrupt_dir = ledger.raw_root(state_dir, LedgerName.PUBLISHED) / "2026" / "11" / "11"
    only_corrupt_dir.mkdir(parents=True, exist_ok=True)
    (only_corrupt_dir / "broken.parquet").write_bytes(b"corrupt")

    result = live_snapshot.build_live_snapshot(
        state_dir=state_dir,
        output_dir=out_dir,
        config_dir=CONFIG_DIR,
        today="2026-11-12",
    )
    record = result.index.ledgers[LedgerName.PUBLISHED]
    assert [d.covers for d in record.days] == ["2026-11-12"]
    assert record.days[0].rows == 1
    assert record.days[0].set_aside == 1
    assert corrupt_12.is_file()
    assert not (out_dir / "state" / "live" / "published" / "2026" / "11" / "11.parquet").exists()


def test_planner_ledger_settles_in_isolated_temp_dir_without_touching_raw_source(
    tmp_path: Path,
) -> None:
    assert shutil.which("bun") is not None
    source_root = tmp_path / "repo"
    source_root.mkdir()
    out_dir = tmp_path / "out"

    raw_file = planner_raw_fixture(source_root, LedgerName.FEED_INGEST_PLAN_PLAN_RUNS)
    raw_bytes = raw_file.read_bytes()
    # Add one stray unreadable file in the same planner day folder to verify set_aside.
    corrupt = raw_file.parent / "00000000-0000-8000-8000-000000000000.parquet"
    corrupt.write_bytes(b"not-a-parquet")

    result = live_snapshot.build_live_snapshot(
        state_dir=source_root / "state",
        output_dir=out_dir,
        config_dir=CONFIG_DIR,
        today="2026-10-21",
    )

    assert LedgerName.FEED_INGEST_PLAN_PLAN_RUNS in result.index.ledgers
    record = result.index.ledgers[LedgerName.FEED_INGEST_PLAN_PLAN_RUNS]
    assert record.compact_through is None
    assert len(record.days) == 1
    day_entry = record.days[0]
    assert day_entry.covers == "2026-10-21"
    assert day_entry.rows == 1
    assert day_entry.set_aside == 1

    output_parquet = (
        out_dir / "state" / "live" / "feed-ingest-plan" / "plan-runs" / "2026" / "10" / "21.parquet"
    )
    assert output_parquet.is_file()
    out_bytes = output_parquet.read_bytes()
    assert out_bytes[:4] == b"PAR1" and out_bytes[-4:] == b"PAR1"
    assert hashlib.sha256(out_bytes).hexdigest() == day_entry.file_sha256
    assert len(out_bytes) == day_entry.bytes

    # Source raw files and state/ remain untouched (never deleted or compacted in-place).
    assert raw_file.is_file() and raw_file.read_bytes() == raw_bytes
    assert corrupt.is_file()
    assert not (source_root / "state" / "compact").exists()


def test_compact_through_respects_monthly_and_yearly_indexes(tmp_path: Path) -> None:
    state_dir = tmp_path / "state"
    out_dir = tmp_path / "out"

    # October closed into monthly.json; daily.json is empty.
    _write_compact_index(state_dir, LedgerName.PUBLISHED, Period.DAILY, [])
    _write_compact_index(state_dir, LedgerName.PUBLISHED, Period.MONTHLY, ["2026-10"])
    _write_compact_index(state_dir, LedgerName.PUBLISHED, Period.YEARLY, [])

    # Stray raw on 2026-10-31 is covered by monthly 2026-10; 2026-11-01 is strictly after.
    _write_published(
        state_dir,
        "2026-10-31",
        [_published_row(_SHA_ONE, "2026-10-31", "ai-401")],
    )
    _write_published(
        state_dir,
        "2026-11-01",
        [_published_row(_SHA_TWO, "2026-11-01", "ai-402")],
    )

    result = live_snapshot.build_live_snapshot(
        state_dir=state_dir,
        output_dir=out_dir,
        config_dir=CONFIG_DIR,
        today="2026-11-01",
    )
    record = result.index.ledgers[LedgerName.PUBLISHED]
    assert record.compact_through == "2026-10-31"
    assert [d.covers for d in record.days] == ["2026-11-01"]
    assert not (out_dir / "state" / "live" / "published" / "2026" / "10" / "31.parquet").exists()
    assert (out_dir / "state" / "live" / "published" / "2026" / "11" / "01.parquet").is_file()
