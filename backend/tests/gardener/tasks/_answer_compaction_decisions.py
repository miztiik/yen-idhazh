"""What does the Python Gardener answer for each case of the compaction decisions grid?

Each answer is the production function's own, called on a tree built from the case: `ledger_marks.work_out_marks`,
`_compaction_periods` (the choice, a first run's look-back and the idle word), `_yearly_expiry.drop`, the three
`_absent_indexes.pick_*`, `_daily_period.classify_raw_days`, `CompactTree.fit_to_budget` and `periods_taken`, and
`CompactIndex.from_period_entries`. A call that raises is the answer `{"refused": true}`, so a case both sides refuse
agrees. Nothing is mocked; the listing is a real `FileListing`, over a directory the caller gives.
"""

from __future__ import annotations

import json
import logging
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from datetime import UTC, date, datetime, time
from functools import cache
from pathlib import Path
from typing import Any, Final

from idhazh.contracts.file_envelope import Period
from idhazh.contracts.gardener_events import (
    DownloadOverBudget,
    ExpiredYearsChosen,
    PeriodsChosen,
    StartReason,
    StepChoice,
)
from idhazh.contracts.knobs.gardener import CompactionPolicy
from idhazh.contracts.ledger_index import CompactEntry, CompactIndex
from idhazh.contracts.ledger_name import LedgerName
from idhazh.gardener import event_log, ledger_marks
from idhazh.gardener.file_listing import FileListing, TreeEntry
from idhazh.gardener.tasks import (
    _absent_indexes,
    _compaction_periods,
    _daily_period,
    _yearly_expiry,
)
from idhazh.gardener.tasks._compact_tree import CompactTree, PeriodFetch, Stop

LEDGER: Final = LedgerName.VISUAL_PRUNES
RAW: Final = "state/raw/visual-prunes"
COMPACT: Final = "state/compact/visual-prunes"
REFUSED: Final = {"refused": True}

#: A listing that names nothing, for the decisions that read none.
_LISTING: Final = FileListing.from_paths(Path(), [], folders=["state"])


@cache
def _declared(text: str) -> CompactionPolicy:
    return CompactionPolicy.model_validate_json(text)


def _policy(case: dict[str, Any]) -> CompactionPolicy:
    return _declared(json.dumps(case["policy"], sort_keys=True))


def _now(today: str) -> datetime:
    return datetime.combine(date.fromisoformat(today), time.min, tzinfo=UTC)


def _range(held: list[str] | None) -> tuple[str, str] | None:
    return None if held is None else (held[0], held[1])


def _attempt(run: Callable[[], Any]) -> Any:
    try:
        return run()
    except (ValueError, OverflowError):
        return REFUSED


def _entry(covers: str) -> CompactEntry:
    return CompactEntry(covers=covers, rows=1, bytes=1)


def _stop(stop: Stop) -> dict[str, Any]:
    return {
        "because": stop.because.value, "resume_from": stop.resume_from,
        "fault": None if stop.fault is None else stop.fault.value,
    }


def _tree(
    case: dict[str, Any], *, listing: FileListing = _LISTING, state_dir: Path = Path("state"), yearly: list[str] | None = None
) -> CompactTree:
    """A tree over the entries a case names, and the marks a case stores when it stores any."""
    tree = CompactTree(
        state_dir=state_dir, ledger=LEDGER, listing=listing,
        daily={day: _entry(day) for day in case.get("daily", [])},
        monthly={month: _entry(month) for month in case.get("monthly", [])},
        yearly={year: _entry(year) for year in (case.get("yearly", []) if yearly is None else yearly)},
        raw_days=list(case.get("raw_days", [])), expired_through=case.get("expired_through"),
    )
    _store(tree, case.get("marks"))
    return tree


def _store(tree: CompactTree, marks: dict[str, str | None] | None) -> None:
    """Set the marks as a step leaves them, which the entries need not agree with."""
    if marks is not None:
        tree.daily_through, tree.monthly_through, tree.yearly_through = (
            marks["daily"], marks["monthly"], marks["yearly"],
        )


class _Caught(logging.Handler):
    """Every gardener event logged while it is attached, with the level it was logged at."""

    def __init__(self) -> None:
        super().__init__()
        self.held: list[tuple[Any, int]] = []

    def emit(self, record: logging.LogRecord) -> None:
        self.held.append((event_log.payload(record), record.levelno))


