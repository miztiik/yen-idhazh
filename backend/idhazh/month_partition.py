"""Which UTC month a date falls in, and which months a window of months or days covers.

The Gardener reads month names in TypeScript
(`services/gardener/src/name-utc-periods.ts`). What stays here is the month
arithmetic Python readers use. A keep-months boundary is computed once, so the
published tree, the console and the state ledgers cannot disagree about which
month is the oldest one kept.
"""

from __future__ import annotations

from datetime import date, timedelta
from typing import Final

#: `YYYY-MM` - four digits, a hyphen, two digits.
STEM_WIDTH: Final = 7


def month_of(date: str) -> str:
    """Name the month partition of a UTC day."""
    return date[:STEM_WIDTH]


def oldest_month_kept(today: date, months: int) -> str:
    """The oldest `YYYY-MM` stem an age of `months` still keeps.

    Counted in months rather than in thirty-day steps, because the thing being
    kept is a month file and a month is not thirty days. `months` counts the
    month being written as one of them, so 13 on any day of August 2026 keeps
    `2025-08` through `2026-08` - a whole year of complete months plus the
    partial one.

    It lives here rather than inside one prune because the state ledgers and the
    published tree now age by the same arithmetic, and a boundary computed twice
    is how one ledger deletes a month the other still serves.
    """
    if months < 1:
        raise ValueError("keeping fewer than one month would delete the month being written")
    total = today.year * 12 + (today.month - 1) - (months - 1)
    return f"{total // 12:04d}-{total % 12 + 1:02d}"


def shards_in_window(today: str, within_days: int) -> list[str]:
    """The month stems a window of days can touch, newest first.

    **No ledger is read with this any more.** Every windowed read in this
    repository files by day and takes `day_partition.days_in_window` -
    `drift.read_windows` was the last month-grained one and moved on 2026-09-13
    with `state/scores/`.

    What it still answers is the question the `keep_months` knobs are sized
    against: how many month-shaped buckets a day-counted window reaches. That is
    why the telemetry-aggregate task keeps 14 months and not 13 against a
    366-day `console.max_window_days`, and `contracts.app_config` states the
    rule while `tests/contracts/` drives it. A grain change does not touch it,
    because both knobs are still counted in months.

    Walking days rather than subtracting months keeps the arithmetic honest
    across a year boundary and needs no calendar table.
    """
    end = date.fromisoformat(today)
    stems: list[str] = []
    for offset in range(within_days + 1):
        stem = (end - timedelta(days=offset)).isoformat()[:7]
        if stem not in stems:
            stems.append(stem)
    return stems
