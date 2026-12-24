"""Which door files hold rows of some UTC days?

A ledger the door files keeps one day's rows in one of four kinds of file as
the day ages: the raw files its writers left under `state/raw/<ledger>/`, the
day's compact file, its month's file, and - where the ledger packs years - its
year's file (`ledger/ledger_files.py`). `find_holding_files` names every file
that holds a row filed under one of the days, and writes nothing. A raw file
holds its own day. A compact file holds the days its index entry covers, and
none at all when that entry counts no row.

**An index or a file this build cannot read is refused, never read as absent.**
A reader skips one and serves what it can (`ledger/ledger_files.py`). A caller
that asks which files hold a day would then miss that period's rows, so here it
is a `ValueError` naming the file.

**What it reads (Guardrail #12).** The three compact indexes, whole: they grow
by one entry a packed day, month or year, and they are the read `held_days`
makes and `docs/concepts/growing-reads.md` declares. Beside them, only what the
days a caller names bound: their raw folders and the envelope of each raw file
in them.

Every day, month and year here is a UTC one (CLAUDE.md section 2).
"""

from __future__ import annotations

from collections.abc import Collection
from pathlib import Path
from typing import NamedTuple

from idhazh.contracts.base import StalePayloadError
from idhazh.contracts.file_envelope import Period, Tier, covers_fits
from idhazh.contracts.ledger_index import CompactIndex
from idhazh.contracts.ledger_name import LedgerName
from idhazh.ledger import paths, raw_files
from idhazh.ledger.ledger_files import compact_file


class HeldFile(NamedTuple):
    """One door file that holds rows filed under some of the days asked about."""

    path: Path
    #: `raw` for one writer's file, `compact` for a daily, monthly or yearly one.
    tier: Tier
    #: A compact file's period, or None for a raw file.
    period: Period | None
    #: The UTC day, month or year the file covers.
    covers: str
    #: The days asked about that this file covers, oldest first. An index counts
    #: a file's rows and not a day's, so a month or a year file names every day
    #: of it asked about, whether or not that day filed a row.
    days: tuple[str, ...]


def _inside(day: str, covers: str) -> bool:
    """Whether a UTC day falls in what a file covers: that day, or a day of its month or year."""
    return day == covers or day.startswith(f"{covers}-")


def _index(state_dir: Path, ledger: LedgerName, period: Period) -> CompactIndex | None:
    """One period's index, None when there is none, or a refusal when it cannot be read."""
    path = paths.compact_index_path(state_dir, ledger, period)
    if not path.is_file():
        return None
    try:
        index = CompactIndex.read(path)
    except (ValueError, StalePayloadError) as refusal:
        raise ValueError(
            f"{paths.shown(state_dir, path)} cannot be read, so which files hold the "
            f"days is not known and nothing is taken: {refusal}"
        ) from refusal
    if (index.ledger, index.period) != (ledger, period):
        raise ValueError(
            f"{paths.shown(state_dir, path)} describes the {index.ledger.value} "
            f"{index.period.value} period, and it sits where the {ledger.value} "
            f"{period.value} index goes"
        )
    return index


def find_holding_files(
    state_dir: Path, ledger: LedgerName, days: Collection[str]
) -> list[HeldFile]:
    """Every file of this ledger that holds a row filed under one of these UTC days.

    Raw files first, then the daily, monthly and yearly files, each kind oldest
    first. A compact file is named by its index and never opened; a raw file is
    read only as far as its envelope, to know it is one of its day's. A file
    that cannot be read, or an index entry whose file is not there, is refused
    by name rather than passed over.
    """
    wanted = sorted(set(days))
    strays = [day for day in wanted if not covers_fits(day, tier=Tier.RAW, period=None)]
    if strays:
        raise ValueError(f"{', '.join(strays)} is not a YYYY-MM-DD UTC day")
    held = [
        HeldFile(path=found.path, tier=Tier.RAW, period=None, covers=day, days=(day,))
        for day in wanted
        for found in raw_files.read_registered_day_files(state_dir, ledger, day)
    ]
    for period in Period:
        index = _index(state_dir, ledger, period)
        if index is None:
            continue
        for entry in index.entries:
            covered = tuple(day for day in wanted if _inside(day, entry.covers))
            if not covered or not entry.rows:
                continue
            found = compact_file(state_dir, ledger, period, entry.covers)
            if found is None:
                where = paths.shown(state_dir, paths.compact_index_path(state_dir, ledger, period))
                raise ValueError(
                    f"{where} names {entry.covers} and no file holds it, so the rows of "
                    f"{', '.join(covered)} cannot be taken out of it"
                )
            held.append(
                HeldFile(
                    path=found,
                    tier=Tier.COMPACT,
                    period=period,
                    covers=entry.covers,
                    days=covered,
                )
            )
    return held
