"""Does the TypeScript compaction of each planner ledger come to what the Python one comes to?

Temporary: it runs both implementations of the compaction, so it is deleted with the
Python task when the TypeScript one takes it over.

Python plants each case's tree: raw planner rows through their own native writer and,
where a case needs them, the periods earlier wakes would have left. The tree is copied
twice. The Python compaction wakes one copy and the TypeScript task, through the shard
runner and its print harness, wakes the other. Every read is of a file the case or a
pass names (CLAUDE.md Guardrail 12).
"""

from __future__ import annotations

import json
import logging
import shutil
import subprocess
from collections.abc import Callable
from dataclasses import dataclass, field, replace
from datetime import UTC, date, datetime, time
from pathlib import Path
from typing import Any, Final

import pytest
from pydantic import TypeAdapter
from support.paths import CONFIG_DIR, read_text

from idhazh import config, ledger
from idhazh.contracts.collection_prune import StopReason
from idhazh.contracts.file_envelope import Format, Period
from idhazh.contracts.gardener_events import PeriodRefused, PeriodsChosen
from idhazh.contracts.knobs.gardener import TaskPolicy
from idhazh.contracts.ledger_index import CompactEntry, CompactIndex, EntryState
from idhazh.contracts.ledger_name import LedgerName
from idhazh.gardener import event_log, registry
from idhazh.prune_pass import Pass

from .._events import events
from .._garden import a_config, named_task_modules, planner_raw_fixture
from . import _task
from ._compare_compaction_outputs import compare_written, sort_pass_paths
from ._oracle_tree import RUN_ID
from .test_compaction_day_typescript_parity import HARNESS, SERVICE
from .test_compaction_planner_siblings import PLANNER_LEDGERS

pytestmark = pytest.mark.contract

PLAN_RUNS: Final = LedgerName.FEED_INGEST_PLAN_PLAN_RUNS
EXHAUSTED: Final = (StopReason.EXHAUSTED, None)
#: Few enough periods a wake that the Python side starts a handful of writer processes.
THREE: Final = {"max_periods_per_run": 3}
#: The range a person names to reach a late row behind the marks.
OCTOBER: Final = ("2026-10", "2026-10")

type Wake = Callable[[date], None]
type Plant = Callable[[Path, Wake], list[Path]]


@dataclass(frozen=True)
class Case:
    """One ledger's tree, the wake both sides give it, and what Python must come to for the case to ask it."""

    ledger: LedgerName
    plant: Plant
    today: date
    stops: tuple[StopReason, str | None]
    #: How many of the files the plant leaves waiting the compared wake takes.
    taken: int = 0
    #: The days, then the months and years, the compared wake writes a file for.
    packs: tuple[str, ...] = ()
    coarser: tuple[tuple[Period, str], ...] = ()
    knobs: dict[str, Any] = field(default_factory=dict)
    period_range: tuple[str, str] | None = None


def _write_indexes(tree: Path, which: LedgerName, **held: list[CompactEntry]) -> None:
    """All three indexes of the ledger, each empty unless its period's entries are given."""
    state = tree / ledger.STATE_DIRNAME
    for period in Period:
        path = ledger.compact_index_path(state, which, period)
        path.parent.mkdir(parents=True, exist_ok=True)
        index = CompactIndex.from_period_entries(
            ledger=which, period=period, entries=held.get(period.value, [])
        )
        path.write_text(index.to_json(), encoding="ascii")


def _read_entries(tree: Path, which: LedgerName, period: Period) -> list[CompactEntry]:
    return CompactIndex.read(
        ledger.compact_index_path(tree / ledger.STATE_DIRNAME, which, period)
    ).period_entries


def _empty(covers: str) -> CompactEntry:
    return CompactEntry(covers=covers, rows=0, bytes=0, state=EntryState.EMPTY)


def _a_raw_day(which: LedgerName) -> Plant:
    def plant(tree: Path, wake: Wake) -> list[Path]:
        raw = planner_raw_fixture(tree, which)
        _write_indexes(tree, which)
        return [raw]

    return plant


def _packed_october(which: LedgerName) -> Plant:
    """Rows of 2026-10-29 and 2026-10-30, their days packed by a wake on 2026-11-02."""

    def plant(tree: Path, wake: Wake) -> list[Path]:
        _write_indexes(tree, which, daily=[_empty("2026-10-28")])
        for day in ("2026-10-29", "2026-10-30"):
            planner_raw_fixture(tree, which, day=day)
        wake(date(2026, 11, 2))
        return []

    return plant


