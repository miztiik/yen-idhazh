"""Which bounded source paths can affect a live telemetry snapshot?"""

from __future__ import annotations

import logging
from collections.abc import Iterator
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

from idhazh import month_partition
from idhazh.contracts.app_config import AppConfig
from idhazh.contracts.base import StalePayloadError
from idhazh.contracts.file_envelope import Period
from idhazh.contracts.ledger_index import CompactIndex
from idhazh.contracts.ledgers import Grain, LedgerEntry, LedgersConfig
from idhazh.ledger import paths

logger = logging.getLogger(__name__)


@dataclass(frozen=True, slots=True)
class LiveLedgerInputs:
    entry: LedgerEntry
    compact_through: str | None
    compact_indexes: tuple[Path, ...]
    days: tuple[str, ...]


@dataclass(frozen=True, slots=True)
class LiveSnapshotInputs:
    state_dir: Path
    today: date
    max_tail_days: int
    registry: paths.DoorRegistry
    ledgers: tuple[LiveLedgerInputs, ...]
    indexes_readable: bool

    def source_paths(self) -> Iterator[Path]:
        for selected in self.ledgers:
            yield from selected.compact_indexes
            for day in selected.days:
                yield paths.raw_day_folder(
                    self.state_dir, selected.entry.name, day, registry=self.registry
                )


def _parse_today(today: date | str | None) -> date:
    if today is None:
        return datetime.now(UTC).date()
    if isinstance(today, datetime):
        return today.astimezone(UTC).date()
    if isinstance(today, date):
        return today
    parsed = date.fromisoformat(today)
    if parsed.isoformat() != today:
        raise ValueError(f"today {today!r} is not a canonical YYYY-MM-DD UTC date")
    return parsed


def _compact_through(
    entry: LedgerEntry, indexes: dict[Period, Path]
) -> tuple[str | None, bool]:
    """Resolve the watermark and say whether every present index was readable."""
    covers_by_period: dict[Period, list[str]] = {period: [] for period in Period}
    expired_through: str | None = None
    readable = True
    for period, index_path in indexes.items():
        if not index_path.is_file():
            continue
        try:
            index = CompactIndex.read(index_path)
        except (ValueError, StalePayloadError) as refusal:
            logger.warning(
                "live snapshot ignored unreadable compact index ledger=%s period=%s reason=%s",
                entry.name.value,
                period.value,
                refusal,
            )
            readable = False
            continue
        if (index.ledger, index.period) != (entry.name, period):
            logger.warning(
                "live snapshot ignored mismatched compact index ledger=%s period=%s",
                entry.name.value,
                period.value,
            )
            readable = False
            continue
        covers_by_period[period] = [row.covers for row in index.period_entries]
        if period is Period.YEARLY:
            expired_through = index.expired_through

    yearly = max(
        [*covers_by_period[Period.YEARLY], *([] if expired_through is None else [expired_through])],
        default=None,
    )
    monthly = max(
        [*covers_by_period[Period.MONTHLY], *([] if yearly is None else [f"{yearly}-12"])],
        default=None,
    )
    return (
        max(
            [
                *covers_by_period[Period.DAILY],
                *([] if monthly is None else [month_partition.day_bounds(monthly, monthly)[1]]),
            ],
            default=None,
        ),
        readable,
    )


def _candidate_days(today: date, watermark: str | None, tail_days: int) -> tuple[str, ...]:
    start = today - timedelta(days=tail_days - 1)
    if watermark is not None:
        start = max(start, date.fromisoformat(watermark) + timedelta(days=1))
    return tuple(
        (start + timedelta(days=offset)).isoformat()
        for offset in range((today - start).days + 1)
    )


def select_live_snapshot_inputs(
    *,
    state_dir: Path,
    config_dir: Path,
    today: date | str | None = None,
    max_tail_days: int | None = None,
) -> LiveSnapshotInputs:
    """Select each consented ledger's named indexes and exact uncompacted UTC days."""
    declared = LedgersConfig.from_json(
        (config_dir / paths.REGISTRY_FILENAME).read_text(encoding="utf-8")
    )
    app_config = AppConfig.from_json((config_dir / "idhazh.json").read_text(encoding="utf-8"))
    tail_days = app_config.ledger.live_max_tail_days if max_tail_days is None else max_tail_days
    if tail_days < 1:
        raise ValueError("max_tail_days must be at least 1")
    day = _parse_today(today)
    registry = paths.registry_entries(declared)
    selected: list[LiveLedgerInputs] = []
    indexes_readable = True
    for name, entry in sorted(registry.items(), key=lambda item: item[0].value):
        if not entry.publish_to_data_explorer or entry.grain is not Grain.RAW_AND_COMPACT:
            continue
        indexes = {
            period: paths.compact_index_path(state_dir, name, period, registry=registry)
            for period in Period
        }
        watermark, readable = _compact_through(entry, indexes)
        indexes_readable &= readable
        selected.append(
            LiveLedgerInputs(
                entry,
                watermark,
                tuple(indexes.values()),
                _candidate_days(day, watermark, tail_days),
            )
        )
    return LiveSnapshotInputs(
        state_dir, day, tail_days, registry, tuple(selected), indexes_readable
    )
