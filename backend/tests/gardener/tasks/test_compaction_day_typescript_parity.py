"""Do the TypeScript compaction steps come to what the Python compaction comes to over the same trees?

Temporary: it runs both implementations of the compaction, so it is deleted with the
Python task when the TypeScript one takes it over.

The Python ledger door writes each case's tree once. It is copied twice, the Python
compaction wakes one copy and the TypeScript task, through the shard runner, wakes the
other. The runner's print harness wakes every case in one process. Every read is of a
file the case or a pass names (CLAUDE.md Guardrail 12).
"""

from __future__ import annotations

import hashlib
import json
import logging
import shutil
import subprocess
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field, replace
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any, Final

import pyarrow.parquet as pq
import pytest
from pydantic import TypeAdapter
from support.ledger import writer_identity
from support.paths import CONFIG_DIR, CONTRACT_FIXTURES_DIR, REPO_ROOT, read_text

from idhazh import ledger
from idhazh.contracts.base import Contract, ServerJob
from idhazh.contracts.collection_prune import CollectionPruneRow, StopReason
from idhazh.contracts.feed_health import FeedHealthRow, FetchOutcome
from idhazh.contracts.file_envelope import Period
from idhazh.contracts.gardener_events import PeriodRefused, PeriodsChosen
from idhazh.contracts.knobs.gardener import TaskPolicy
from idhazh.contracts.ledger_index import CompactIndex
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.run_shards import RunShards
from idhazh.contracts.seen import SeenRow
from idhazh.contracts.visual_prune import VisualPruneRow
from idhazh.gardener import event_log, registry
from idhazh.gardener.file_listing import FileListing, TreeEntry
from idhazh.gardener.period_inputs import paths_for_task, scheduled_range
from idhazh.prune_pass import Pass

from .._events import events
from .._garden import a_config, named_task_modules
from . import _closed_period_trees as closed
from . import _task
from ._oracle_tree import RUN_ID
from .test_compaction import a_pass, a_record, filed, recorded
from .test_compaction_years import PACKS as YEAR_KNOBS
from .test_compaction_years import TODAY as YEAR_TODAY

pytestmark = pytest.mark.contract

SERVICE: Final = REPO_ROOT / "services" / "gardener"
HARNESS: Final = SERVICE / "test" / "print-compaction-run.ts"
TODAY: Final = date(2026, 9, 20)
ROWS: Final[dict[LedgerName, type[Contract]]] = {
    LedgerName.FEED_HEALTH: FeedHealthRow,
    LedgerName.GARDENER: CollectionPruneRow,
    LedgerName.RUN_SHARDS: RunShards,
    LedgerName.SEEN: SeenRow,
    LedgerName.VISUAL_PRUNES: VisualPruneRow,
}
#: The TypeScript run-shards contract declares its two settlement columns itself, so there
#: they come before the identity cells; Python writes them after.
COLUMN_ORDER_DIFFERS: Final = frozenset({LedgerName.RUN_SHARDS})

type Wake = Callable[[], None]
type Plant = Callable[[Path, Wake], list[Path]]


@dataclass(frozen=True)
class Case:
    """One tree, the wake both sides give it, and what Python must come to for the case to ask it."""

    ledger: LedgerName
    plant: Plant
    stops: tuple[StopReason, str | None]
    packs: tuple[str, ...]
    knobs: dict[str, Any] = field(default_factory=dict)
    partial: bool = False
    today: date = TODAY
    #: The month and year files the compared wake writes.
    coarser: tuple[tuple[Period, str], ...] = ()
    #: The months a person named for the compared wake; None for a scheduled one.
    period_range: tuple[str, str] | None = None


def _filed(
    root: Path, which: LedgerName, day: str, rows: Sequence[Contract], *, run: str,
    job: ServerJob = ServerJob.ASSEMBLE, attempt: int = 1,
) -> Path:
    (written,) = ledger.persist(
        root / ledger.STATE_DIRNAME, list(rows), ledger=which, covers=day,
        identity=writer_identity(run, attempt=attempt, job=job, producer="tests.parity"),
    )
    return written


