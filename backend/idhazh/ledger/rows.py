"""How a caller puts rows into a ledger and gets them back out.

One verb per ledger. Each takes the state directory and the period its rows
describe, never a file name, and each takes contracts rather than dicts - so no
cell reaches a committed file without a model having read it.

Every writer here that records new rows asks `lifecycle.accepts_new_rows` first,
and writes nothing into a paused or retired family; `append_published` asks
through `persist`, which asks for every pipeline write.

Four readers here read a ledger that lives under `state/raw/` and
`state/compact/` - `load_published`,
`load_health_history`, `load_retirements` and `load_visual_prunes` - and all four read it
through `ledger/ledger_files.py`, which reads the yearly files, then the monthly
files, then the daily files, then the raw days no compact index names, each date
from exactly one of them. One of their writers is here, `append_published`, and it
files through `persist`; every other producer hands its rows to `persist` itself.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from pathlib import Path
from typing import Final

from idhazh import day_partition
from idhazh.contracts.feed_health import FeedHealthRow
from idhazh.contracts.feed_retirement import FeedRetirementRow
from idhazh.contracts.file_envelope import WriterIdentity
from idhazh.contracts.knobs.collect import UNBOUNDED_WINDOW
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.recorded_instant import instant_bounds
from idhazh.contracts.seen import PublishedRow
from idhazh.contracts.visual_prune import VisualPruneRow
from idhazh.ledger import ledger_files
from idhazh.ledger.persist import persist

#: How far back a health read looks, in days the ledger holds. Not a policy - just
#: enough history to reach into last month, so the source-health view and the
#: console band can fold the failures a feed ran up across a month boundary.
HEALTH_WINDOW_DAYS: Final = 31


@dataclass(frozen=True, slots=True)
class FeedHealthHistory:
    """The bounded health rows and whether enough represented days were read."""

    rows: tuple[FeedHealthRow, ...]
    complete: bool


def append_published(
    state_dir: Path, date: str, rows: Iterable[PublishedRow], *, identity: WriterIdentity
) -> int:
    """File what a committed digest actually carried, under that digest's day.

    The caller hands the date, so the caller decides which day the rows are filed
    under: a date inside a day that has already closed files a correction to that
    day (`docs/concepts/partitions.md`). Returns how many rows it filed.
    """
    recorded = list(rows)
    filed = persist(
        state_dir, recorded, ledger=LedgerName.PUBLISHED, covers=date, identity=identity
    )
    return len(recorded) if filed else 0


def load_published(state_dir: Path, *, today: str | None, within_days: int) -> dict[str, str]:
    """Address -> the digest date it ran on, over the cover the config sets.

    `within_days` is `collect.published_window_days`. The committed config sets
    it to `UNBOUNDED_WINDOW`, so the shipping answer is every address ever
    published - the guarantee the guard has always given. Two paths, because the
    two questions are not the same question:

    - **Unbounded.** Every month the ledger holds, read one month at a time and
      folded into the answer before the next month is read. `today` is not read
      on this path, and a caller with no cover passes `None` to say so.
    - **Finite.** The days in range and no others. A day outside the cover is
      never read, so an address only that day holds is forgotten. That is the
      point of a cover.

    A month at a time, because this is the read over the ledger with no natural
    bound, and the history is what grows: the peak is one month's rows and the
    answer, never the whole ledger. The months come from the ledger's indexes
    and its raw folder names, so no data file is opened to find them. A day with
    no row is not a fault - a run that published nothing that day filed nothing.
    """
    published: dict[str, str] = {}
    if within_days == UNBOUNDED_WINDOW:
        for month in ledger_files.held_months(state_dir, LedgerName.PUBLISHED):
            _keep_the_earliest(
                published,
                ledger_files.load_days(
                    state_dir,
                    LedgerName.PUBLISHED,
                    ledger_files.month_days(month),
                    model=PublishedRow,
                ),
            )
        return published
    if today is None:
        raise ValueError(
            f"a published cover of {within_days} days needs the day it is anchored on. "
            f"Pass today, or {UNBOUNDED_WINDOW} to read every day."
        )
    days = day_partition.days_in_window(today, within_days)
    _keep_the_earliest(
        published,
        ledger_files.load_days(state_dir, LedgerName.PUBLISHED, days, model=PublishedRow),
    )
    return published


def _keep_the_earliest(published: dict[str, str], rows: Iterable[PublishedRow]) -> None:
    """Fold rows into the answer, keeping each address's earliest digest date."""
    for row in rows:
        if row.url_key not in published or row.published_on < published[row.url_key]:
            published[row.url_key] = row.published_on


