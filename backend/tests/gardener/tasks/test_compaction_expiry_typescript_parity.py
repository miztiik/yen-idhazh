"""Does the TypeScript compaction expire years and rebuild absent indexes as the Python compaction does?

Temporary: it runs both implementations of the compaction, so it is deleted with the
Python task when the TypeScript one takes it over.

Each case's tree is planted once through the Python ledger door and copied twice: the
Python compaction wakes one copy and the TypeScript task, through the shard runner, wakes
the other. The runner's print harness wakes every case in one process. No case writes a
data file, so both sides leave the same indexes, save the file digest the TypeScript
records on each period it adopts and Python leaves out. Every read is of a file the case
or a pass names (CLAUDE.md Guardrail 12).
"""

from __future__ import annotations

import hashlib
import json
import logging
import shutil
import subprocess
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field, replace
from datetime import UTC, date, datetime, time
from pathlib import Path
from typing import Any, Final

import pytest
from pydantic import TypeAdapter
from support.paths import CONFIG_DIR, read_text

from idhazh import ledger
from idhazh.contracts.base import Model
from idhazh.contracts.collection_prune import StopReason
from idhazh.contracts.file_envelope import Period
from idhazh.contracts.gardener_events import (
    DownloadOverBudget,
    ExpiredYearsChosen,
    PeriodRefused,
    PeriodsChosen,
)
from idhazh.contracts.gardener_fault import RecoveryNote
from idhazh.contracts.knobs.gardener import TaskPolicy
from idhazh.contracts.ledger_index import CompactEntry, CompactIndex, EntryState
from idhazh.contracts.ledger_name import LedgerName
from idhazh.gardener import event_log, registry
from idhazh.gardener.file_listing import FileListing, TreeEntry
from idhazh.gardener.period_inputs import paths_for_task
from idhazh.prune_pass import Pass

from .._events import events
from .._garden import a_config, named_task_modules
from . import _task
from ._compare_compaction_outputs import sort_pass_paths
from ._oracle_tree import RUN_ID
from .test_compaction import (
    a_packed_file,
    a_packed_month,
    a_pass,
    an_index,
    filed,
    index_of,
    quiet_days,
)
from .test_compaction_day_typescript_parity import HARNESS, SERVICE

pytestmark = pytest.mark.contract

TASK: Final = "compact-visual-prunes"
EXHAUSTED: Final = (StopReason.EXHAUSTED, None)
TOLD: Final[dict[str, type[Model]]] = {
    "gardener_expired_years_chosen": ExpiredYearsChosen,
    "gardener_period_refused": PeriodRefused,
    "gardener_periods_chosen": PeriodsChosen,
    "gardener_download_over_budget": DownloadOverBudget,
}

type Wake = Callable[[], Pass]
#: Plants a case's tree and names the files both sides must keep or take alike.
type Plant = Callable[[Path, Wake], list[str]]


@dataclass(frozen=True)
class Case:
    """One tree, the wake both sides give it, and what Python must come to for the case to ask it."""

    today: date
    plant: Plant
    stops: tuple[StopReason, str | None] = EXHAUSTED
    expired: tuple[str, ...] = ()
    rebuilt: tuple[str, ...] = ()
    knobs: dict[str, Any] = field(default_factory=dict)
    period_range: tuple[str, str] | None = None
    #: Every seeded file waits outside the checkout, under a budget one byte short of them all.
    partial: bool = False


def _repo(root: Path, path: Path) -> str:
    return path.relative_to(root).as_posix()


def _quiet(covers: str) -> CompactEntry:
    return CompactEntry(covers=covers, rows=0, bytes=0, state=EntryState.EMPTY)