def _new_day(root: Path, wake: Wake) -> list[Path]:
    """Run-shards keeps a numeric count over an absent one, else the count filed last."""

    def count(day: str, run: str, shards: int | None) -> list[RunShards]:
        return [RunShards(version=RunShards.schema_version(), date=day, run_id=run, shards=shards)]

    which, first, second = LedgerName.RUN_SHARDS, "2026-09-17", "2026-09-18"
    return [
        _filed(root, which, first, count(first, f"{first}-1", 3), run=f"{first}-10"),
        _filed(root, which, first, count(first, f"{first}-1", None), run=f"{first}-11"),
        _filed(root, which, first, count(first, f"{first}-2", 2), run=f"{first}-12"),
        _filed(root, which, first, count(first, f"{first}-2", 3), run=f"{first}-13"),
        _filed(root, which, second, count(second, f"{second}-1", 4), run=f"{second}-10"),
    ]


def _health(
    day: str, feed: str, hour: int, outcome: FetchOutcome, *, items: int = 0, detail: str | None = None
) -> FeedHealthRow:
    return FeedHealthRow(
        run_id=f"{day}-1", date=day, feed_id=feed, checked_at=f"{day}T{hour:02d}:00:00Z",
        outcome=outcome, items=items, detail=detail,
    )


def _several_days(root: Path, wake: Wake) -> list[Path]:
    """Two writers file one run's verdicts: an answer beats a later failure, else the later read.

    The failure that loses carries a `detail` the answer leaves empty, so the settlement
    drops a filled cell.
    """
    which, day = LedgerName.FEED_HEALTH, "2026-09-16"
    ok, down = FetchOutcome.OK, FetchOutcome.TRANSIENT
    planned = [_health(day, "alpha", 6, ok, items=5), _health(day, "beta", 6, down), _health(day, "gamma", 6, ok, items=2)]
    assembled = [_health(day, "alpha", 7, down, detail="timed out"), _health(day, "beta", 8, down)]
    return [
        _filed(root, which, day, planned, run=f"{day}-1", job=ServerJob.PLAN),
        _filed(root, which, day, assembled, run=f"{day}-1"),
        *(
            _filed(root, which, later, [_health(later, "alpha", 6, ok, items=1)], run=f"{later}-1")
            for later in ("2026-09-17", "2026-09-18")
        ),
    ]


def _beyond_cap(root: Path, wake: Wake) -> list[Path]:
    return [
        _filed(root, LedgerName.FEED_HEALTH, day, [_health(day, "alpha", 6, FetchOutcome.OK, items=1)], run=f"{day}-1")
        for day in (f"2026-09-{number}" for number in range(13, 17))
    ]


def _re_run(root: Path, wake: Wake) -> list[Path]:
    """Attempt 1 filed two records and was packed; attempt 2 filed one, which must replace both."""
    state, day, run = root / ledger.STATE_DIRNAME, "2026-09-17", "2026-09-17-1"
    recorded(state, [a_record(task, run=run, attempt=1, on=day) for task in ("seen", "traces")], attempt=1)
    wake()
    return [recorded(state, [a_record("seen", run=run, attempt=2, on=day)], attempt=2)]


def _late_beside_packed(root: Path, wake: Wake) -> list[Path]:
    """A day packed, then late raw files: one repeating its key with other cells, one with a new key."""
    day = "2026-09-17"
    filed(root, a_pass(day, run="1"))
    wake()
    return [
        _filed(root, LedgerName.VISUAL_PRUNES, day, [a_pass(day, run=run, before=before)], run=f"{day}-{run}")
        for run, before in (("1", 2000), ("2", 3000))
    ]


def _late_before_first(root: Path, wake: Wake) -> list[Path]:
    """Days packed from 09-12 over four wakes, then a late row four days before the first."""
    filed(root, a_pass("2026-09-12"))
    for _ in range(4):
        wake()
    return [filed(root, a_pass("2026-09-08"))]


