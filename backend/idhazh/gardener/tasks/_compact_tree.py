"""What one ledger's compact periods hold as a compaction pass finds them, and what it changes.

A pass reads the three period indexes and the names of the raw day folders
once, works out from the indexes how far each period is packed, then decides
period by period what to write and what to delete. File decisions are `Change`
records; indexes stay pending until `finish` serializes each final value once.
The resulting order is data, indexes from coarsest to finest, then deletions.
Nothing touches the disk until
`apply`, which a dry run never calls. So a dry run and a live run make the same
decisions from the same reads, and the list a dry run reports is the list a
live run carries out, file for file. A file a monthly window would delete while
that window only reports is no change at all: the pass names it with `spare`,
so the record can count it, and keeps it.

**The marks are worked out from the indexes, and then only move forward.** The
daily, monthly and yearly marks are worked out (`ledger_marks.work_out_marks`)
when the tree is built, and again after an absent index is rebuilt from the
files of its periods, before any step runs (`_absent_indexes`). After that
each step moves its mark forward as it finishes a period, and nothing moves one
back: the drop step taking months out of the monthly index moves no mark.

**Names come from the task's listing, and content is fetched before it is
read.** The raw day folders, which compact files exist and what
each weighs are all read off the listing. The indexes are fetched once, before
they are read, and each step fetches the day or month
folders it opens before it opens one. The drop, year, month and day steps
choose their periods as they run, so each names what it reads of them first,
through `name_drops`, `name_years`, `name_months` and `name_days`, and the
listing then answers for them from the same commit. A day step with no mark
looks back over months no step has named yet, and the pass names those through
`name_raw_months` before it chooses. An absent index is rebuilt from the files
in the year folders the rebuild names through `name_year_folders`, one folder
a year.

**No pass writes a path it deletes, or deletes a path it writes.** The shard
that lands the pass refuses a path on both lists, so one pass that did either
would stall every later wake. `write` and `delete` refuse it at the moment it
would happen, naming the path, and the pass then fails before anything lands.

**A file the pass cannot read is moved aside, never deleted.** `read_raw_day`
reads one day's raw files oldest first and names each one whose envelope or
rows this build cannot read; `set_aside` moves such a file, or a packed file
that cannot be read when its month or year closes, to
`state/raw/<ledger>/set-aside/` under its path, and the period that set it
aside counts it. A move keeps the same bytes in git, so its delete frees
nothing and is weighed at 0. A day holding more raw files than one period is
built from gives its oldest, and the rest wait in its folder for the next wake.

**A step takes only what fits the shard's download budget.** `fit_to_budget`
gives the longest run of a step's periods, oldest first, whose fetch fits what
is left of it, read off the listing's own sizes, and `fetch` fetches that run
in one download. The first period that does not fit stops the step
(`stop_over_budget`), as `error_cause` reads the budget: `ceiling` when a later
wake has room for it, `failed` by name, fault `manual-action`, when the period
alone is larger than the whole budget, which only a person can raise. Either
way the pass logs one `DownloadOverBudget` event with the bytes and the budget.

**A period a step will not take is said once, by name** (`refuse`): one
`PeriodRefused` event with the step, the record's fault word, the ledger's own
fault word when a file is missing, and the type and place of the exception
that refused it - an error for a defect, a warning for every other word.

**What the pass recovered goes on its record.** `note_recovery` keeps each note
- the word and the period it is about - in the order the pass met it, and the
pass hands them on in `recovered`. A step that stops for a fault says which in
its `Stop`, and the pass's record names it. **What it did, period by period,
goes on its finished event** (`periods_taken`): the entries it wrote, compared
with the indexes it read, the years it expired, the months and raw days it
dropped or named for a window that only reports, the files it moved aside, and
where each mark ended.

The indexes are read by `ledger_marks`, which stops the pass on one this build
cannot trust, rather than read it as absent, and says why.

**A ledger's three indexes exist together.** Whatever writes one writes each of
the others the ledger has none of yet. Each of those holds what the rebuild of
an absent index found for its periods, which is nothing when no file was there,
so an empty list is the truth about it as far as those periods reach. A reader
that finds `index/daily.json` can then tell a lost
`index/monthly.json` or `index/yearly.json` from a period never packed, and
asks for no file that is not there.
"""

from __future__ import annotations

import logging
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import NamedTuple, assert_never

