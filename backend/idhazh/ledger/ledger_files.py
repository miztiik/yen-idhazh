"""Which files - yearly, monthly, daily or raw - hold one ledger's current rows, and what they are.

A ledger the door files passes through up to four kinds of file as it ages: the
raw files its writers left under `state/raw/<ledger>/`, one compact file a day
under `state/compact/<ledger>/daily/`, one compact file a month under
`state/compact/<ledger>/monthly/`, and - where its compaction packs years - one
compact file a year under `state/compact/<ledger>/yearly/`. The compaction moves
rows from each kind to the next and deletes what it absorbed, so a reader that
looked in one place would lose the rows the others hold. `ledger/raw_files.py`
answers the same question for the raw files alone; this module asks it of the
whole ledger.

**Each date is read from exactly one file.** The compact indexes say what
exists, and the rule is the one the browser uses: a date whose year
`index/yearly.json` names is read from that year's file; else a date whose month
`index/monthly.json` names is read from that month's file; else a date
`index/daily.json` names is read from that day's file; else it is read from the
raw files of that day. A date two indexes name is read from the coarser one,
with a warning, so a pass that stopped between writing a period and deleting
what it absorbed cannot count a row twice. The raw files of a day an index
already names are not read: they are a re-run's, waiting for the next
compaction to take them.

**A hole is served and reported.** From the first day the compact periods cover
to the newest day they reach, every day must be named. One that is not is a
hole: its rows went somewhere no reader can find them. It is logged by name,
and any raw files it still has are read, which is the safe direction for a
retirement - an address read twice is still retired once.

**An entry with no file serves its days with no rows.** An `empty` period held
no row and a `lost` day lost its rows, so neither has a file to look for, and
neither is a hole, because an index names it. A day an index records lost - a
daily entry `lost`, or a day a month or a year lists in its `lost_days` - is
reported once as a gap and never as a missing file: nothing is missing that a
re-pack could restore.

**A missing file is named the way the query door names it** (`LedgerFault`):
a hole is `day-missing`, a file a packed entry names that is not there is
`file-missing`, and a daily index with no monthly or yearly index beside it is
`index-missing`, because the compaction writes the three together. Each is a
warning naming the fault and the path, and the read goes on with what it can
find; a named file that is not there is never read as an empty one without a
word.

**What it reads, and how that grows (Guardrail #12).** Three small indexes,
every compact file they name - at most `monthly_window` month files and from
`daily_keep_days` to `daily_keep_days` plus 31 day files a ledger, or for a
ledger that packs years, one file a year kept for ever and at most about two
years of month files - and the raw files of the days no index names. While a
ledger's compaction has not run live, that last part is every raw file the
ledger has, which is what a reader read before compaction existed.
`docs/concepts/growing-reads.md` lists the read.

**A file this build cannot read is skipped with a warning naming its path**,
for the reason `ledger/raw_files.py` gives. An index this build cannot read is
read as absent, with a warning naming it, so the reader serves every raw file it
can still find rather than nothing.

Every day, month and year here is a UTC one (CLAUDE.md section 2).
"""

from __future__ import annotations

import hashlib
import logging
from collections.abc import Collection
from dataclasses import dataclass
from datetime import date, timedelta
from pathlib import Path
from typing import Any, Final, cast, overload

from idhazh.contracts.base import LedgerContract, StalePayloadError
from idhazh.contracts.file_envelope import Format, Period, Tier
from idhazh.contracts.ledger_fault import LedgerFault
from idhazh.contracts.ledger_index import CompactEntry, CompactIndex, EntryState
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.story_clusters_row import StoryClustersRow
from idhazh.ledger import keys, paths, raw_files
from idhazh.ledger.judge_contract import JudgeLedgerDeclaration
from idhazh.ledger.keys import DoorContract
from idhazh.ledger.persist import (
    LedgerStoredRow,
    load_registered_stored,
    read_registered_envelope,
    rows_for_model,
)

logger = logging.getLogger(__name__)