def _a_late_row_in_a_closed_month(which: LedgerName) -> Plant:
    """October closed by a wake on 2026-12-20, then a row of 2026-10-05 lands."""

    def plant(tree: Path, wake: Wake) -> list[Path]:
        _packed_october(which)(tree, wake)
        wake(date(2026, 12, 20))
        return [planner_raw_fixture(tree, which, day="2026-10-05")]

    return plant


def _a_year_ready_to_pack(which: LedgerName) -> Plant:
    """October closed, then every later month of its year and the next January empty."""

    def plant(tree: Path, wake: Wake) -> list[Path]:
        _packed_october(which)(tree, wake)
        wake(date(2026, 12, 20))
        october = _read_entries(tree, which, Period.MONTHLY)
        _write_indexes(
            tree, which, monthly=[*october, *map(_empty, ("2026-11", "2026-12", "2027-01"))]
        )
        return []

    return plant


def _a_late_row_in_a_packed_year(which: LedgerName) -> Plant:
    """2026 packed by a wake on 2027-04-05, then a row of 2026-10-07 lands."""

    def plant(tree: Path, wake: Wake) -> list[Path]:
        _a_year_ready_to_pack(which)(tree, wake)
        wake(date(2027, 4, 5))
        return [planner_raw_fixture(tree, which, day="2026-10-07")]

    return plant


def _a_lost_day_in_september(which: LedgerName) -> Plant:
    def plant(tree: Path, wake: Wake) -> list[Path]:
        lost = CompactEntry(covers="2026-09-05", rows=0, bytes=0, state=EntryState.LOST)
        days = (f"2026-09-{number:02d}" for number in range(1, 31))
        _write_indexes(
            tree, which, daily=[lost if day == lost.covers else _empty(day) for day in days]
        )
        return []

    return plant


def _empty_days_before_a_raw_day(which: LedgerName) -> Plant:
    def plant(tree: Path, wake: Wake) -> list[Path]:
        raw = planner_raw_fixture(tree, which)
        _write_indexes(tree, which, daily=[_empty("2026-10-18")])
        return [raw]

    return plant


def _two_raw_files_of_a_day(which: LedgerName) -> Plant:
    def plant(tree: Path, wake: Wake) -> list[Path]:
        raws = [planner_raw_fixture(tree, which, day="2026-10-21", execution=run) for run in (1, 2)]
        _write_indexes(tree, which)
        return raws

    return plant


def _a_json_month_over_a_raw_day(which: LedgerName) -> Plant:
    def plant(tree: Path, wake: Wake) -> list[Path]:
        raw = planner_raw_fixture(tree, which)
        _write_indexes(tree, which)
        state = tree / ledger.STATE_DIRNAME
        month = ledger.compact_path(state, which, Period.MONTHLY, "2026-10", fmt=Format.JSON)
        month.parent.mkdir(parents=True, exist_ok=True)
        month.write_text("{}", encoding="ascii")
        return [raw, month]

    return plant


def _an_indexed_day_file_gone(which: LedgerName) -> Plant:
    def plant(tree: Path, wake: Wake) -> list[Path]:
        gone = CompactEntry(covers="2026-10-18", rows=1, bytes=32)
        rest = [_empty(f"2026-10-{number:02d}") for number in range(19, 32)]
        _write_indexes(tree, which, daily=[gone, *rest])
        return []

    return plant