def _indexed_years(
    root: Path, *packed: str, empty: Sequence[str], month: str, days: tuple[str, str]
) -> list[str]:
    """Indexed years with their files, and month and day marks past everything else that is due."""
    held = {year: a_packed_file(root, Period.YEARLY, year, f"{year}-03-05") for year in packed}
    entries = [
        CompactEntry(covers=year, rows=1, bytes=path.stat().st_size) for year, path in held.items()
    ]
    an_index(root, Period.YEARLY, [*entries, *map(_quiet, empty)])
    an_index(root, Period.MONTHLY, [_quiet(month)])
    an_index(root, Period.DAILY, quiet_days(*days))
    return [_repo(root, path) for path in held.values()]


def _one_year_due(root: Path, wake: Wake) -> list[str]:
    return _indexed_years(
        root, "2026", empty=("2027", "2028"), month="2029-10", days=("2029-11-01", "2029-12-30")
    )


def _two_years_due(root: Path, wake: Wake) -> list[str]:
    return _indexed_years(
        root,
        "2026",
        "2027",
        empty=("2028", "2029"),
        month="2030-10",
        days=("2030-11-01", "2030-12-30"),
    )


def _lost_daily(root: Path, wake: Wake) -> list[str]:
    for day in ("2026-09-14", "2026-09-15", "2026-09-16"):
        filed(root, a_pass(day))
    written = wake().written
    daily = index_of(root, Period.DAILY)
    daily.unlink()
    return [path for path in written if path != _repo(root, daily)]


def _lost_monthly(root: Path, wake: Wake) -> list[str]:
    held = a_packed_month(root, "2026-08")
    an_index(root, Period.DAILY, quiet_days("2026-09-01", "2026-10-18"))
    an_index(root, Period.YEARLY, [])
    return [_repo(root, held)]


def _lost_daily_and_monthly(root: Path, wake: Wake) -> list[str]:
    days = (a_packed_file(root, Period.DAILY, day, day) for day in ("2026-09-14", "2026-09-15"))
    held = [a_packed_month(root, "2026-08"), *days]
    an_index(root, Period.YEARLY, [])
    return [_repo(root, path) for path in held]


def _lost_yearly(root: Path, wake: Wake) -> list[str]:
    held = a_packed_file(root, Period.YEARLY, "2026", "2026-03-05")
    an_index(root, Period.MONTHLY, [_quiet(month) for month in ("2027-01", "2027-02", "2027-03")])
    an_index(root, Period.DAILY, quiet_days("2027-04-01", "2027-05-30"))
    return [_repo(root, held)]


CASES: Final[dict[str, Case]] = {
    "a year expires": Case(date(2030, 1, 2), _one_year_due, expired=("2026",)),
    "a dry run of an expiry": Case(
        date(2030, 1, 2), _one_year_due, expired=("2026",), knobs={"dry_run": True}
    ),
    "two due years at one a wake": Case(
        date(2031, 1, 2),
        _two_years_due,
        stops=(StopReason.CEILING, "2027"),
        expired=("2026",),
        knobs={"max_periods_per_run": 1},
    ),
    "a range that would skip an older year": Case(
        date(2031, 1, 2),
        _two_years_due,
        stops=(StopReason.DEFERRED, "2026"),
        period_range=("2027-01", "2027-12"),
    ),
    "a lost daily index": Case(
        date(2026, 9, 20), _lost_daily, rebuilt=("2026-09-14", "2026-09-15", "2026-09-16")
    ),
    "a lost monthly index": Case(date(2026, 10, 20), _lost_monthly, rebuilt=("2026-08",)),
    "lost daily and monthly indexes": Case(
        date(2026, 10, 20),
        _lost_daily_and_monthly,
        stops=(StopReason.CEILING, "2026-09-24"),
        rebuilt=("2026-08", "2026-09-14", "2026-09-15"),
    ),
    "a lost yearly index of a ledger that expires none": Case(
        date(2027, 6, 1),
        _lost_yearly,
        rebuilt=("2026",),
        knobs={"yearly_keep_months": None, "yearly_prune_enable": False},
    ),
    "a rebuild over the download budget": Case(
        date(2026, 9, 20),
        _lost_daily,
        stops=(StopReason.CEILING, "state/compact/visual-prunes/index"),
        partial=True,
    ),
}