@contextmanager
def _catching() -> Iterator[_Caught]:
    logger = event_log.logger
    caught = _Caught()
    level, propagate = logger.level, logger.propagate
    logger.setLevel(logging.INFO)
    logger.propagate = False
    logger.addHandler(caught)
    try:
        yield caught
    finally:
        logger.removeHandler(caught)
        logger.setLevel(level)
        logger.propagate = propagate


def marks(case: dict[str, Any], _root: Path) -> Any:
    covers = {Period.DAILY: case["daily"], Period.MONTHLY: case["monthly"], Period.YEARLY: case["yearly"]}
    worked = _attempt(lambda: ledger_marks.work_out_marks(covers, expired_through=case["expired_through"]))
    return worked if worked is REFUSED else {period.value: mark for period, mark in worked.items()}


def choose(case: dict[str, Any], _root: Path) -> Any:
    policy, tree = _policy(case), _tree(case)
    chosen = _attempt(lambda: _compaction_periods.choose(tree, policy, now=_now(case["today"]), operator_range=_range(case["operator_range"])))
    if chosen is REFUSED:
        return REFUSED
    return {
        "marks": {"daily": tree.daily_through, "monthly": tree.monthly_through, "yearly": tree.yearly_through},
        "chosen": chosen.model_dump(mode="json"), "idle": _compaction_periods.idle_word(chosen).value,
    }


def first_run_months(case: dict[str, Any], _root: Path) -> Any:
    policy = _policy(case)
    tree = _tree({})
    tree.daily_through = case["daily_mark"]
    return _attempt(lambda: _compaction_periods.first_run_months(tree, policy, now=_now(case["today"]), operator_range=_range(case["operator_range"])))


def idle(case: dict[str, Any], _root: Path) -> Any:
    """The idle word of a choice whose steps started from these reasons; a step the declaration does not run is None."""
    drops = None if case["drops"] is None else StepChoice(start=StartReason(case["drops"]))
    years = None if case["years"] is None else StepChoice(start=StartReason(case["years"]))
    chosen = PeriodsChosen(
        ledger=LEDGER, daily_mark=None, monthly_mark=None, yearly_mark=None, newest_eligible_day="2026-10-02",
        newest_closable_month="2026-08", keep_line=None if drops is None else "2025-10",
        newest_packable_year=None if years is None else "2025", cap=8, operator_range=_range(case["operator_range"]),
        month_deletes_dry_run=False, drops=drops, years=years, months=StepChoice(start=StartReason(case["months"])),
        days=StepChoice(start=StartReason(case["days"])), rerun_span=None,
    )
    return _compaction_periods.idle_word(chosen).value


def expiry(case: dict[str, Any], root: Path) -> Any:
    """The expiry of a tree whose listing names the years' files and holds none, so it deletes nothing and decides everything."""
    policy = _policy(case)
    listing = FileListing.from_commit(
        root, [RAW, COMPACT], [], {}, paths=[], widen=lambda _: None, lister=lambda _paths: {}
    )
    tree = _tree({}, listing=listing, state_dir=root / "state", yearly=case["years"])
    with _catching() as caught:
        stops = _attempt(lambda: _yearly_expiry.drop(tree, policy, now=_now(case["today"]), operator_range=_range(case["operator_range"])))
    if stops is REFUSED:
        return REFUSED
    said = [held.years for held, _level in caught.held if isinstance(held, ExpiredYearsChosen)]
    return {
        "event_years": said[-1] if said else None, "stops": [_stop(stop) for stop in stops],
        "expired_years": list(tree.expired_years),
    }


def rebuild(case: dict[str, Any], _root: Path) -> Any:
    policy, now, operator = _policy(case), _now(case["today"]), _range(case["operator_range"])
    year = case["first_ledger_year"]
    tree = _tree({"marks": case["marks"]})
    return {
        "years": _attempt(lambda: _absent_indexes.pick_years(policy, now=now, first_ledger_year=year)),
        "months": _attempt(lambda: _absent_indexes.pick_months(tree, policy, now=now, first_ledger_year=year)),
        "days": _attempt(lambda: _absent_indexes.pick_days(tree, policy, now=now, operator_range=operator, first_ledger_year=year)),
    }