def _skipped_days(root: Path, wake: Wake) -> list[Path]:
    """Days packed, two dropped from the index, one of those with a late raw file."""
    filed(root, a_pass("2026-09-12"))
    wake()
    for day in ("2026-09-14", "2026-09-15"):
        closed.unnamed(root, day)
    return [filed(root, a_pass("2026-09-15", run="2"))]


def _first_run(root: Path, wake: Wake) -> list[Path]:
    """No index yet: the looked-back months are packed, May is older, and a repeated sighting is kept once."""

    def sighted(address: str, run: str, hour: int) -> list[SeenRow]:
        day = run[:10]
        return [
            SeenRow(
                version=SeenRow.schema_version(),
                url_key=hashlib.sha256(address.encode()).hexdigest(),
                first_seen_at=f"{day}T{hour:02d}:00:00Z", first_seen_run=run,
            )
        ]

    which = LedgerName.SEEN
    return [
        _filed(root, which, "2026-05-05", sighted("a", "2026-05-05-1", 5), run="2026-05-05-1"),
        _filed(root, which, "2026-09-15", sighted("b", "2026-09-15-1", 5), run="2026-09-15-10"),
        _filed(root, which, "2026-09-15", sighted("b", "2026-09-15-1", 6), run="2026-09-15-11"),
        _filed(root, which, "2026-09-16", sighted("c", "2026-09-16-1", 5), run="2026-09-16-1"),
    ]


