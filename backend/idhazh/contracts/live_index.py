"""Which uncompacted daily Parquet snapshots exist on the live telemetry branch for each ledger?

The live telemetry snapshot is an ephemeral, single-writer publication of days
newer than each ledger's permanent compaction watermark (`covers > compact_through`).
This module declares the root index written beside those daily Parquet files so
the builder and the Data Explorer share one validated contract.

Every date is a UTC calendar day (`YYYY-MM-DD`) and every instant is UTC
(CLAUDE.md section 2).
"""

from __future__ import annotations

from collections import Counter
from datetime import date, datetime
from itertools import pairwise
from typing import ClassVar, Self

from pydantic import Field, model_validator

from idhazh.contracts.base import (
    ChangelogEntry,
    Contract,
    DateStamp,
    Model,
    Sha256,
    Timestamp,
)
from idhazh.contracts.ledger_name import LedgerName


def _check_calendar_date(value: str, label: str) -> None:
    """Refuse digit strings that do not name a real UTC calendar day."""
    try:
        date.fromisoformat(value)
    except ValueError as exc:
        raise ValueError(f"{label} {value!r} is not a valid UTC calendar date") from exc


def _repeated(values: list[str]) -> list[str]:
    """Values appearing more than once, sorted, each listed once."""
    return sorted(value for value, seen in Counter(values).items() if seen > 1)


def _first_descent(values: list[str]) -> tuple[str, str] | None:
    """First adjacent pair that fails to strictly ascend, or None when ordered."""
    for before, after in pairwise(values):
        if before >= after:
            return before, after
    return None


class LiveDayEntry(Model):
    """One settled uncompacted daily Parquet snapshot for a single ledger."""

    covers: DateStamp = Field(
        description="UTC calendar day (YYYY-MM-DD) this live daily Parquet file covers."
    )
    rows: int = Field(
        ge=0,
        description="Settled row count stored in this daily Parquet file.",
    )
    bytes: int = Field(
        ge=0,
        description="Exact size in bytes of the daily Parquet file.",
    )
    file_sha256: Sha256 = Field(
        description="Exact SHA-256 hex digest of the settled daily Parquet bytes."
    )
    set_aside: int = Field(
        default=0,
        ge=0,
        description="Count of unreadable raw files skipped while building this live day.",
    )

    @model_validator(mode="after")
    def _covers_is_a_calendar_day(self) -> Self:
        _check_calendar_date(self.covers, "covers")
        return self


class LiveLedgerRecord(Model):
    """One ledger's compaction watermark and ordered uncompacted live daily files."""

    compact_through: DateStamp | None = Field(
        default=None,
        description=(
            "Newest compacted UTC calendar day (YYYY-MM-DD) observed when building this "
            "snapshot, or null when the ledger has never been compacted."
        ),
    )
    days: list[LiveDayEntry] = Field(
        description=(
            "Uncompacted live daily files in strictly ascending `covers` order, none "
            "duplicated, each strictly newer than `compact_through` when set."
        )
    )

    @model_validator(mode="after")
    def _days_are_nonempty_ordered_and_after_compaction(self) -> Self:
        if self.compact_through is not None:
            _check_calendar_date(self.compact_through, "compact_through")
        if not self.days:
            raise ValueError("live ledger record must hold at least one day entry")
        covers = [entry.covers for entry in self.days]
        repeated = _repeated(covers)
        if repeated:
            raise ValueError(f"live ledger record lists {repeated} more than once")
        descent = _first_descent(covers)
        if descent is not None:
            raise ValueError(
                f"live ledger record lists days out of order: {descent[0]!r} comes before "
                f"{descent[1]!r}, and covers must ascend"
            )
        if self.compact_through is not None:
            not_after = [day for day in covers if day <= self.compact_through]
            if not_after:
                raise ValueError(
                    f"live ledger record lists {not_after} at or before "
                    f"compact_through {self.compact_through!r}"
                )
        return self


class LiveIndex(Contract):
    """Root manifest of uncompacted live daily Parquet snapshots across ledgers."""

    __schema_stem__: ClassVar[str] = "live-index"
    __changelog__: ClassVar[tuple[ChangelogEntry, ...]] = (
        ChangelogEntry(
            version="2026-11-29",
            change="Initial shape: uncompacted live daily Parquet snapshots per ledger.",
            why="The explorer reads live intraday days alongside permanent compacted history.",
        ),
    )

    generated_at_utc: Timestamp = Field(
        description="UTC instant (whole seconds, Z suffix) when this live snapshot was built."
    )
    max_tail_days: int = Field(
        ge=1,
        description="Lookback ceiling in UTC days applied per ledger during this snapshot build.",
    )
    ledgers: dict[LedgerName, LiveLedgerRecord] = Field(
        description=(
            "Live uncompacted daily entries keyed by ledger name; ledgers with no "
            "uncompacted days are omitted."
        )
    )

    @model_validator(mode="after")
    def _version_instant_and_ledgers_are_valid(self) -> Self:
        if self.version != self.schema_version():
            raise ValueError(
                f"live-index uses unsupported version {self.version}; "
                f"expected {self.schema_version()}"
            )
        try:
            datetime.fromisoformat(self.generated_at_utc)
        except ValueError as exc:
            raise ValueError(
                f"generated_at_utc {self.generated_at_utc!r} is not a valid UTC instant"
            ) from exc
        self.ledgers = dict(sorted(self.ledgers.items(), key=lambda item: item[0].value))
        return self