from idhazh import atomic_write, day_partition, ledger
from idhazh.contracts.base import LedgerContract
from idhazh.contracts.collection_prune import Recovery, StopReason, stop_for
from idhazh.contracts.file_envelope import Format, Period
from idhazh.contracts.gardener_events import (
    CompactionStep,
    DownloadOverBudget,
    PeriodRefused,
    PeriodsTaken,
)
from idhazh.contracts.gardener_fault import GardenerFault, RecoveryNote
from idhazh.contracts.ledger_fault import LedgerFault
from idhazh.contracts.ledger_index import CompactEntry, CompactIndex, EntryState
from idhazh.contracts.ledger_name import LedgerName
from idhazh.gardener import error_cause, event_log, ledger_marks, named_trees
from idhazh.gardener.error_cause import ErrorCause
from idhazh.gardener.file_listing import FileListing, OverBudgetError
from idhazh.ledger import LedgerStoredRow
from idhazh.site_weight import BYTES_PER_MB

#: Each period's index as a pass holds it, by what each entry covers.
Entries = Mapping[Period, Mapping[str, CompactEntry]]


@dataclass(frozen=True, slots=True)
class Change:
    """One file a pass writes whole, or deletes."""

    path: Path
    #: The bytes to write, or None to delete the file.
    data: bytes | None
    #: What a write writes, or what a delete frees, in bytes.
    size: int


@dataclass(frozen=True, slots=True)
class Stop:
    """Why one step of a pass stopped short, and the period the next pass starts at.

    A step that did everything it had returns no `Stop` at all.
    """

    because: StopReason
    #: The day, month or year the next pass takes first.
    resume_from: str
    #: Why a fault stopped the step: `raised` or `manual-action` beside
    #: `failed`, every other word beside `deferred`. None for a stop at the cap
    #: or the budget.
    fault: GardenerFault | None = None


class PeriodFetch(NamedTuple):
    """What fetching one period downloads: whole folders, and files whose folder-mates come too."""

    folders: tuple[Path, ...] = ()
    beside: tuple[Path, ...] = ()


@dataclass(frozen=True, slots=True)
class RawDay:
    """One raw day as a pass reads it, before it decides anything about the day."""

    #: Each file the day is built from, oldest first, beside its rows.
    taken: list[tuple[Path, list[LedgerStoredRow]]]
    #: Each file this build cannot read, for the pass to move aside.
    unreadable: list[Path]
    #: How many readable files wait in the folder, past the most one period is built from.
    carried: int


def stop_over_budget(which: LedgerName, covers: str, spent: OverBudgetError) -> Stop:
    """Where a period whose download does not fit stops its step, said once by name.

    `spent.needed` is what fetching the period alone downloads, and
    `spent.budget` the shard's whole budget, both in bytes. `error_cause`
    decides by its one rule: `ceiling` when a later wake, with its whole budget,
    has room for the period; `failed`, fault `manual-action`, when the period
    alone is larger than the whole budget, because no wake could ever take it
    and only a person can raise `max_downloaded_mb`. The event is an error then,
    and information otherwise.
    """
    failed = error_cause.classify(spent) is ErrorCause.RAISED
    if failed:
        refusal = error_cause.ManualActionError(
            "one period is larger than the whole download budget"
        )
        fault = error_cause.fault_of(error_cause.classify(refusal))
        stop = Stop(stop_for(fault), covers, fault)
    else:
        stop = Stop(StopReason.CEILING, covers)
    event_log.emit(
        DownloadOverBudget(
            ledger=which,
            resume_from=covers,
            needed_bytes=spent.needed,
            room_bytes=spent.room,
            max_downloaded_mb=spent.budget // BYTES_PER_MB,
            stopped_because=stop.because,
        ),
        level=logging.ERROR if failed else logging.INFO,
    )
    return stop