def _unreadable(root: Path, wake: Wake) -> list[Path]:
    """Two good files, one holding a list column, beside a file cut short and one that is no ledger file."""
    state, day = root / ledger.STATE_DIRNAME, "2026-09-17"
    fixture = CONTRACT_FIXTURES_DIR / "collection-prune-row" / "a-compaction-that-recovered-three-periods.json"
    listed = CollectionPruneRow.from_json(read_text(fixture)).model_copy(
        update={
            "date": day, "task": "compact-seen", "run_id": f"{day}-1", "attempt": 1,
            "job": ServerJob.RUN_TASKS, "shard": 0,
        }
    )
    good = recorded(state, [listed], attempt=1)
    other = recorded(state, [a_record("traces", run=f"{day}-2", attempt=1, on=day)], attempt=1)
    cut = good.with_name("cut-short.parquet")
    cut.write_bytes(good.read_bytes()[: good.stat().st_size // 2])
    notes = good.with_name("notes.txt")
    notes.write_bytes(b"not a ledger file\n")
    return [good, other, cut, notes]


def _visual_days(*days: str) -> Plant:
    def plant(root: Path, wake: Wake) -> list[Path]:
        return [filed(root, a_pass(day)) for day in days]

    return plant


def _not_due(root: Path, wake: Wake) -> list[Path]:
    today = TODAY.isoformat()
    row = RunShards(version=RunShards.schema_version(), date=today, run_id=f"{today}-1", shards=1)
    return [_filed(root, LedgerName.RUN_SHARDS, today, [row], run=f"{today}-1")]


def _nothing(root: Path, wake: Wake) -> list[Path]:
    (root / ledger.STATE_DIRNAME).mkdir(parents=True)
    return []


EXHAUSTED: Final = (StopReason.EXHAUSTED, None)
VISUALS: Final = LedgerName.VISUAL_PRUNES
#: Enough periods for the planting wake to pack every day since July, so July closes next.
MONTH_KNOBS: Final = {"max_periods_per_run": 200}
JULY: Final = (Period.MONTHLY, "2026-07")
AUGUST: Final = (Period.MONTHLY, "2026-08")


def _year_case(plant: Plant, stops: tuple[StopReason, str | None] = EXHAUSTED, *, packed: bool = True) -> Case:
    coarser = ((Period.YEARLY, "2026"),) if packed else ()
    return Case(VISUALS, plant, stops, (), YEAR_KNOBS, today=YEAR_TODAY, coarser=coarser)


CASES: Final[dict[str, Case]] = {
    "a new day": Case(LedgerName.RUN_SHARDS, _new_day, EXHAUSTED, ("2026-09-17", "2026-09-18")),
    "several days under the cap": Case(
        LedgerName.FEED_HEALTH, _several_days, EXHAUSTED, ("2026-09-16", "2026-09-17", "2026-09-18")
    ),
    "days beyond the cap": Case(
        LedgerName.FEED_HEALTH, _beyond_cap, (StopReason.CEILING, "2026-09-15"),
        ("2026-09-13", "2026-09-14"), knobs={"max_periods_per_run": 2},
    ),
    "a re-run into a packed day": Case(LedgerName.GARDENER, _re_run, EXHAUSTED, ("2026-09-17",)),
    "a late file beside a packed day": Case(LedgerName.VISUAL_PRUNES, _late_beside_packed, EXHAUSTED, ("2026-09-17",)),
    "a late file before the first day": Case(
        LedgerName.VISUAL_PRUNES, _late_before_first, (StopReason.CEILING, "2026-09-09"), (),
        knobs={"max_periods_per_run": 2},
    ),
    "days the history skips": Case(VISUALS, _skipped_days, EXHAUSTED, ("2026-09-15",)),
    "a named range leaves skipped days outside it": Case(
        VISUALS, _skipped_days, EXHAUSTED, (), period_range=("2026-08", "2026-08")
    ),
    "a first run": Case(LedgerName.SEEN, _first_run, EXHAUSTED, ("2026-09-15", "2026-09-16")),
    "unreadable raw files": Case(LedgerName.GARDENER, _unreadable, EXHAUSTED, ("2026-09-17",)),
    "a dry run": Case(
        LedgerName.VISUAL_PRUNES, _visual_days("2026-09-16", "2026-09-17"), EXHAUSTED,
        ("2026-09-16", "2026-09-17"), knobs={"dry_run": True},
    ),
    "no day due yet": Case(LedgerName.RUN_SHARDS, _not_due, EXHAUSTED, ()),
    "an empty ledger": Case(LedgerName.FEED_HEALTH, _nothing, EXHAUSTED, ()),
    "a download budget two days fit": Case(
        LedgerName.VISUAL_PRUNES, _visual_days("2026-09-14", "2026-09-15", "2026-09-16"),
        (StopReason.CEILING, "2026-09-16"), ("2026-09-14", "2026-09-15"), partial=True,
    ),
    "a month closes": Case(VISUALS, closed.a_closing_month, EXHAUSTED, (), MONTH_KNOBS, coarser=(JULY,)),
    "a month with days lost": Case(
        VISUALS, closed.a_month_with_days_missing, EXHAUSTED, (), MONTH_KNOBS, coarser=(JULY,)
    ),
    "a month a late file holds": Case(
        VISUALS, closed.a_month_a_late_file_holds, EXHAUSTED, ("2026-07-20",), MONTH_KNOBS
    ),
    "a held month with an unnamed day": Case(
        VISUALS, closed.a_held_month_with_an_unnamed_day, EXHAUSTED, ("2026-07-20",), MONTH_KNOBS
    ),
    "a month kept from its own file": Case(
        VISUALS, closed.a_month_written_before_its_indexes, EXHAUSTED, (), MONTH_KNOBS
    ),
    "a month its own file disagrees with": Case(
        VISUALS, closed.a_month_file_that_disagrees, (StopReason.FAILED, "2026-07"), (), MONTH_KNOBS
    ),
    "late files into a closed month": Case(
        VISUALS, closed.late_files_into_a_closed_month, EXHAUSTED, (), coarser=(AUGUST,)
    ),
    "unreadable late files": Case(VISUALS, closed.unreadable_late_files, EXHAUSTED, (), coarser=(AUGUST,)),
    "only an unreadable late file": Case(VISUALS, closed.only_an_unreadable_late_file, EXHAUSTED, ()),
    "a late file for a month gone": Case(
        VISUALS, closed.a_late_file_for_a_month_gone, (StopReason.DEFERRED, "2026-08"), ()
    ),
    "a late file for an unreadable month": Case(
        VISUALS, closed.a_late_file_for_an_unreadable_month, (StopReason.DEFERRED, "2026-08"), ()
    ),
    "a re-open counts against the cap": Case(
        VISUALS, closed.a_late_file_before_new_days, (StopReason.CEILING, "2026-09-17"), (),
        {"max_periods_per_run": 1}, coarser=(AUGUST,),
    ),
    "a refused re-open does not count": Case(
        VISUALS, closed.a_refused_reopen_before_a_new_day, (StopReason.DEFERRED, "2026-08"), ("2026-09-18",),
        {"max_periods_per_run": 1},
    ),
    "late files over the day cap": Case(
        VISUALS, closed.late_files_over_the_day_cap, (StopReason.CEILING, "2026-08"), (),
        {"max_raw_files_per_period": 2}, coarser=(AUGUST,),
    ),
    "a finished year": _year_case(closed.a_finished_year_of_months),
    "a year with an unreadable month": _year_case(closed.a_year_with_an_unreadable_month),
    "a year with a month file gone": _year_case(closed.a_year_with_a_month_file_gone),
    "a year missing a month": _year_case(closed.a_year_missing_a_month),
    "a year missing a month a raw day waits in": _year_case(
        closed.a_year_missing_a_month_a_raw_day_waits_in, (StopReason.FAILED, "2026"), packed=False
    ),
    "a year taking a month no entry names": _year_case(closed.a_year_with_a_month_no_entry_names),
    "a year file no entry names": _year_case(closed.a_year_file_no_entry_names, packed=False),
}


def declared(case: Case) -> tuple[str, TaskPolicy]:
    """The committed declaration of the case's ledger, live, with no yearly knob and the case's own knobs."""
    name = f"compact-{case.ledger.value}"
    held = json.loads(read_text(CONFIG_DIR / "gardener" / f"{name}.json"))
    held.update({"dry_run": False, "yearly_keep_months": None, "yearly_prune_enable": False} | case.knobs)
    policy: TaskPolicy = TypeAdapter(TaskPolicy).validate_python(held)
    return name, policy


@dataclass(frozen=True)
class Planted:
    """A case's two copies of one tree, and, on a partial checkout, where its raw files wait."""

    python: Path
    typescript: Path
    #: The seeded files, by repository path.
    seeded: tuple[str, ...]
    source: Path
    #: Each seeded file's size, for a partial checkout, and the byte budget.
    sizes: dict[str, int] | None
    budget: int | None


def plant(name: str, case: Case, scratch: Path) -> Planted:
    task, policy = declared(case)
    tree = scratch / "tree"

    def wake() -> None:
        _task.run_declared(task, policy, tree, today=case.today, first_year=_task.first_ledger_year())

    raw = [path.relative_to(tree).as_posix() for path in case.plant(tree, wake)]
    sizes = budget = None
    source = scratch / "source"
    if case.partial:
        sizes = {path: (tree / path).stat().st_size for path in raw}
        budget = sum(sizes.values()) - 1
        for path in raw:
            (source / path).parent.mkdir(parents=True, exist_ok=True)
            (tree / path).rename(source / path)
    copies = {side: scratch / side for side in ("python", "typescript")}
    declaration = scratch / f"{task}.json"
    declaration.write_text(json.dumps(policy.model_dump(mode="json")), encoding="ascii")
    for copy in copies.values():
        shutil.copytree(tree, copy)
        a_config(copy, declaration)
    return Planted(copies["python"], copies["typescript"], tuple(raw), source, sizes, budget)


def _asked(name: str, case: Case, planted: Planted) -> dict[str, Any]:
    task, _ = declared(case)
    commit = None
    if planted.sizes is not None:
        files = [[path, size] for path, size in planted.sizes.items()]
        commit = {"source": str(planted.source), "files": files, "budget_bytes": planted.budget}
    ended = datetime(case.today.year, case.today.month, case.today.day, 2, tzinfo=UTC)
    return {
        "name": name, "root": str(planted.typescript), "task": task, "period_range": case.period_range,
        "today": case.today.isoformat(), "run_id": RUN_ID, "revision": _task.GIT_SHA,
        "ended_at_ms": int(ended.timestamp() * 1000), "commit": commit,
    }


@pytest.fixture(scope="module")
def wakes(tmp_path_factory: pytest.TempPathFactory) -> tuple[dict[str, Planted], dict[str, Any]]:
    """Every case planted, and what the TypeScript task made of each copy, in one process."""
    bun = shutil.which("bun")
    assert bun is not None, "Bun runs the TypeScript Gardener"
    assert (SERVICE / "node_modules").is_dir(), "install it: bun install --cwd services/gardener"
    scratch = tmp_path_factory.mktemp("compaction-day-parity")
    planted = {name: plant(name, case, scratch / str(number)) for number, (name, case) in enumerate(CASES.items())}
    asked = [_asked(name, CASES[name], held) for name, held in planted.items()]
    ran = subprocess.run(
        [bun, "--no-install", "run", str(HARNESS)], cwd=SERVICE, input=json.dumps(asked),
        capture_output=True, text=True, encoding="utf-8", check=False,
    )
    assert ran.returncode == 0, ran.stderr
    return planted, {answer["name"]: answer for answer in json.loads(ran.stdout)}


def python_wake(case: Case, planted: Planted) -> Pass:
    task, policy = declared(case)
    root = planted.python
    context = _task._context(
        task, {task: policy}, root, today=case.today, period_range=None, wake=True,
        first_year=_task.first_ledger_year(),
    )
    if case.period_range is not None:
        # The runner lists a named range as it lists a wake; only the steps' bounds differ.
        context = replace(context, operator_range=case.period_range, period_range=case.period_range)
    held = registry.bind(task, policy.kind, named_task_modules())
    if planted.sizes is None:
        return held.run(context)
    sizes, source = planted.sizes, planted.source

    def under(paths: Sequence[str]) -> dict[str, int]:
        return {held: size for held, size in sizes.items() if any(held == p or held.startswith(f"{p}/") for p in paths)}

    def widen(entries: Sequence[str]) -> None:
        for held in sizes:
            above = held.rsplit("/", 1)[0]
            if any(held == e or held.startswith(f"{e}/") or e.startswith(f"{above}/") for e in entries):
                (root / held).parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(source / held, root / held)

    named = [
        path.relative_to(root).as_posix()
        for path in paths_for_task(root, task, policy, scheduled_range(task, policy, case.today), today=case.today)
    ]
    listing = FileListing.from_commit(
        root, policy.owns, [TreeEntry(path, "1" * 40, size) for path, size in under(named).items()], {},
        paths=named, widen=widen, lister=under, budget=planted.budget,
    )
    return held.run(replace(context, listing=listing))


def _passed(payload: dict[str, Any]) -> dict[str, Any]:
    """A pass with its paths sorted: the two engines may list one period's files in a different order."""
    return payload | {"written": sorted(payload["written"]), "taken": sorted(payload["taken"])}


def _listed(data: bytes) -> dict[str, Any]:
    """An index with no cell the engine that wrote its files moves: their sizes and digests."""
    held = CompactIndex.model_validate_json(data).model_dump(mode="json")
    for entry in held["entries"]:
        del entry["bytes"]
        entry.pop("file_sha256", None)
    return held


def _envelope(path: Path) -> dict[str, Any]:
    held = ledger.read_envelope(path).model_dump(mode="json")
    for engine in ("written_at_ms", "file_id", "writer", "writer_version"):
        del held[engine]
    return held


def _table(path: Path) -> tuple[list[tuple[str, str]], list[dict[str, Any]]]:
    held = pq.ParquetFile(path).read()
    # The two engines name a list's child differently; pyarrow reads the same values.
    columns = [(column.name, str(column.type).replace("element:", "item:")) for column in held.schema]
    return columns, held.to_pylist()


def _compare_written(which: LedgerName, path: str, planted: Planted) -> None:
    python, typescript = planted.python / path, planted.typescript / path
    assert python.is_file() and typescript.is_file(), path
    if path.endswith(".json"):
        wrote = typescript.read_bytes()
        assert CompactIndex.model_validate_json(wrote).to_json().encode("utf-8") == wrote, path
        assert _listed(wrote) == _listed(python.read_bytes()), path
    elif path.startswith(f"{ledger.STATE_DIRNAME}/compact/"):
        assert _envelope(typescript) == _envelope(python), path
        (ts_columns, ts_rows), (py_columns, py_rows) = _table(typescript), _table(python)
        if which in COLUMN_ORDER_DIFFERS:
            ts_columns, py_columns = sorted(ts_columns), sorted(py_columns)
        assert (ts_columns, ts_rows) == (py_columns, py_rows), path
        read = [
            ledger.load_registered_stored([side], ledger=which, model=ROWS[which])
            for side in (typescript, python)
        ]
        assert read[0] == read[1], path
    else:
        assert typescript.read_bytes() == python.read_bytes(), f"{path} is moved, not rewritten"


@pytest.mark.parametrize("name", CASES)
def test_the_typescript_steps_come_to_what_the_python_compaction_comes_to(
    name: str, wakes: tuple[dict[str, Planted], dict[str, Any]], caplog: pytest.LogCaptureFixture
) -> None:
    case, planted, answer = CASES[name], wakes[0][name], wakes[1][name]
    _, policy = declared(case)
    with caplog.at_level(logging.INFO, logger=event_log.__name__):
        passed = python_wake(case, planted)

    state = planted.python / ledger.STATE_DIRNAME
    packed = {
        ledger.compact_path(state, case.ledger, period, covers).relative_to(planted.python).as_posix()
        for period, covers in [*((Period.DAILY, day) for day in case.packs), *case.coarser]
    }
    compact = f"{ledger.STATE_DIRNAME}/compact/"
    assert (passed.stopped_because, passed.resume_from) == case.stops
    assert {path for path in passed.written if path.startswith(compact) and path.endswith(".parquet")} == packed

    assert answer["error"] is None
    assert answer["run"]["check"] is None
    expected = _passed(TypeAdapter(Pass).dump_python(passed, mode="json"))
    assert _passed(answer["pass"]) == expected

    def typescript(kind: str) -> list[dict[str, Any]]:
        return [held["data"] for held in answer["events"] if held["type"] == kind]

    said = [held.model_dump(mode="json", exclude={"severity"}) for held in events(caplog.records, PeriodsChosen)]
    assert typescript("gardener_periods_chosen") == said
    # Python names only the type and place of an error; the writer's word for a refusal is TypeScript's own.
    words = ("step", "period", "fault", "ledger_fault")
    refused = [held.model_dump(mode="json", include=set(words)) for held in events(caplog.records, PeriodRefused)]
    assert [{word: held[word] for word in words} for held in typescript("gardener_period_refused")] == refused
    landed = ([], []) if policy.dry_run else (expected["written"], expected["taken"])
    assert (sorted(answer["run"]["written"]), sorted(answer["run"]["deleted"])) == landed

    if policy.dry_run:
        for side in (planted.python, planted.typescript):
            assert all((side / path).is_file() for path in planted.seeded)
            assert not any((side / path).exists() for path in expected["written"])
        return
    for path in expected["written"]:
        _compare_written(case.ledger, path, planted)
    for side in (planted.python, planted.typescript):
        assert not any((side / path).exists() for path in expected["taken"])
    kept = set(planted.seeded) - set(expected["taken"])
    for path in kept:
        assert (planted.typescript / path).is_file() == (planted.python / path).is_file(), path