@dataclass(frozen=True, slots=True)
class Source:
    """Where one period of a ledger is read from: one compact file, or one raw day's files."""

    #: The UTC year (`YYYY`), month (`YYYY-MM`) or day (`YYYY-MM-DD`) the source holds rows for.
    covers: str
    #: `yearly`, `monthly` or `daily` for a compact file, and None for a raw day.
    period: Period | None
    #: The one compact file, or the raw files of the day, oldest first. None for an
    #: entry with no file: an `empty` period or a `lost` day.
    paths: tuple[Path, ...]

    def holds(self, day: str) -> bool:
        """Whether this source serves the rows of one UTC day."""
        return day == self.covers or day.startswith(f"{self.covers}-")


@dataclass(frozen=True, slots=True)
class LedgerFiles:
    """Every source one ledger is read from, oldest first, and the days no compact file holds."""

    sources: tuple[Source, ...]
    #: Days inside the compact span that no compact file serves, oldest first.
    holes: tuple[str, ...]
    #: Days an index records lost, oldest first. Each has no row anywhere and no file.
    lost: tuple[str, ...]

    def source_of(self, day: str) -> Source | None:
        """The one source that serves this day, or None when nothing does."""
        return next((source for source in self.sources if source.holds(day)), None)


@dataclass(slots=True)
class LedgerReadStatus:
    """Whether a bounded ledger read skipped or lost requested evidence."""

    complete: bool = True


def _days_lost(entry: CompactEntry) -> list[str]:
    """The UTC days an entry records lost: the day itself for a `lost` day, else its `lost_days`."""
    return [entry.covers] if entry.state is EntryState.LOST else list(entry.lost_days)


def _report_lost(ledger: LedgerName, lost: Collection[str]) -> None:
    """One warning for the days an index records lost: a gap, never a missing file."""
    if lost:
        logger.warning(
            "days an index records lost have no rows, and no file is read for them "
            "ledger=%s lost=%s",
            ledger.value,
            ",".join(sorted(lost)),
        )


def _index(
    state_dir: Path,
    ledger: LedgerName,
    period: Period,
    *,
    registry: paths.DoorRegistry | None = None,
) -> CompactIndex | None:
    """One period's index, or None when there is none or this build cannot read it."""
    path = paths.compact_index_path(state_dir, ledger, period, registry=registry)
    if not path.is_file():
        return None
    try:
        index = CompactIndex.read(path)
    except (ValueError, StalePayloadError) as refusal:
        logger.warning(
            "read a compact index as absent path=%s reason=%s",
            paths.shown(state_dir, path),
            refusal,
        )
        return None
    if (index.ledger, index.period) != (ledger, period):
        logger.warning(
            "read a compact index as absent path=%s reason=it names %s %s",
            paths.shown(state_dir, path),
            index.ledger.value,
            index.period.value,
        )
        return None
    return index


def _indexes(
    state_dir: Path, ledger: LedgerName, *, registry: paths.DoorRegistry | None = None
) -> tuple[CompactIndex | None, CompactIndex | None, CompactIndex | None]:
    """The yearly, monthly and daily index, each None when absent or unreadable by this build.

    A daily index with no monthly or no yearly index file beside it is
    `index-missing`, said once by name for each: the compaction writes the three
    together, so any month or year it packed is out of this read's sight.
    """
    yearly = _index(state_dir, ledger, Period.YEARLY, registry=registry)
    monthly = _index(state_dir, ledger, Period.MONTHLY, registry=registry)
    daily = _index(state_dir, ledger, Period.DAILY, registry=registry)
    if daily is not None:
        for period in (Period.MONTHLY, Period.YEARLY):
            path = paths.compact_index_path(state_dir, ledger, period, registry=registry)
            if not path.is_file():
                logger.warning(
                    "a daily index has no %s index beside it fault=%s path=%s",
                    period.value,
                    LedgerFault.INDEX_MISSING,
                    paths.shown(state_dir, path),
                )
    return yearly, monthly, daily


def compact_file(
    state_dir: Path,
    ledger: LedgerName,
    period: Period,
    covers: str,
    *,
    registry: paths.DoorRegistry | None = None,
) -> Path | None:
    """The compact file of one period, whichever format wrote it, or None when it is not there.

    An index entry names what a file covers and not its format, and the format
    is a knob that may change between two writes, so both addresses are asked.
    """
    for fmt in Format:
        found = paths.compact_path(state_dir, ledger, period, covers, fmt=fmt, registry=registry)
        if found.is_file():
            return found
    return None


