"""Which is the oldest day a retention window keeps?

A window of months keeps whole calendar months back to
`month_partition.oldest_month_kept`. A window of days is counted the way the
ledger's own reader counts it, which the caller says. A window that keeps for
ever has no oldest day, because it keeps every day there will ever be.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import date

from idhazh import month_partition
from idhazh.contracts.knobs.retention_window import DaysWindow, ForeverWindow, Window


def first_kept_day(
    window: Window, today: date, *, days_back: Callable[[int], date]
) -> date | None:
    """The oldest day a window keeps, or None when it keeps every day there will ever be.

    `days_back` is how this task's ledger counts a window of days, because the
    readers disagree and each prune has always matched its own reader: a day's
    digest fragments are kept for `today` and the window's days before it, while
    a trace is kept while it is less than seven days old.
    """
    if isinstance(window, ForeverWindow):
        return None
    if isinstance(window, DaysWindow):
        return days_back(window.value)
    return date.fromisoformat(f"{month_partition.oldest_month_kept(today, window.value)}-01")