CASES: Final = {
    **{
        f"a raw day is packed: {which.value}": Case(
            which, _a_raw_day(which), date(2026, 10, 23), EXHAUSTED, taken=1, packs=("2026-10-21",)
        )
        for which in PLANNER_LEDGERS
    },
    "a month closes": Case(
        PLAN_RUNS,
        _packed_october(PLAN_RUNS),
        date(2026, 12, 20),
        (StopReason.CEILING, "2026-11-04"),
        coarser=((Period.MONTHLY, "2026-10"),),
        knobs=THREE,
    ),
    "a late row reopens a closed month": Case(
        LedgerName.FEED_INGEST_PLAN_SELECTED_ARTICLES,
        _a_late_row_in_a_closed_month(LedgerName.FEED_INGEST_PLAN_SELECTED_ARTICLES),
        date(2026, 12, 21),
        EXHAUSTED,
        taken=1,
        coarser=((Period.MONTHLY, "2026-10"),),
        knobs=THREE,
        period_range=OCTOBER,
    ),
    "a year is packed": Case(
        LedgerName.FEED_INGEST_PLAN_FEED_HEALTH_STATE,
        _a_year_ready_to_pack(LedgerName.FEED_INGEST_PLAN_FEED_HEALTH_STATE),
        date(2027, 4, 5),
        (StopReason.CEILING, "2027-02-04"),
        coarser=((Period.YEARLY, "2026"),),
        knobs=THREE,
    ),
    "a late raw day in a packed year reopens the year": Case(
        LedgerName.FEED_INGEST_PLAN_DISCOVERED_ARTICLES,
        _a_late_row_in_a_packed_year(LedgerName.FEED_INGEST_PLAN_DISCOVERED_ARTICLES),
        date(2027, 4, 6),
        EXHAUSTED,
        taken=1,
        coarser=((Period.YEARLY, "2026"),),
        knobs=THREE,
        period_range=OCTOBER,
    ),
    "a lost day goes into the month over it": Case(
        LedgerName.FEED_INGEST_PLAN_REJECTED_ARTICLES,
        _a_lost_day_in_september(LedgerName.FEED_INGEST_PLAN_REJECTED_ARTICLES),
        date(2026, 11, 15),
        (StopReason.CEILING, "2026-10-04"),
        knobs=THREE,
    ),
    "the cap runs out over empty days": Case(
        PLAN_RUNS,
        _empty_days_before_a_raw_day(PLAN_RUNS),
        date(2026, 10, 24),
        (StopReason.CEILING, "2026-10-21"),
        knobs={"max_periods_per_run": 2},
    ),
    "the raw files over the cap wait": Case(
        PLAN_RUNS,
        _two_raw_files_of_a_day(PLAN_RUNS),
        date(2026, 10, 23),
        (StopReason.CEILING, "2026-10-21"),
        taken=1,
        packs=("2026-10-21",),
        knobs={"max_raw_files_per_period": 1},
    ),
    "a JSON month file already covers a raw day": Case(
        PLAN_RUNS,
        _a_json_month_over_a_raw_day(PLAN_RUNS),
        date(2026, 10, 23),
        (StopReason.DEFERRED, "2026-10-21"),
    ),
    "a month with an indexed day file gone": Case(
        PLAN_RUNS,
        _an_indexed_day_file_gone(PLAN_RUNS),
        date(2026, 12, 20),
        (StopReason.DEFERRED, "2026-10"),
        knobs=THREE,
    ),
}


def _declared(case: Case) -> tuple[str, TaskPolicy]:
    """The committed declaration of the case's ledger, live, with no yearly knob and the case's own knobs."""
    name = config.compaction_task(case.ledger)
    held = json.loads(read_text(CONFIG_DIR / "gardener" / f"{name}.json"))
    held.update(
        {"dry_run": False, "yearly_keep_months": None, "yearly_prune_enable": False} | case.knobs
    )
    policy: TaskPolicy = TypeAdapter(TaskPolicy).validate_python(held)
    return name, policy


@dataclass(frozen=True)
class Planted:
    """A case's two copies of one tree, and the files its plant leaves waiting, by repository path."""

    python: Path
    typescript: Path
    seeded: tuple[str, ...]


def _plant(case: Case, scratch: Path) -> Planted:
    task, policy = _declared(case)
    tree = scratch / "tree"

    def wake(today: date) -> None:
        _task.run_declared(task, policy, tree, today=today, first_year=_task.first_ledger_year())

    seeded = tuple(path.relative_to(tree).as_posix() for path in case.plant(tree, wake))
    copies = {side: scratch / side for side in ("python", "typescript")}
    declaration = scratch / f"{task}.json"
    declaration.write_text(json.dumps(policy.model_dump(mode="json")), encoding="ascii")
    for copy in copies.values():
        shutil.copytree(tree, copy)
        a_config(copy, declaration)
    return Planted(copies["python"], copies["typescript"], seeded)


