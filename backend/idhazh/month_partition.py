"""Which UTC month a date falls in, and which is the oldest month a window of months keeps.

The Gardener reads month names in TypeScript
(`services/gardener/src/name-utc-periods.ts`). What stays here is the month
arithmetic Python readers use. A keep-months boundary is computed once, so the
published tree, the console and the state ledgers cannot disagree about which
month is the oldest one kept.
"""

from __future__ import annotations

from datetime import date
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