def _declared(case: Case) -> TaskPolicy:
    """The committed declaration of the ledger, live, with the case's own knobs."""
    held = json.loads(read_text(CONFIG_DIR / "gardener" / f"{TASK}.json"))
    held.update({"dry_run": False} | case.knobs)
    policy: TaskPolicy = TypeAdapter(TaskPolicy).validate_python(held)
    return policy


@dataclass(frozen=True)
class Planted:
    """A case's two copies of one tree, and, on a partial checkout, where its files wait."""

    python: Path
    typescript: Path
    seeded: tuple[str, ...]
    source: Path
    sizes: dict[str, int] | None
    budget: int | None


def plant(case: Case, scratch: Path) -> Planted:
    policy, tree = _declared(case), scratch / "tree"

    def wake() -> Pass:
        return _task.run_declared(
            TASK, policy, tree, today=case.today, first_year=_task.first_ledger_year()
        )

    seeded = case.plant(tree, wake)
    sizes = budget = None
    source = scratch / "source"
    if case.partial:
        sizes = {path: (tree / path).stat().st_size for path in seeded}
        budget = sum(sizes.values()) - 1
        for path in seeded:
            (source / path).parent.mkdir(parents=True, exist_ok=True)
            (tree / path).rename(source / path)
    copies = {side: scratch / side for side in ("python", "typescript")}
    declaration = scratch / f"{TASK}.json"
    declaration.write_text(json.dumps(policy.model_dump(mode="json")), encoding="ascii")
    for copy in copies.values():
        shutil.copytree(tree, copy)
        a_config(copy, declaration)
    return Planted(copies["python"], copies["typescript"], tuple(seeded), source, sizes, budget)


def _asked(name: str, case: Case, planted: Planted) -> dict[str, Any]:
    commit = None
    if planted.sizes is not None:
        files = [[path, size] for path, size in planted.sizes.items()]
        commit = {"source": str(planted.source), "files": files, "budget_bytes": planted.budget}
    ended = datetime.combine(case.today, time(hour=2), tzinfo=UTC)
    return {
        "name": name,
        "root": str(planted.typescript),
        "task": TASK,
        "period_range": case.period_range,
        "today": case.today.isoformat(),
        "run_id": RUN_ID,
        "revision": _task.GIT_SHA,
        "ended_at_ms": int(ended.timestamp() * 1000),
        "commit": commit,
    }