def classify(case: dict[str, Any], _root: Path) -> Any:
    tree = _tree(case)
    closed, refused, again = _daily_period.classify_raw_days(tree, first_kept=None)
    return {"reopen": closed, "refused": refused, "again": again}


def fit(case: dict[str, Any], root: Path) -> Any:
    """What fits a budget, over folders of files a commit lists and a checkout lacks, some of them fetched already."""
    here = root / case["id"]
    sizes = {f"{RAW}/{name}/{index}.parquet": size for name, held in case["folders"].items() for index, size in enumerate(held)}

    def widen(wanted: Any) -> None:
        for entry in wanted:
            for path in (path for path in sizes if path == entry or path.startswith(f"{entry}/")):
                (here / path).parent.mkdir(parents=True, exist_ok=True)
                (here / path).write_bytes(b"")

    listing = FileListing.from_commit(
        here, [RAW, COMPACT],
        [TreeEntry(path=path, blob=f"{number:040x}", size=size) for number, (path, size) in enumerate(sizes.items(), start=1)], {},
        paths=[f"{RAW}/{name}" for name in case["folders"]], widen=widen, budget=case["budget"],
    )
    listing.fetch([f"{RAW}/{name}" for name in case["fetched_before"]])
    tree = _tree({}, listing=listing, state_dir=here / "state")
    folders = {each["id"]: each["folders"] for each in case["periods"]}
    with _catching() as caught:
        fits, over = tree.fit_to_budget(
            list(folders), lambda period: PeriodFetch(folders=tuple(here / RAW / name for name in folders[period]))
        )
    if over is None:
        return {"fits": fits, "over": None}
    ((event, level),) = caught.held
    assert isinstance(event, DownloadOverBudget)
    return {
        "fits": fits, "over": {
            **_stop(over), "severity": "error" if level >= logging.ERROR else "info",
            "event": {
                "ledger": event.ledger.value, "resume_from": event.resume_from, "needed_bytes": event.needed_bytes,
                "room_bytes": event.room_bytes, "max_downloaded_mb": event.max_downloaded_mb,
                "stopped_because": event.stopped_because.value,
            },
        },
    }


def index(case: dict[str, Any], _root: Path) -> Any:
    def build() -> dict[str, str]:
        built = CompactIndex.from_period_entries(
            ledger=LEDGER, period=Period(case["period"]), expired_through=case["expired_through"],
            entries=[CompactEntry.model_validate(each) for each in case["entries"]],
        )
        return {"json": built.to_json()}

    return _attempt(build)


def taken(case: dict[str, Any], _root: Path) -> Any:
    """`periods_taken` of a tree that now holds `after`, against the entries it read before."""

    def held(group: dict[str, list[dict[str, Any]]]) -> dict[Period, dict[str, CompactEntry]]:
        return {
            period: {each["covers"]: CompactEntry.model_validate(each) for each in group[name]}
            for period, name in ((Period.DAILY, "daily"), (Period.MONTHLY, "monthly"), (Period.YEARLY, "yearly"))
        }

    before, after = held(case["before"]), held(case["after"])
    tree = CompactTree(
        state_dir=Path("state"), ledger=LEDGER, listing=_LISTING, daily=dict(after[Period.DAILY]),
        monthly=dict(after[Period.MONTHLY]), yearly=dict(after[Period.YEARLY]), raw_days=[],
    )
    tree.expired_years = list(case["expired_years"])
    tree.set_aside_paths = list(case["set_aside_paths"])
    _store(tree, case["marks"])
    return tree.periods_taken(before).model_dump(mode="json")


#: The answer of each family, which a case's family names.
ANSWERS: Final[dict[str, Callable[[dict[str, Any], Path], Any]]] = {
    "marks": marks, "choose": choose, "first_run_months": first_run_months, "idle": idle, "expiry": expiry,
    "rebuild": rebuild, "classify": classify, "fit": fit, "index": index, "taken": taken,
}


def answer(grid: dict[str, list[dict[str, Any]]], root: Path) -> dict[str, list[Any]]:
    """Every case's answer, family by family, in the order the cases came."""
    return {family: [ANSWERS[family](case, root) for case in cases] for family, cases in grid.items()}