def load_retirements(state_dir: Path) -> list[FeedRetirementRow]:
    """Every retired address, oldest first, one row each. Never windowed: retirement is forever.

    Two files can hold one address - two runs that could not see each other each
    filed it - and only the first row is kept: a retirement is permanent, so a
    second row for one address says nothing the first did not. A file this
    build cannot read is skipped with a warning, because refusing to start would
    cost the reader the day.

    Cover: -1, unbounded on purpose. A retirement is permanent, so any cover in
    days would forget the oldest ones. What bounds it is the compaction: a
    retirement older than the `monthly_window`
    `config/gardener/compact-feed-retirements.json` declares is deleted with its
    month.
    """
    return ledger_files.load_ledger_rows(
        state_dir, LedgerName.FEED_RETIREMENTS, model=FeedRetirementRow
    )


def load_visual_prunes(state_dir: Path) -> list[VisualPruneRow]:
    """Every cleanup pass on record, oldest day first, one row per run. Never windowed.

    The question is whether the backlog is shrinking, which is about the whole
    series - so this reads every day the raw ledger holds and no window saves it
    anything. That is the trade `docs/architecture/contracts/state-ledgers.md`
    states for this ledger.

    One row per `(date, run_id)`: a second attempt at one run replaces the first
    through the work unit, and a second row for one run from anywhere else walked
    the same tree and reported the same counts, so the first is kept. A file this
    build cannot read is skipped with a warning, for the reason `load_retirements`
    gives: this ledger is a report, and refusing to start because an old report
    cannot be read would cost a reader the day.
    """
    return ledger_files.load_ledger_rows(
        state_dir, LedgerName.VISUAL_PRUNES, model=VisualPruneRow
    )


def load_health_history(
    state_dir: Path,
    *,
    today: str,
    within_days: int,
    required_days: int = HEALTH_WINDOW_DAYS,
) -> FeedHealthHistory:
    """Every health row of the newest `within_days` days the ledger holds, oldest run first.

    Sorted by run rather than by file order so a caller can talk about "the last
    N runs" without knowing which file a row came from.

    The cover counts the days the ledger holds a row for, read from its indexes
    and its raw folder names alone (`ledger_files.held_days`), so a cover of `n`
    days reads the newest `n` RECORDED days and a day nothing ran on is never
    counted. `UNBOUNDED_WINDOW` reads every day it holds. `today` is not read: a
    count back from a date would answer nothing for a ledger whose last run was
    a week ago.

    Each day is read through the door's bounded reader and settled on its own:
    one writer's file per work unit, the highest attempt's, then one row per
    feed per run by `FEED_HEALTH_KEY` and its preference. A file this build
    cannot read is skipped with a warning naming it, as every door read is.

    `complete` is true only when the bounded read has at least `required_days`
    represented dates, each selected date still has rows, and its ledger read
    skipped no files or recorded losses. A shorter or damaged history cannot
    prove that a failure streak is the latest one.
    """
    if required_days < 1:
        raise ValueError("required_days must be positive")
    held = ledger_files.held_days(state_dir, LedgerName.FEED_HEALTH)
    days = held if within_days == UNBOUNDED_WINDOW else held[max(0, len(held) - within_days) :]
    read_status = ledger_files.LedgerReadStatus()
    rows = ledger_files.load_days(
        state_dir,
        LedgerName.FEED_HEALTH,
        days,
        model=FeedHealthRow,
        read_status=read_status,
    )
    rows.sort(key=lambda row: (row.date, *instant_bounds(row.checked_at), row.run_id))
    loaded_days = {row.date for row in rows}
    complete = (
        len(days) >= required_days
        and set(days).issubset(loaded_days)
        and read_status.complete
    )
    return FeedHealthHistory(rows=tuple(rows), complete=complete)