def _last_day(month: str) -> str:
    """The last UTC day of a `YYYY-MM` month."""
    year, number = int(month[:4]), int(month[5:7])
    first_after = date(year + number // 12, number % 12 + 1, 1)
    return (first_after - timedelta(days=1)).isoformat()


def _year_months(year: str) -> list[str]:
    """Every UTC month of a `YYYY` year, January first."""
    return [f"{year}-{number:02d}" for number in range(1, 13)]


def _holes(
    sources: list[Source], years: list[str], months: list[str], days: list[str]
) -> tuple[str, ...]:
    """Every day from the first the compact periods cover to their edge that no compact file serves.

    The edge is the newest day the daily index names, or the last day of the
    newest month or year when that is later. Before the first day nothing was
    compacted, and after the edge nothing has been yet, so neither is a hole.
    """
    if not years and not months and not days:
        return ()
    firsts = [f"{years[0]}-01-01"] if years else []
    firsts += [f"{months[0]}-01"] if months else []
    firsts += [days[0]] if days else []
    edges = [days[-1]] if days else []
    edges += [_last_day(months[-1])] if months else []
    edges += [f"{years[-1]}-12-31"] if years else []
    compact = [source for source in sources if source.period is not None]
    missing: list[str] = []
    day, edge = date.fromisoformat(min(firsts)), date.fromisoformat(max(edges))
    while day <= edge:
        stamp = day.isoformat()
        if not any(source.holds(stamp) for source in compact):
            missing.append(stamp)
        day += timedelta(days=1)
    return tuple(missing)


def _coarser(period: Period, covers: str, *, packed: set[str], absorbed: set[str]) -> Period | None:
    """The coarser period whose index already names what this entry covers, or None."""
    if period is not Period.YEARLY and covers[:4] in packed:
        return Period.YEARLY
    if period is Period.DAILY and covers[:7] in absorbed:
        return Period.MONTHLY
    return None


#: What a warning calls the stretch of time each period's file covers.
_STRETCH: Final[dict[Period, str]] = {
    Period.DAILY: "day",
    Period.MONTHLY: "month",
    Period.YEARLY: "year",
}


def list_ledger_files(
    state_dir: Path, ledger: LedgerName, *, registry: paths.DoorRegistry | None = None
) -> LedgerFiles:
    """Every selected compact source, plus raw work that this ledger's protocol retains."""
    if paths.is_planner_ledger(ledger):
        raise ValueError(f"{ledger.value} history is read by the TypeScript planner")
    yearly, monthly, daily = _indexes(state_dir, ledger, registry=registry)
    named_by: dict[Period, list[CompactEntry]] = {
        Period.YEARLY: yearly.period_entries if yearly else [],
        Period.MONTHLY: monthly.period_entries if monthly else [],
        Period.DAILY: daily.period_entries if daily else [],
    }
    years = [entry.covers for entry in named_by[Period.YEARLY]]
    months = [entry.covers for entry in named_by[Period.MONTHLY]]
    days = [entry.covers for entry in named_by[Period.DAILY]]
    sources: list[Source] = []
    lost: list[str] = []
    packed, absorbed = set(years), set(months)
    for period, entries in named_by.items():
        for entry in entries:
            covers = entry.covers
            coarser = _coarser(period, covers, packed=packed, absorbed=absorbed)
            if coarser is not None:
                logger.warning(
                    "both compact indexes name a %s, and it is read from its %s "
                    "ledger=%s covers=%s",
                    _STRETCH[period],
                    _STRETCH[coarser],
                    ledger.value,
                    covers,
                )
                continue
            lost.extend(_days_lost(entry))
            if not entry.names_file:
                sources.append(Source(covers=covers, period=period, paths=()))
                continue
            found = compact_file(state_dir, ledger, period, covers, registry=registry)
            if found is None:
                logger.warning(
                    "a compact index names a file that is not there fault=%s path=%s covers=%s",
                    LedgerFault.FILE_MISSING,
                    paths.shown(
                        state_dir,
                        paths.compact_index_path(state_dir, ledger, period, registry=registry),
                    ),
                    covers,
                )
                continue
            sources.append(Source(covers=covers, period=period, paths=(found,)))
    named = set(days)
    unnamed = {
        day
        for day in raw_files.raw_days(state_dir, ledger, registry=registry)
        if day not in named and day[:7] not in absorbed and day[:4] not in packed
    }
    by_day: dict[str, list[Path]] = {}
    for held in raw_files.list_registered_raw_files(
        state_dir, ledger, days=unnamed, registry=registry
    ):
        by_day.setdefault(held.envelope.covers, []).append(held.path)
    sources.extend(
        Source(covers=day, period=None, paths=tuple(held)) for day, held in by_day.items()
    )
    sources.sort(key=lambda source: source.covers)
    return LedgerFiles(
        sources=tuple(sources),
        holes=_holes(sources, years, months, days),
        lost=tuple(sorted(lost)),
    )


@overload
def load_ledger_rows[C: LedgerContract](
    state_dir: Path,
    ledger: LedgerName,
    *,
    model: type[C],
    key: tuple[str, ...] | None = None,
    registry: paths.DoorRegistry | None = None,
) -> list[C]: ...


@overload
def load_ledger_rows(
    state_dir: Path, ledger: LedgerName, *, model: JudgeLedgerDeclaration,
    key: tuple[str, ...] | None = None, registry: paths.DoorRegistry | None = None,
) -> list[dict[str, Any]]: ...


def load_ledger_rows[C: LedgerContract](
    state_dir: Path, ledger: LedgerName, *, model: type[C] | JudgeLedgerDeclaration,
    key: tuple[str, ...] | None = None, registry: paths.DoorRegistry | None = None,
) -> list[C] | list[dict[str, Any]]:
    """This ledger's current rows, oldest first, settled once across every kind of file.

    `model` must be the contract the door table in `ledger/keys.py` pairs with
    this ledger, and the key comes from the same row, so a reader cannot settle
    a ledger by another ledger's rule. Rows are settled by `raw_files.settle_rows`,
    each file on its own: one file's rows per work unit, the last file of its
    highest attempt, then the first row per key.
    """
    if paths.is_planner_ledger(ledger):
        raise ValueError(f"{ledger.value} history is read by the TypeScript planner")
    if key is None:
        paired = keys.door_contract(ledger)
        if paired != model:
            expected_name = (
                paired.schema_stem
                if isinstance(paired, JudgeLedgerDeclaration) else paired.__name__
            )
            requested_name = (
                model.schema_stem if isinstance(model, JudgeLedgerDeclaration) else model.__name__
            )
            raise ValueError(
                f"{ledger.value} rows are {expected_name} in the door table in "
                f"idhazh/ledger/keys.py, and this read asked for {requested_name}"
            )
        key = keys.door_key(ledger)
    found = list_ledger_files(state_dir, ledger, registry=registry)
    if found.holes:
        logger.warning(
            "days no compact file holds are read from their raw files, if any are left "
            "fault=%s path=%s holes=%s",
            LedgerFault.DAY_MISSING,
            paths.shown(
                state_dir,
                paths.compact_index_path(state_dir, ledger, Period.DAILY, registry=registry),
            ),
            ",".join(found.holes),
        )
    _report_lost(ledger, found.lost)
    stored: list[list[LedgerStoredRow]] = []
    for source in found.sources:
        for path in source.paths:
            stored.append(_stored_or_skipped(state_dir, path, ledger=ledger, model=model))
    return rows_for_model(
        raw_files.settle_registered_rows(stored, key, ledger=ledger), model=model
    )


def month_days(month: str) -> list[str]:
    """Every UTC day of a `YYYY-MM` month, first to last."""
    day, last = date.fromisoformat(f"{month}-01"), date.fromisoformat(_last_day(month))
    days: list[str] = []
    while day <= last:
        days.append(day.isoformat())
        day += timedelta(days=1)
    return days


def held_months(
    state_dir: Path, ledger: LedgerName, *, registry: paths.DoorRegistry | None = None
) -> list[str]:
    """Every UTC month this ledger may hold a row in, oldest first, from names alone.

    The three indexes and the names of the raw day folders: no data file is
    opened, so it costs one listing and three small reads whatever the ledger
    holds. A month named here can still hold no row - a quiet day is an index
    entry with no file, and a packed year names all twelve of its months -
    and `load_days` over its days then returns none.
    """
    months: set[str] = set()
    for period in Period:
        index = _index(state_dir, ledger, period, registry=registry)
        if index is None:
            continue
        for entry in index.period_entries:
            if period is Period.YEARLY:
                months.update(_year_months(entry.covers))
            else:
                months.add(entry.covers[:7])
    months.update(day[:7] for day in raw_files.raw_days(state_dir, ledger, registry=registry))
    return sorted(months)


def held_days(
    state_dir: Path, ledger: LedgerName, *, registry: paths.DoorRegistry | None = None
) -> list[str]:
    """Every UTC day this ledger holds a row for, oldest first, from names alone.

    A day the daily index names with rows, or a raw day folder that holds a
    file. A day the daily index names with none is a quiet day and is left out.
    A month or year file's index counts its rows and not its days, so every day
    of an absorbed month or a packed year is named, and `load_days` returns
    nothing for the ones that held none. No data file is opened.
    """
    days: set[str] = set(raw_files.raw_days(state_dir, ledger, registry=registry))
    daily = _index(state_dir, ledger, Period.DAILY, registry=registry)
    if daily is not None:
        days.update(entry.covers for entry in daily.entries if entry.rows)
    monthly = _index(state_dir, ledger, Period.MONTHLY, registry=registry)
    if monthly is not None:
        for entry in monthly.entries:
            if entry.rows:
                days.update(month_days(entry.covers))
    yearly = _index(state_dir, ledger, Period.YEARLY, registry=registry)
    if yearly is not None:
        for entry in yearly.entries:
            if entry.rows:
                for month in _year_months(entry.covers):
                    days.update(month_days(month))
    return sorted(days)


def _stored_or_skipped(
    state_dir: Path,
    path: Path,
    *,
    ledger: LedgerName,
    model: DoorContract,
    read_status: LedgerReadStatus | None = None,
) -> list[LedgerStoredRow]:
    """One file's rows beside their identity, or none with a warning naming it."""
    try:
        return load_registered_stored([path], ledger=ledger, model=model)
    except ValueError as refusal:
        if ledger is LedgerName.STORY_CLUSTERS:
            raise
        if read_status is not None:
            read_status.complete = False
        logger.warning(
            "skipped a ledger file path=%s reason=%s",
            paths.shown(state_dir, path),
            refusal,
        )
        return []


def _compact_rows(
    state_dir: Path,
    ledger: LedgerName,
    period: Period,
    covers: str,
    *,
    model: DoorContract,
    registry: paths.DoorRegistry | None = None,
    read_status: LedgerReadStatus | None = None,
) -> list[LedgerStoredRow]:
    """The rows of the file a packed entry names, or none with a warning naming the fault."""
    found = compact_file(state_dir, ledger, period, covers, registry=registry)
    if found is None:
        if read_status is not None:
            read_status.complete = False
        logger.warning(
            "a compact index names a file that is not there fault=%s path=%s covers=%s",
            LedgerFault.FILE_MISSING,
            paths.shown(
                state_dir, paths.compact_index_path(state_dir, ledger, period, registry=registry)
            ),
            covers,
        )
        return []
    return _stored_or_skipped(
        state_dir, found, ledger=ledger, model=model, read_status=read_status
    )


def _accepted_compact_rows(
    state_dir: Path, period: Period, entry: CompactEntry, *,
    model: DoorContract, registry: paths.DoorRegistry | None,
) -> list[LedgerStoredRow]:
    """Validate the indexed cluster file before it can supply accepted state."""
    which = LedgerName.STORY_CLUSTERS
    candidates = [
        path
        for fmt in Format
        if (path := paths.compact_path(
            state_dir, which, period, entry.covers, fmt=fmt, registry=registry
        )).exists()
    ]
    if len(candidates) != int(entry.names_file):
        raise ValueError(f"{which.value} {entry.covers}: compact files disagree with the index")
    if not candidates:
        return []
    (path,) = candidates
    envelope = read_registered_envelope(path, ledger=which)
    if (envelope.ledger, envelope.tier, envelope.period, envelope.covers) != (
        which, Tier.COMPACT, period, entry.covers
    ):
        raise ValueError(f"{path.name}: cluster observation is outside its indexed period")
    if path.stat().st_size != entry.bytes or (
        entry.file_sha256 is not None
        and hashlib.sha256(path.read_bytes()).hexdigest() != entry.file_sha256
    ):
        raise ValueError(f"{path.name}: cluster compact bytes disagree with the index")
    rows = load_registered_stored([path], ledger=which, model=model)
    revisions = {
        (held.day, cast(StoryClustersRow, held.row).observation_revision)
        for held in rows
    }
    if len(rows) != entry.rows or len(revisions) != entry.rows:
        raise ValueError(f"{path.name}: cluster compact rows disagree with the index")
    return rows


@overload
def load_days[C: LedgerContract](
    state_dir: Path,
    ledger: LedgerName,
    days: Collection[str],
    *,
    model: type[C],
    registry: paths.DoorRegistry | None = None,
    key: tuple[str, ...] | None = None,
    read_status: LedgerReadStatus | None = None,
) -> list[C]: ...


@overload
def load_days(
    state_dir: Path, ledger: LedgerName, days: Collection[str], *, model: JudgeLedgerDeclaration,
    registry: paths.DoorRegistry | None = None, key: tuple[str, ...] | None = None,
    read_status: LedgerReadStatus | None = None,
) -> list[dict[str, Any]]: ...


def load_days[C: LedgerContract](
    state_dir: Path, ledger: LedgerName, days: Collection[str], *,
    model: type[C] | JudgeLedgerDeclaration,
    registry: paths.DoorRegistry | None = None, key: tuple[str, ...] | None = None,
    read_status: LedgerReadStatus | None = None,
) -> list[C] | list[dict[str, Any]]:
    """Read the settled payloads of named days, without their writer identity."""
    rows = load_stored_days(
        state_dir, ledger, days, model=model, registry=registry, key=key, read_status=read_status
    )
    return rows_for_model(rows, model=model)


def load_stored_days(
    state_dir: Path,
    ledger: LedgerName,
    days: Collection[str],
    *,
    model: DoorContract,
    registry: paths.DoorRegistry | None = None,
    key: tuple[str, ...] | None = None,
    read_status: LedgerReadStatus | None = None,
    packed_only: bool = False,
) -> list[LedgerStoredRow]:
    """These UTC days' current rows, each day settled on its own, oldest day first.

    The bounded read a caller asking about named days takes (Guardrail #12): the
    three indexes, the one compact file that serves each day, and the raw files
    of only the days no index names. A day is read from exactly one place by the
    rule `list_ledger_files` gives, and a month or year file serves only the rows
    its raw files first filed under that day. A day in a packed year opens the
    whole year's file once, whatever else is asked of that year.

    Each day is settled on its own: a key that carries no date - the eval
    ledger's - is one measurement within a day, so the same words filed on two
    days are kept under each.
    `load_ledger_rows` settles once across every day and keeps the first.
    `packed_only` keeps the same published evidence as a compact-data reader.

    Story-clusters is acceptance evidence: a lost or unreadable input is
    refused, and the authoritative compact file is settled with all late raw
    files of its day.
    """
    if paths.is_planner_ledger(ledger):
        raise ValueError(f"{ledger.value} history is read by the TypeScript planner")
    if key is None:
        paired = keys.door_contract(ledger)
        if paired != model:
            expected_name = (
                paired.schema_stem
                if isinstance(paired, JudgeLedgerDeclaration) else paired.__name__
            )
            requested_name = (
                model.schema_stem if isinstance(model, JudgeLedgerDeclaration) else model.__name__
            )
            raise ValueError(
                f"{ledger.value} rows are {expected_name} in the door table in "
                f"idhazh/ledger/keys.py, and this read asked for {requested_name}"
            )
        key = keys.door_key(ledger)
    wanted = sorted(set(days))
    accepted = ledger is LedgerName.STORY_CLUSTERS
    if accepted and not wanted:
        return []
    yearly, monthly, daily = _indexes(state_dir, ledger, registry=registry)
    index_paths = [
        paths.compact_index_path(state_dir, ledger, period, registry=registry)
        for period in Period
    ]
    if (read_status is not None or accepted) and any(path.exists() for path in index_paths) and any(
        index is None for index in (yearly, monthly, daily)
    ):
        if accepted:
            raise ValueError(f"{ledger.value}: compact indexes are incomplete")
        if read_status is not None:
            read_status.complete = False
    years = {entry.covers: entry for entry in yearly.period_entries} if yearly else {}
    months = {entry.covers: entry for entry in monthly.period_entries} if monthly else {}
    compact_days = {entry.covers: entry for entry in daily.period_entries} if daily else {}
    firsts = (
        ([f"{min(years)}-01-01"] if years else [])
        + ([f"{min(months)}-01"] if months else [])
        + ([min(compact_days)] if compact_days else [])
    ) if accepted else []
    edges = (
        ([f"{max(years)}-12-31"] if years else [])
        + ([_last_day(max(months))] if months else [])
        + ([max(compact_days)] if compact_days else [])
    ) if accepted else []
    if accepted:
        for period, known, requested in (
            (Period.YEARLY, years, {day[:4] for day in wanted}),
            (Period.MONTHLY, months, {day[:7] for day in wanted}),
            (Period.DAILY, compact_days, set(wanted)),
        ):
            for covers in sorted(requested - known.keys()):
                if compact_file(state_dir, ledger, period, covers, registry=registry) is not None:
                    raise ValueError(f"{ledger.value} {covers}: compact file has no index entry")
    raw_wanted = set() if packed_only else {
        day
        for day in wanted
        if accepted or (day[:4] not in years and day[:7] not in months and day not in compact_days)
    }
    raw_by_day: dict[str, list[Path]] = {}
    for day in sorted(raw_wanted):
        if accepted:
            raw_path = paths.raw_day_folder(state_dir, ledger, day, registry=registry)
            if raw_path.exists() and not raw_path.is_dir():
                raise ValueError(f"{ledger.value} {day}: expected a raw day folder")
            held = raw_files.read_registered_day_files(state_dir, ledger, day, registry=registry)
        else:
            folder = raw_files.read_registered_day_folder(
                state_dir, ledger, day, registry=registry
            )
            for path, reason in folder.unreadable:
                if read_status is not None:
                    read_status.complete = False
                logger.warning(
                    "skipped a raw file path=%s reason=%s",
                    paths.shown(state_dir, path),
                    reason,
                )
            held = folder.files
        raw_by_day[day] = [file.path for file in held]
    period_rows: dict[tuple[Period, str], list[LedgerStoredRow]] = {}

    def rows_of(period: Period, entry: CompactEntry) -> list[LedgerStoredRow]:
        """One period's rows, read once however many of its days are asked; none with no file."""
        if (period, entry.covers) not in period_rows:
            if accepted:
                packed = _accepted_compact_rows(
                    state_dir, period, entry, model=model, registry=registry
                )
            elif entry.names_file:
                packed = _compact_rows(
                    state_dir,
                    ledger,
                    period,
                    entry.covers,
                    model=model,
                    registry=registry,
                    read_status=read_status,
                )
            else:
                packed = []
            period_rows[period, entry.covers] = packed
        return period_rows[period, entry.covers]

    rows: list[LedgerStoredRow] = []
    lost: list[str] = []
    for day in wanted:
        files = [
            _stored_or_skipped(state_dir, path, ledger=ledger, model=model, read_status=read_status)
            for path in raw_by_day.get(day, [])
        ]
        if day[:4] in years:
            period, entry = Period.YEARLY, years[day[:4]]
        elif day[:7] in months:
            period, entry = Period.MONTHLY, months[day[:7]]
        elif day in compact_days:
            period, entry = Period.DAILY, compact_days[day]
        else:
            if accepted and (
                (yearly is not None and yearly.expired_through is not None
                 and day[:4] <= yearly.expired_through)
                or (firsts and min(firsts) <= day <= max(edges))
            ):
                raise ValueError(f"{ledger.value} {day}: compact coverage is incomplete")
            rows.extend(raw_files.settle_registered_rows(files, key, ledger=ledger))
            continue
        day_lost = day in _days_lost(entry)
        if accepted and (day_lost or entry.set_aside):
            raise ValueError(f"{ledger.value} {day}: compact evidence was lost or set aside")
        if day_lost:
            lost.append(day)
            if read_status is not None:
                read_status.complete = False
        files.insert(0, [held for held in rows_of(period, entry) if held.day == day])
        rows.extend(raw_files.settle_registered_rows(files, key, ledger=ledger))
    _report_lost(ledger, lost)
    return rows