@dataclass(slots=True)
class CompactTree:
    """One ledger's compact state as a pass sees it, and every change the pass has decided on."""

    state_dir: Path
    ledger: LedgerName
    #: The files under the folders the compaction owns, which is where every
    #: name the pass decides from comes from.
    listing: FileListing
    #: Each period's index, by what each entry covers.
    daily: dict[str, CompactEntry]
    monthly: dict[str, CompactEntry]
    yearly: dict[str, CompactEntry]
    #: Every UTC day with a raw folder that holds something, oldest first.
    raw_days: list[str]
    #: How many raw day folders the pass listed, before any step set a day aside.
    listed: int = 0
    #: The periods whose index the pass found on disk.
    indexed: frozenset[Period] = frozenset()
    expired_through: str | None = None
    changes: list[Change] = field(default_factory=list)
    #: Every file the pass read or weighed.
    looked: set[Path] = field(default_factory=set)
    #: Every file a live monthly window would delete that the pass keeps, because
    #: the window only reports. It is not a change, so `apply` never sees it.
    spares: list[Path] = field(default_factory=list)
    pending_indexes: set[Period] = field(default_factory=set)
    #: Every fault the pass recorded instead of stopping, in the order it met them.
    recovered: list[Recovery] = field(default_factory=list)
    #: The indexed years the yearly expiry took, oldest first, each one's files and entry.
    expired_years: list[str] = field(default_factory=list)
    #: The months the drop step took, or named and kept for a window that only reports.
    dropped_months: list[str] = field(default_factory=list)
    #: The raw days past the keep line the pass dropped, or named and kept.
    dropped_raw_days: list[str] = field(default_factory=list)
    #: Each file moved to the set-aside folder, by the repository path it had.
    set_aside_paths: list[str] = field(default_factory=list)
    #: The newest day, month and year packed, or None when nothing of that period
    #: is: worked out from the entries (`work_out_marks`), then moved forward by
    #: the steps as they finish periods.
    daily_through: str | None = field(init=False)
    monthly_through: str | None = field(init=False)
    yearly_through: str | None = field(init=False)

    def __post_init__(self) -> None:
        self.work_out_marks()

    @classmethod
    def read(cls, state_dir: Path, ledger_name: LedgerName, listing: FileListing) -> CompactTree:
        """The three indexes and the raw day folder names, read once, and the marks they give."""
        marks = ledger_marks.read_marks(state_dir, ledger_name, listing)
        # A wake names no raw folder: each step names the raw folders it reads.
        raw_days = (
            named_trees.raw_days(listing, state_dir, ledger_name)
            if listing.saw_any_of(ledger.raw_root(state_dir, ledger_name))
            else []
        )
        return cls(
            state_dir=state_dir,
            ledger=ledger_name,
            listing=listing,
            daily=dict(marks.entries[Period.DAILY]),
            monthly=dict(marks.entries[Period.MONTHLY]),
            yearly=dict(marks.entries[Period.YEARLY]),
            raw_days=raw_days,
            listed=len(raw_days),
            indexed=marks.indexed,
            expired_through=marks.expired_through,
        )

    def work_out_marks(self) -> None:
        """Set each mark to what the entries the pass holds now say, as `ledger_marks` works it out.

        Called when the tree is built and after an absent index is rebuilt,
        before any step runs; after that only the steps move a mark.
        """
        through = ledger_marks.work_out_marks(
            {Period.DAILY: self.daily, Period.MONTHLY: self.monthly, Period.YEARLY: self.yearly},
            expired_through=self.expired_through,
        )
        self.daily_through = through[Period.DAILY]
        self.monthly_through = through[Period.MONTHLY]
        self.yearly_through = through[Period.YEARLY]

    def raw_day_folder(self, day: str) -> Path:
        """The raw folder one UTC day's writer files sit in."""
        return ledger.raw_root(self.state_dir, self.ledger).joinpath(day[:4], day[5:7], day[8:10])

    def raw_month_folder(self, month: str) -> Path:
        """The raw folder a `YYYY-MM` month's day folders sit in."""
        return ledger.raw_root(self.state_dir, self.ledger).joinpath(month[:4], month[5:7])

    def name_drops(self, months: Sequence[str]) -> None:
        """Name what the drop steps read of these months: each one's month file and raw folder.

        Each month file, whichever format wrote it, and each raw month folder are
        listed from the commit now, and the raw days found there are taken in:
        the drop step chose the months as it ran. A drop deletes by these names
        and opens nothing, so nothing here is fetched.
        """
        self._name(
            [
                ledger.compact_path(self.state_dir, self.ledger, Period.MONTHLY, month, fmt=fmt)
                for month in months
                for fmt in Format
            ],
            months=months,
        )

    def name_years(self, years: Sequence[str]) -> None:
        """Name what the year step reads of these years: each one's month files and its own file.

        Each year's monthly folder, and its year file whichever format wrote it,
        are listed from the commit now: the year step chose them as it ran.
        """
        self._name(
            [
                path
                for year in years
                for path in (
                    self.monthly_year_folder(year),
                    *(
                        ledger.compact_path(
                            self.state_dir, self.ledger, Period.YEARLY, year, fmt=fmt
                        )
                        for fmt in Format
                    ),
                )
            ]
        )

    def name_months(self, months: Sequence[str]) -> None:
        """Name what a step reads of these months, and take in their raw days.

        Each month's daily folder, raw folder and month file, whichever format
        wrote it, are listed from the commit now: the step chose them as it
        ran.
        """
        self._name(
            [
                path
                for month in months
                for path in (
                    self.daily_month_folder(month),
                    *(
                        ledger.compact_path(
                            self.state_dir, self.ledger, Period.MONTHLY, month, fmt=fmt
                        )
                        for fmt in Format
                    ),
                )
            ],
            months=months,
        )

    def name_raw_months(self, months: Sequence[str]) -> None:
        """Name these months' raw folders alone, and take in their raw days.

        A day step with no mark looks back over them for its oldest raw day.
        """
        self._name([], months=months)

    def name_year_folders(self, period: Period, covers: Sequence[str]) -> None:
        """Name the folder of each year these periods fall in, and no raw folder.

        An absent index is rebuilt from the files of these periods
        (`_absent_indexes`). Naming one folder a year, rather than each
        period's file, keeps the paths a rebuild names to one more a year;
        every file inside each is listed from the commit now.
        """
        self._name(
            sorted(
                {
                    ledger.compact_root(self.state_dir, self.ledger, period) / each[:4]
                    for each in covers
                }
            )
        )

    def name_days(self, days: Sequence[str]) -> None:
        """Name what the day step reads of these days, and take in each that holds raw files.

        Each day's raw folder and its day file, whichever format wrote it, are
        listed from the commit now: the day step chose them as it ran.
        """
        self._name(
            [
                ledger.compact_path(self.state_dir, self.ledger, Period.DAILY, day, fmt=fmt)
                for day in days
                for fmt in Format
            ],
            days=days,
        )

    def _held_compact_siblings(
        self, candidates: Iterable[tuple[Period, str]]
    ) -> tuple[Path, ...]:
        """Name candidate sibling files, then keep only those the commit holds."""
        paths = tuple(
            ledger.compact_path(self.state_dir, self.ledger, period, covers, fmt=fmt)
            for period, covers in candidates
            for fmt in Format
        )
        self._name(paths)
        return tuple(path for path in paths if self.listing.holds(path))

    def compact_planner_period(
        self,
        period: Period,
        covers: str,
        *,
        step: CompactionStep,
        most: int,
        reopened: bool = False,
    ) -> Stop | None:
        """Ask TypeScript to replace one named planner period from its verified members."""
        from idhazh.ledger.planner_maintenance import (
            PlannerMaintenanceRefusalError,
            maintain_period,
        )

        match period:
            case Period.DAILY:
                self.name_days([covers])
                beside = self._held_compact_siblings(
                    (
                        (Period.MONTHLY, covers[:7]),
                        (Period.YEARLY, covers[:4]),
                    )
                )
                fetch = PeriodFetch(
                    folders=(
                        self.raw_day_folder(covers),
                        self.daily_month_folder(covers[:7]),
                    ),
                    beside=beside,
                )
            case Period.MONTHLY:
                self.name_months([covers])
                beside = self._held_compact_siblings(
                    (
                        (Period.MONTHLY, covers),
                        (Period.YEARLY, covers[:4]),
                    )
                )
                fetch = PeriodFetch(
                    folders=(
                        self.raw_month_folder(covers),
                        self.daily_month_folder(covers),
                    ),
                    beside=beside,
                )
            case Period.YEARLY:
                months = [f"{covers}-{number:02d}" for number in range(1, 13)]
                self.name_months(months)
                self.name_years([covers])
                beside = self._held_compact_siblings(((Period.YEARLY, covers),))
                fetch = PeriodFetch(
                    folders=(
                        *(
                            folder
                            for month in months
                            for folder in (
                                self.raw_month_folder(month),
                                self.daily_month_folder(month),
                            )
                        ),
                        self.monthly_year_folder(covers),
                    ),
                    beside=beside,
                )
            case _:
                assert_never(period)

        previous = self.entries(period).get(covers)
        if period is Period.MONTHLY:
            lower_period, lower = Period.DAILY, self.daily
        elif period is Period.YEARLY:
            lower_period, lower = Period.MONTHLY, self.monthly
        else:
            lower_period, lower = Period.DAILY, {}
        children = [entry for key, entry in lower.items() if key.startswith(f"{covers}-")]
        indexed = [(lower_period, entry) for entry in children]
        if previous is not None:
            indexed.append((period, previous))
        if any(
            entry.names_file and not self.listing.holds(
                ledger.compact_path(
                    self.state_dir, self.ledger, grain, entry.covers, fmt=Format.PARQUET
                )
            )
            for grain, entry in indexed
        ):
            return self.refuse(
                step, covers,
                fault=GardenerFault.PACKED_FILE_UNREADABLE,
                ledger_fault=LedgerFault.FILE_MISSING,
            )

        fits, stop = self.fit_to_budget([covers], lambda _covers: fetch)
        if not fits:
            return stop
        self.fetch([fetch])
        try:
            result = maintain_period(
                self.listing.repo_root,
                self.ledger,
                period.value,
                covers,
                max_raw_files_per_period=most,
            )
        except PlannerMaintenanceRefusalError as refusal:
            fault = (
                GardenerFault.MANUAL_ACTION
                if refusal.reason == "target-conflict"
                else GardenerFault.PACKED_FILE_UNREADABLE
            )
            return self.refuse(
                step,
                covers,
                fault=fault,
                ledger_fault=(
                    LedgerFault.FILE_MISSING
                    if refusal.reason == "missing-local-member"
                    else None
                ),
                failure=refusal,
            )
        self.looked.update(result.input_paths)
        if result.status == "unchanged" or (result.status == "empty" and previous is not None):
            return None
        if result.status == "written":
            if (
                result.target_path is None
                or result.data is None
                or result.file_sha256 is None
                or result.row_count < 1
            ):
                raise RuntimeError("planner maintenance returned an incomplete write result")
            self.write(result.target_path, result.data)
            for path in result.delete_paths:
                self.delete(path)
        lost_days = set(() if previous is None else previous.lost_days)
        if previous is None:
            for entry in children:
                lost_days.update(entry.lost_days)
                if entry.state is EntryState.LOST:
                    lost_days.add(entry.covers)
        entry = CompactEntry(
            covers=covers,
            rows=result.row_count,
            bytes=0 if result.data is None else len(result.data),
            file_sha256=result.file_sha256,
            state=EntryState.EMPTY if result.status == "empty" else EntryState.PACKED,
            lost_days=sorted(lost_days),
            set_aside=(
                previous.set_aside
                if previous is not None
                else sum(item.set_aside for item in children)
            ),
        )
        self.entries(period)[covers] = entry
        self.mark_index(period)
        if period is Period.MONTHLY:
            for day in [day for day in self.daily if day.startswith(f"{covers}-")]:
                self.daily.pop(day)
            self.mark_index(Period.DAILY)
            self.monthly_through = max(covers, self.monthly_through or covers)
        elif period is Period.YEARLY:
            for month in [month for month in self.monthly if month.startswith(f"{covers}-")]:
                self.monthly.pop(month)
            for day in [day for day in self.daily if day.startswith(f"{covers}-")]:
                self.daily.pop(day)
            self.mark_index(Period.MONTHLY)
            self.mark_index(Period.DAILY)
            self.yearly_through = max(covers, self.yearly_through or covers)
        else:
            self.daily_through = max(covers, self.daily_through or covers)
        if reopened:
            self.note_recovery(RecoveryNote.REOPENED_MONTH, covers)
        if result.carried_over:
            self.note_recovery(RecoveryNote.CARRIED_OVER, covers)
            return Stop(StopReason.CEILING, covers)
        return None

    def _name(
        self, paths: Sequence[Path], *, months: Sequence[str] = (), days: Sequence[str] = ()
    ) -> None:
        """Name these paths and these raw folders in one listing call, and take in raw days.

        Only the raw days of a folder no step had named are taken in: a folder
        named before was read then, so a day a drop took from it earlier in this
        pass does not come back.
        """
        fresh_months = [
            month
            for month in months
            if not self.listing.answers_for(self.raw_month_folder(month))
        ]
        fresh_days = [day for day in days if not self.listing.answers_for(self.raw_day_folder(day))]
        self.listing = self.listing.name(
            [
                *(self.raw_month_folder(month) for month in months),
                *(self.raw_day_folder(day) for day in days),
                *paths,
            ]
        )
        found = {
            *named_trees.raw_days(self.listing, self.state_dir, self.ledger, months=fresh_months),
            *(day for day in fresh_days if self.listing.files_under(self.raw_day_folder(day))),
        }
        self.raw_days = sorted({*self.raw_days, *found})
        self.listed += len(found)

    def daily_month_folder(self, month: str) -> Path:
        """The folder a `YYYY-MM` month's daily compact files sit in."""
        first = ledger.compact_path(self.state_dir, self.ledger, Period.DAILY, f"{month}-01")
        return first.parent

    def monthly_year_folder(self, year: str) -> Path:
        """The folder a `YYYY` year's monthly compact files sit in."""
        first = ledger.compact_path(self.state_dir, self.ledger, Period.MONTHLY, f"{year}-01")
        return first.parent

    def load[C: LedgerContract](self, path: Path, *, model: type[C]) -> list[LedgerStoredRow]:
        """One ledger file's rows beside their identity, read as the pass decides."""
        self.looked.add(path)
        return ledger.load_registered_stored([path], ledger=self.ledger, model=model)

    def read_raw_day[C: LedgerContract](self, day: str, *, most: int, model: type[C]) -> RawDay:
        """One day's raw files read for packing, oldest first; nothing about the day is decided.

        A file whose envelope or rows this build cannot read is named for the
        pass to move aside, and the rest of the day is read. A day holding more
        than `most` readable files gives the oldest `most`, the order settling
        relies on, and the rest wait in its folder: the next wake takes them as
        it takes a re-run. An entry of the folder that is not a file at all is
        refused for manual action, because there is no file to move aside.
        Host packing refuses unknown or unverifiable evidence instead of
        moving it away from its original path.
        """
        folder = ledger.read_registered_day_folder(self.state_dir, self.ledger, day)
        if self.ledger is LedgerName.HOST_FINGERPRINT and folder.unreadable:
            path, _why = folder.unreadable[0]
            raise error_cause.ManualActionError(f"{path.name} is not a verifiable raw host file")
        for path, _why in folder.unreadable:
            if not path.is_file():
                raise error_cause.ManualActionError(
                    f"{path.name} in the raw folder of {day} is not a file, so it cannot be "
                    "moved aside"
                )
        unreadable = [path for path, _why in folder.unreadable]
        taken: list[tuple[Path, list[LedgerStoredRow]]] = []
        for held in folder.files[:most]:
            try:
                taken.append((held.path, self.load(held.path, model=model)))
            except ValueError as refusal:
                if self.ledger is LedgerName.HOST_FINGERPRINT:
                    raise error_cause.ManualActionError(
                        f"{held.path.name} is not a verifiable raw host file"
                    ) from refusal
                unreadable.append(held.path)
        return RawDay(taken=taken, unreadable=unreadable, carried=len(folder.files[most:]))

    def set_aside(self, path: Path) -> None:
        """Move one file the pass cannot read to the ledger's set-aside folder.

        The move is a write of its bytes at `ledger.set_aside_path` and a delete
        of its old path, which frees nothing, so the delete weighs 0 and
        `bytes_freed` stays what the deletes free. Why it could not be read is
        not kept: an error's text can carry a row of the file.
        """
        self.looked.add(path)
        self.write(ledger.set_aside_path(self.state_dir, self.ledger, path), path.read_bytes())
        self._drop(path, 0)
        self.set_aside_paths.append(
            f"{ledger.STATE_DIRNAME}/{path.relative_to(self.state_dir).as_posix()}"
        )

    def fit_to_budget(
        self, periods: Sequence[str], fetching: Callable[[str], PeriodFetch]
    ) -> tuple[list[str], Stop | None]:
        """The longest run of these periods, oldest first, whose fetch fits the budget left.

        Read off the listing's own sizes, so nothing is downloaded to decide, and
        a file two periods share counts once. The first period that does not
        fit ends the run, and the stop it makes comes back beside it
        (`stop_over_budget`). A listing with no budget fits every period.
        """
        room, budget = self.listing.room(), self.listing.budget
        if room is None or budget is None:
            return list(periods), None
        held: dict[str, int] = {}
        for position, covers in enumerate(periods):
            more = fetching(covers)
            brought = self.listing.lacking(more.folders, beside=more.beside)
            needed = sum({**held, **brought}.values())
            if needed and needed > room:
                spent = OverBudgetError(needed=sum(brought.values()), room=room, budget=budget)
                return list(periods[:position]), self.stop_spent(covers, spent)
            held.update(brought)
        return list(periods), None

    def fetch(self, fetches: Iterable[PeriodFetch]) -> None:
        """Fetch these periods in one download, inside what is left of the shard's budget.

        A run `fit_to_budget` gave always fits; anything else past the budget
        raises `OverBudgetError` before it downloads.
        """
        held = list(fetches)
        self.listing.fetch_within_budget(
            [folder for each in held for folder in each.folders],
            beside=[path for each in held for path in each.beside],
        )

    def stop_spent(self, covers: str, spent: OverBudgetError) -> Stop:
        """Where a period of this ledger stops its step when its download does not fit."""
        return stop_over_budget(self.ledger, covers, spent)

    def write(self, path: Path, data: bytes) -> None:
        """Decide to write one file whole."""
        if any(change.path == path and change.data is None for change in self.changes):
            raise ValueError(f"{path.name} was deleted earlier in this pass and may not be written")
        self.changes.append(Change(path=path, data=data, size=len(data)))

    def delete(self, path: Path) -> None:
        """Decide to delete one file, weighing it by the listing now."""
        self.looked.add(path)
        self._drop(path, self.listing.size_of(path))

    def _drop(self, path: Path, size: int) -> None:
        """Decide to delete one file that frees `size` bytes, unless this pass wrote it."""
        if any(change.path == path and change.data is not None for change in self.changes):
            raise ValueError(f"{path.name} was written earlier in this pass and may not be deleted")
        self.changes.append(Change(path=path, data=None, size=size))

    def spare(self, path: Path) -> None:
        """Keep one file a live monthly window would delete, and name it for the record."""
        self.looked.add(path)
        self.spares.append(path)

    def note_recovery(self, note: RecoveryNote, covers: str) -> None:
        """Record what the pass recovered instead of stopping, and the period it is about.

        The note goes on the pass's record and its finished event, in the order
        it was met.
        """
        self.recovered.append(Recovery(note=note, subject=covers))

    def refuse(
        self,
        step: CompactionStep,
        period: str,
        *,
        fault: GardenerFault | None = None,
        ledger_fault: LedgerFault | None = None,
        failure: Exception | None = None,
    ) -> Stop:
        """A period `step` will not take, said once by name, and the stop it ends the step with.

        `fault` is the record's word when the caller already knows it. Otherwise
        `failure` is classified by type, and a missing failure is a defect.
        `ledger_fault` is the ledger's own word when a file is missing. The
        exception is named by type and place only. Its mark stays below the
        period either way.
        """
        resolved = (
            fault
            if fault is not None
            else GardenerFault.RAISED
            if failure is None
            else error_cause.fault_of(error_cause.classify(failure))
        )
        stopped = stop_for(resolved)
        error, where = event_log.cause_of(failure)
        event_log.emit(
            PeriodRefused(
                ledger=self.ledger,
                step=step,
                period=period,
                fault=resolved,
                ledger_fault=ledger_fault,
                error=error,
                where=where,
            ),
            level=logging.ERROR if stopped is StopReason.FAILED else logging.WARNING,
        )
        return Stop(stopped, period, resolved)

    def entries_now(self) -> Entries:
        """Each index as the pass holds it at this moment, kept apart from what follows."""
        return {
            Period.DAILY: dict(self.daily),
            Period.MONTHLY: dict(self.monthly),
            Period.YEARLY: dict(self.yearly),
        }

    def periods_taken(self, before: Entries) -> PeriodsTaken:
        """What the pass did since `before`, period by period, and where each mark ended.

        An entry written since `before` is listed under its state, an adopted one
        too; a packed day written again is a day taken again, whatever its state.
        A day is lost when a written entry newly lists it. Expired years, drops
        and set-asides are read off the lists the steps kept: an expired year
        leaves no entry to compare, and a year packed takes its months out of
        the index too.
        """
        days = self._written(before, Period.DAILY)
        months = self._written(before, Period.MONTHLY)
        years = self._written(before, Period.YEARLY)
        written = {Period.DAILY: days, Period.MONTHLY: months, Period.YEARLY: years}
        new = [
            entry
            for period, entries in written.items()
            for entry in entries
            if entry.covers not in before[period]
        ]
        packed = {entry.covers for entry in new if entry.state is EntryState.PACKED}
        lost = {entry.covers for entry in new if entry.state is EntryState.LOST}
        for period, entries in ((Period.MONTHLY, months), (Period.YEARLY, years)):
            for entry in entries:
                held = before[period].get(entry.covers)
                lost.update(set(entry.lost_days) - set(() if held is None else held.lost_days))
        return PeriodsTaken(
            days_packed=[entry.covers for entry in days if entry.covers in packed],
            days_retaken=[entry.covers for entry in days if entry.covers in before[Period.DAILY]],
            months_closed=[entry.covers for entry in months if entry.covers in packed],
            years_packed=[entry.covers for entry in years if entry.covers in packed],
            years_expired=list(self.expired_years),
            months_dropped=list(self.dropped_months),
            raw_days_dropped=list(self.dropped_raw_days),
            empty_periods=[entry.covers for entry in new if entry.state is EntryState.EMPTY],
            lost_days=sorted(lost),
            set_aside_paths=list(self.set_aside_paths),
            daily_mark=self.daily_through,
            monthly_mark=self.monthly_through,
            yearly_mark=self.yearly_through,
        )

    def _written(self, before: Entries, period: Period) -> list[CompactEntry]:
        """The entries of one index the pass wrote since `before`, oldest first."""
        held = before[period]
        return [
            entry
            for covers, entry in sorted(self.entries(period).items())
            if held.get(covers) != entry
        ]

    def entries(self, period: Period) -> dict[str, CompactEntry]:
        """One period's index as the pass holds it now, by what each entry covers."""
        match period:
            case Period.DAILY:
                return self.daily
            case Period.MONTHLY:
                return self.monthly
            case Period.YEARLY:
                return self.yearly
            case _:
                assert_never(period)

    def mark_index(self, period: Period) -> None:
        """Request one final index write after every stage has decided its entries.

        Each other period's index is written with it when the ledger has none yet
        so a ledger never holds one index
        without the others. An absent index was rebuilt from the files of its
        periods before any step ran, so what the pass holds for it is what
        that rebuild found, nothing when no file was there, and the index says so.
        """
        self.pending_indexes.add(period)
        self.pending_indexes.update(set(Period) - self.indexed)

    def write_index(self, period: Period) -> None:
        """Serialize one final index after all stages have decided its entries."""
        held = self.entries(period)
        index = CompactIndex.from_period_entries(
            ledger=self.ledger,
            period=period,
            entries=[held[covers] for covers in sorted(held)],
            expired_through=self.expired_through if period is Period.YEARLY else None,
        )
        path = ledger.compact_index_path(self.state_dir, self.ledger, period)
        self.write(path, index.to_json().encode("ascii"))

    def finish(self) -> None:
        """Plan data, final indexes, then source deletions, once per pass."""
        writes = [change for change in self.changes if change.data is not None]
        deletes = [change for change in self.changes if change.data is None]
        indexes_start = len(self.changes)
        for period in (Period.YEARLY, Period.MONTHLY, Period.DAILY):
            if period in self.pending_indexes:
                self.write_index(period)
        self.changes = [*writes, *self.changes[indexes_start:], *deletes]
        self.pending_indexes.clear()

    def apply(self) -> None:
        """Carry out every change in the order it was decided. A dry run never calls this.

        A deleted file takes any date folder it leaves empty with it, so the next
        listing of the raw tree does not meet a day that holds nothing. A file
        deleted by its name alone - a month file or a raw file the drop steps
        take - may never have been downloaded, and its deletion lands from the
        name.
        """
        for change in self.changes:
            if change.data is None:
                change.path.unlink(missing_ok=True)
                day_partition.drop_empty_day_dirs(change.path)
            else:
                atomic_write.write_atomic_bytes(change.path, change.data)

    def _paths(self, *, deleted: bool, shown: Callable[[Path], str]) -> tuple[str, ...]:
        """The paths one side of the changes names, each once, in the order first decided."""
        seen: dict[str, None] = {}
        for change in self.changes:
            if (change.data is None) is deleted:
                seen.setdefault(shown(change.path), None)
        return tuple(seen)

    def written(self, shown: Callable[[Path], str]) -> tuple[str, ...]:
        return self._paths(deleted=False, shown=shown)

    def taken(self, shown: Callable[[Path], str]) -> tuple[str, ...]:
        return self._paths(deleted=True, shown=shown)

    def spared(self, shown: Callable[[Path], str]) -> tuple[str, ...]:
        """Every file the pass kept that a live monthly window would delete, each once.

        A file the pass deleted anyway is not one of them: a raw day past the
        window is packed like any other, and its raw files go once their rows are
        in its day file.
        """
        deleted = set(self.taken(shown))
        seen: dict[str, None] = {}
        for path in self.spares:
            named = shown(path)
            if named not in deleted:
                seen.setdefault(named, None)
        return tuple(seen)

    def freed(self) -> int:
        """Every byte the deletes free, never netted against what the pass writes.

        A file moved aside keeps its bytes in git, so it frees none.
        """
        return sum(change.size for change in self.changes if change.data is None)

    def seen(self) -> int:
        """Every raw day folder listed, and every file read or weighed."""
        return self.listed + len(self.looked)