def _asked(name: str, case: Case, planted: Planted) -> dict[str, Any]:
    task, _ = _declared(case)
    ended = datetime.combine(case.today, time(hour=2), tzinfo=UTC)
    return {
        "name": name,
        "root": str(planted.typescript),
        "task": task,
        "period_range": case.period_range,
        "today": case.today.isoformat(),
        "run_id": RUN_ID,
        "revision": _task.GIT_SHA,
        "ended_at_ms": int(ended.timestamp() * 1000),
        "commit": None,
    }


@pytest.fixture(scope="module")
def wakes(tmp_path_factory: pytest.TempPathFactory) -> tuple[dict[str, Planted], dict[str, Any]]:
    """Every case planted, and what the TypeScript task made of each copy, in one process."""
    bun = shutil.which("bun")
    assert bun is not None, "Bun runs the TypeScript Gardener"
    assert (SERVICE / "node_modules").is_dir(), "install it: bun install --cwd services/gardener"
    scratch = tmp_path_factory.mktemp("compaction-planner-parity")
    planted = {
        name: _plant(case, scratch / str(number))
        for number, (name, case) in enumerate(CASES.items())
    }
    asked = [_asked(name, CASES[name], held) for name, held in planted.items()]
    ran = subprocess.run(
        [bun, "--no-install", "run", str(HARNESS)],
        cwd=SERVICE,
        input=json.dumps(asked),
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=False,
    )
    assert ran.returncode == 0, ran.stderr
    return planted, {answer["name"]: answer for answer in json.loads(ran.stdout)}


def _python_wake(case: Case, planted: Planted) -> Pass:
    task, policy = _declared(case)
    first_year = _task.first_ledger_year()
    if case.period_range is None:
        return _task.run_declared(
            task, policy, planted.python, today=case.today, first_year=first_year
        )
    context = _task._context(
        task,
        {task: policy},
        planted.python,
        today=case.today,
        period_range=None,
        wake=True,
        first_year=first_year,
    )
    ranged = replace(context, operator_range=case.period_range, period_range=case.period_range)
    return registry.bind(task, policy.kind, named_task_modules()).run(ranged)


@pytest.mark.parametrize("name", CASES)
def test_the_typescript_planner_compaction_comes_to_what_the_python_one_comes_to(
    name: str, wakes: tuple[dict[str, Planted], dict[str, Any]], caplog: pytest.LogCaptureFixture
) -> None:
    case, planted, answer = CASES[name], wakes[0][name], wakes[1][name]
    with caplog.at_level(logging.INFO, logger=event_log.__name__):
        passed = _python_wake(case, planted)

    state = planted.python / ledger.STATE_DIRNAME
    packed = {
        ledger.compact_path(state, case.ledger, period, covers)
        .relative_to(planted.python)
        .as_posix()
        for period, covers in [*((Period.DAILY, day) for day in case.packs), *case.coarser]
    }
    compact = f"{ledger.STATE_DIRNAME}/compact/"
    assert (passed.stopped_because, passed.resume_from) == case.stops
    assert len(set(planted.seeded) & set(passed.taken)) == case.taken
    assert {
        path for path in passed.written if path.startswith(compact) and path.endswith(".parquet")
    } == packed

    assert answer["error"] is None
    assert answer["run"]["check"] is None
    expected = sort_pass_paths(TypeAdapter(Pass).dump_python(passed, mode="json"))
    assert sort_pass_paths(answer["pass"]) == expected

    def typescript(kind: str) -> list[dict[str, Any]]:
        return [held["data"] for held in answer["events"] if held["type"] == kind]

    said = [
        held.model_dump(mode="json", exclude={"severity"})
        for held in events(caplog.records, PeriodsChosen)
    ]
    assert typescript("gardener_periods_chosen") == said
    words = ("step", "period", "fault", "ledger_fault")
    refused = [
        held.model_dump(mode="json", include=set(words))
        for held in events(caplog.records, PeriodRefused)
    ]
    assert [
        {word: held[word] for word in words} for held in typescript("gardener_period_refused")
    ] == refused

    landed = (sorted(answer["run"]["written"]), sorted(answer["run"]["deleted"]))
    assert landed == (expected["written"], expected["taken"])
    for path in expected["written"]:
        assert compare_written(case.ledger, path, planted.python, planted.typescript) == []
    for side in (planted.python, planted.typescript):
        assert not any((side / path).exists() for path in expected["taken"])
    for path in set(planted.seeded) - set(expected["taken"]):
        assert (planted.typescript / path).is_file() == (planted.python / path).is_file(), path