@pytest.fixture(scope="module")
def wakes(tmp_path_factory: pytest.TempPathFactory) -> tuple[dict[str, Planted], dict[str, Any]]:
    """Every case planted, and what the TypeScript task made of each copy, in one process."""
    bun = shutil.which("bun")
    assert bun is not None, "Bun runs the TypeScript Gardener"
    assert (SERVICE / "node_modules").is_dir(), "install it: bun install --cwd services/gardener"
    scratch = tmp_path_factory.mktemp("compaction-expiry-parity")
    planted = {
        name: plant(case, scratch / str(number))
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


def _partial_listing(
    planted: Planted, sizes: dict[str, int], policy: TaskPolicy, today: date
) -> FileListing:
    """The wake's listing of a commit whose files are fetched from `planted.source` as they are asked for."""
    root = planted.python

    def under(paths: Sequence[str]) -> dict[str, int]:
        return {
            held: size
            for held, size in sizes.items()
            if any(held == p or held.startswith(f"{p}/") for p in paths)
        }

    def widen(entries: Sequence[str]) -> None:
        for held in sizes:
            above = held.rsplit("/", 1)[0]
            if any(
                held == e or held.startswith(f"{e}/") or e.startswith(f"{above}/") for e in entries
            ):
                (root / held).parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(planted.source / held, root / held)

    marks = [_repo(root, path) for path in paths_for_task(root, TASK, policy, None, today=today)]
    entries = [TreeEntry(path, "1" * 40, size) for path, size in under(marks).items()]
    return FileListing.from_commit(
        root,
        policy.owns,
        entries,
        {},
        paths=marks,
        widen=widen,
        lister=under,
        budget=planted.budget,
    )


def _python_wake(case: Case, planted: Planted) -> Pass:
    policy = _declared(case)
    context = _task._context(
        TASK,
        {TASK: policy},
        planted.python,
        today=case.today,
        period_range=None,
        wake=True,
        first_year=_task.first_ledger_year(),
    )
    changed: dict[str, Any] = {
        "operator_range": case.period_range,
        "period_range": case.period_range,
    }
    if planted.sizes is not None:
        changed["listing"] = _partial_listing(planted, planted.sizes, policy, case.today)
    return registry.bind(TASK, policy.kind, named_task_modules()).run(replace(context, **changed))


def _compare_index(period: Period, planted: Planted, rebuilt: tuple[str, ...]) -> None:
    """The same index in canonical bytes, save that a period TypeScript adopted also carries its file's digest."""
    python, typescript = (index_of(side, period) for side in (planted.python, planted.typescript))
    assert typescript.is_file() == python.is_file(), period
    if not python.is_file():
        return
    wrote = typescript.read_bytes()
    assert CompactIndex.model_validate_json(wrote).to_json().encode("utf-8") == wrote, period
    held = CompactIndex.model_validate_json(wrote).model_dump(mode="json")
    state = planted.typescript / ledger.STATE_DIRNAME
    for entry in held["entries"]:
        if entry["covers"] in rebuilt:
            packed = ledger.compact_path(state, LedgerName.VISUAL_PRUNES, period, entry["covers"])
            assert entry.pop("file_sha256") == hashlib.sha256(packed.read_bytes()).hexdigest()
    assert held == CompactIndex.model_validate_json(python.read_bytes()).model_dump(mode="json")


@pytest.mark.parametrize("name", CASES)
def test_the_typescript_compaction_expires_and_rebuilds_as_the_python_compaction_does(
    name: str, wakes: tuple[dict[str, Planted], dict[str, Any]], caplog: pytest.LogCaptureFixture
) -> None:
    case, planted, answer = CASES[name], wakes[0][name], wakes[1][name]
    dry_run = _declared(case).dry_run
    with caplog.at_level(logging.INFO, logger=event_log.__name__):
        passed = _python_wake(case, planted)

    assert (passed.stopped_because, passed.resume_from) == case.stops
    assert tuple(passed.periods.years_expired if passed.periods else ()) == case.expired
    assert (
        tuple(held.subject for held in passed.recovered if held.note is RecoveryNote.INDEX_REBUILT)
        == case.rebuilt
    )

    assert answer["error"] is None
    assert answer["run"]["check"] is None
    expected = sort_pass_paths(TypeAdapter(Pass).dump_python(passed, mode="json"))
    assert sort_pass_paths(answer["pass"]) == expected
    said = {
        kind: [
            held.model_dump(mode="json", exclude={"severity"})
            for held in events(caplog.records, model)
        ]
        for kind, model in TOLD.items()
    }
    told = {
        kind: [held["data"] for held in answer["events"] if held["type"] == kind] for kind in TOLD
    }
    # TypeScript's `reason` is the writer's word for a refusal; a refusal the Gardener's own code made has none.
    assert all(held.pop("reason") is None for held in told["gardener_period_refused"])
    assert told == said
    landed = ([], []) if dry_run else (expected["written"], expected["taken"])
    assert (sorted(answer["run"]["written"]), sorted(answer["run"]["deleted"])) == landed

    assert all(path.endswith(".json") for path in expected["written"])
    for period in Period:
        _compare_index(period, planted, case.rebuilt)
    for path in planted.seeded:
        assert (planted.typescript / path).is_file() == (planted.python / path).is_file(), path
    for side in (planted.python, planted.typescript):
        assert all((side / path).is_file() == dry_run for path in expected["taken"])
