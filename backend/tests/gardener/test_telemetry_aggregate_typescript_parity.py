"""Do the Python and the TypeScript telemetry-aggregate tasks fold the same census into the same summaries?

Temporary. The shard still runs the Python task in `idhazh.gardener.tasks.telemetry_aggregate`.
`services/gardener` holds the TypeScript task that replaces it, and nothing runs it yet, so until the shard flips this
test is what says the replacement answers as the original does. One census of six months is written by the real
Python ledger door, once, and copied file by file into a tree for each implementation: two days of every month, a
re-run of one day that files fewer rows than its first try, a work shard that files the same key as the census
with its machine named, and a day of eleven timed rows whose clocks differ, so the median and the ninetieth
percentile are told from the ranks beside them. Both tasks then run over their copy, dry and live, over whole folders, over a scheduled wake,
over a named range and under another lookback, and a second pass runs over the first one's summaries. What each says
matches field by field: the pass it reports, the summary rows (the TypeScript copy read back by the Python ledger
reader), the writer identity each summary file carries, the census files left on disk, and the refusal of a range a
person may not name.

Where the two differ on purpose, a Python defect the TypeScript port fixed, no case below stands on it. A dry run names
the file each summary would be filed in by a name from the door's own grammar and not by a version 5 name, which this
test compares as `<file_id>`. A full-grain series that keeps every month raises in Python, which asks for the names of
a listing that named nothing. A month the census holds in a year file is read from that file, which Python never
fetches. A file or an index the census cannot read stops the pass in TypeScript, where Python folds what it could read
and calls the month summarised.

Delete this file, and the harness it runs, `services/gardener/test/print-telemetry-aggregate-runs.ts`, with the
Python task when the shard flips.
"""

from __future__ import annotations

import dataclasses
import json
import re
import shutil
import subprocess
from dataclasses import dataclass
from datetime import date
from pathlib import Path
from typing import Any, Final

import pytest
from retention._trees import TERMINAL_ORDER, TODAY, health_row, months_back
from support.ledger import writer_identity
from support.paths import REPO_ROOT

from idhazh import ledger
from idhazh.contracts.base import ServerJob
from idhazh.contracts.item_health import ItemHealthRow, ItemStage
from idhazh.contracts.item_health_summary import ItemHealthSummaryRow
from idhazh.contracts.ledger_name import LedgerName
from idhazh.prune_pass import Pass

from .tasks._task import run_task

pytestmark = pytest.mark.contract

NAME: Final = "telemetry-aggregate"
SERVICE: Final = REPO_ROOT / "services" / "gardener"
HARNESS: Final = SERVICE / "test" / "print-telemetry-aggregate-runs.ts"
#: A file the ledger door names by a fresh id, spelled the way a recorded path spells it.
_FILE_ID: Final = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
#: The months the census holds, oldest first: the window keeps 2025-07 onwards, so four are past it and two are inside.
HISTORY: Final = months_back(date(2025, 8, 30), 6)
#: The one day the re-run and the work shard file into.
BUSY_DAY: Final = "2025-04-04"
#: The one day that holds a group big enough to tell the median and the ninetieth percentile from their neighbours.
SPREAD_DAY: Final = f"{HISTORY[2]}-17"


def build_census(root: Path) -> list[str]:
    """Write the census through the real Python door, and name every file it wrote, repository-relative and POSIX."""
    state = root / ledger.STATE_DIRNAME
    written: list[Path] = []

    def file_rows(day: str, rows: list[ItemHealthRow], **identity: Any) -> None:
        written.extend(
            ledger.persist(
                state,
                rows,
                ledger=LedgerName.ITEM_HEALTH,
                covers=day,
                identity=writer_identity(f"{day}-1", **identity),
            )
        )

    for index, month in enumerate(HISTORY):
        for day_of_month in (4, 17):
            day = f"{month}-{day_of_month:02d}"
            rows = [
                health_row(day=day, run=1, number=index * 100 + position, stage=stage)
                for position, stage in enumerate(TERMINAL_ORDER)
            ]
            # The second run of the day files one more publish row, under a key of its own.
            rows.append(health_row(day=day, run=2, number=index * 100 + 50, stage=ItemStage.PUBLISH))
            file_rows(day, rows, producer="tests.parity:census")
    # A re-run replaces its first try, even when it files fewer rows.
    first = [health_row(day=BUSY_DAY, run=1, number=900 + n, stage=ItemStage.PUBLISH) for n in (1, 2, 3)]
    file_rows(BUSY_DAY, first, attempt=1, producer="tests.parity:rerun")
    file_rows(BUSY_DAY, first[:2], attempt=2, producer="tests.parity:rerun")
    # A work shard files the key of the re-run's first item with its machine named, and different clocks.
    named = ItemHealthRow.model_validate(
        {**first[0].model_dump(), "machine_job": "work", "machine_shard": 0,
         "fetch_ms": 7, "extract_ms": 7, "summarize_ms": 7}
    )
    file_rows(BUSY_DAY, [named], job=ServerJob.WORK, producer="tests.parity:work")
    # Ten fetch rows of distinct clocks, 1 to 10 milliseconds, beside the day's own one of 900.
    spread = [
        ItemHealthRow.model_validate(
            {**health_row(day=SPREAD_DAY, run=3, number=800 + n, stage=ItemStage.FETCH).model_dump(), "fetch_ms": n}
        )
        for n in range(1, 11)
    ]
    file_rows(SPREAD_DAY, spread, producer="tests.parity:spread")
    return [path.relative_to(root).as_posix() for path in written]


@dataclass(frozen=True)
class Case:
    """One way of asking the task, and whether the ask is one a person may not make."""

    dry_run: bool
    wake: bool = False
    period_range: tuple[str, str] | None = None
    changes: dict[str, Any] = dataclasses.field(default_factory=dict)
    passes: int = 1
    refused: bool = False


def cases() -> dict[str, Case]:
    found: dict[str, Case] = {}
    for dry_run in (True, False):
        mode = "dry" if dry_run else "live"
        found[f"{mode}, whole folders"] = Case(dry_run)
        found[f"{mode}, a scheduled wake"] = Case(dry_run, wake=True)
        found[f"{mode}, a named range"] = Case(dry_run, period_range=("2025-03", "2025-04"))
        found[f"{mode}, a lookback of twenty"] = Case(dry_run, changes={"lookback": 20})
    found["live, a second pass finds the first one's summaries"] = Case(False, passes=2)
    found["live, a second pass over a named range"] = Case(False, period_range=("2025-04", "2025-05"), passes=2)
    found["dry, a range into the kept months"] = Case(True, period_range=("2025-06", "2025-07"), refused=True)
    found["dry, a range of days"] = Case(True, period_range=("2025-03-01", "2025-03-31"), refused=True)
    found["dry, a range written backwards"] = Case(True, period_range=("2025-04", "2025-03"), refused=True)
    return found


@dataclass(frozen=True)
class Ran:
    """What one implementation did with one case: the passes it reported, or the error that stopped it."""

    passes: list[dict[str, Any]]
    error: str | None
    root: Path


def as_json(outcome: Pass) -> dict[str, Any]:
    plain: dict[str, Any] = json.loads(json.dumps(dataclasses.asdict(outcome), default=str))
    plain["written"] = [_FILE_ID.sub("<file_id>", path) for path in plain["written"]]
    plain["appended"] = [_FILE_ID.sub("<file_id>", path) for path in plain["appended"]]
    return plain


def settings_of(case: Case) -> dict[str, Any]:
    return {"dry_run": case.dry_run, **case.changes}


def copy_census(template: Path, census: list[str], root: Path) -> None:
    """The census files, by name, into a fresh tree."""
    for relative in census:
        target = root / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(template / relative, target)


def build_trees(base: Path, template: Path, census: list[str], all_cases: dict[str, Case]) -> dict[str, tuple[Path, Path]]:
    built: dict[str, tuple[Path, Path]] = {}
    for index, label in enumerate(all_cases):
        python_root, typescript_root = base / f"python-{index}", base / f"typescript-{index}"
        copy_census(template, census, python_root)
        copy_census(template, census, typescript_root)
        built[label] = (python_root, typescript_root)
    return built


def run_python(all_cases: dict[str, Case], trees: dict[str, tuple[Path, Path]]) -> dict[str, Ran]:
    runs: dict[str, Ran] = {}
    for label, case in all_cases.items():
        root = trees[label][0]
        try:
            passes = [
                as_json(
                    run_task(
                        NAME, root, today=TODAY, period_range=case.period_range, wake=case.wake, **settings_of(case)
                    )
                )
                for _ in range(case.passes)
            ]
        except ValueError as error:
            runs[label] = Ran([], type(error).__name__, root)
        else:
            runs[label] = Ran(passes, None, root)
    return runs


def run_typescript(all_cases: dict[str, Case], trees: dict[str, tuple[Path, Path]]) -> dict[str, Ran]:
    """What the TypeScript task says for every case, from one process."""
    bun = shutil.which("bun")
    assert bun, "Install Bun to run the telemetry aggregate parity gate"
    assert (SERVICE / "node_modules").is_dir(), (
        "Install the Gardener package first: bun install --frozen-lockfile --cwd services/gardener"
    )
    request = [
        {
            "name": label,
            "root": str(trees[label][1]),
            "today": TODAY.isoformat(),
            "wake": case.wake,
            "period_range": None if case.period_range is None else list(case.period_range),
            "changes": settings_of(case),
            "passes": case.passes,
        }
        for label, case in all_cases.items()
    ]
    completed = subprocess.run(
        [bun, "--no-install", "run", str(HARNESS)], cwd=SERVICE, input=json.dumps(request),
        text=True, encoding="utf-8", capture_output=True, check=False, timeout=600,
    )
    assert completed.returncode == 0, completed.stderr
    runs: dict[str, Ran] = {}
    for row in json.loads(completed.stdout):
        label = row["name"]
        passes: list[dict[str, Any]] = row.get("passes", [])
        for said in passes:
            said["written"] = [_FILE_ID.sub("<file_id>", path) for path in said["written"]]
            said["appended"] = [_FILE_ID.sub("<file_id>", path) for path in said["appended"]]
        runs[label] = Ran(passes, row.get("error"), trees[label][1])
    return runs


def census_bytes(root: Path, census: list[str]) -> dict[str, bytes]:
    """The census files' bytes, by the names the census was written under: the named paths, never a walk."""
    return {relative: (root / relative).read_bytes() for relative in census}


def filed(root: Path, written: list[str]) -> dict[str, Any]:
    """What a root's summary files hold, read by the Python ledger reader, and the writer each one names."""
    state = root / ledger.STATE_DIRNAME
    days = sorted({"-".join(path.split("/")[3:6]) for path in written})
    months = sorted({day[:7] for day in days})
    rows = [
        row.model_dump(mode="json")
        for month in months
        for row in ledger.load_days(
            state, LedgerName.ITEM_HEALTH_SUMMARY, ledger.month_days(month), model=ItemHealthSummaryRow
        )
    ]
    # The writer and the instant are the two things that differ between two files of one pass.
    kept = ("version", "row_schema_version", "tier", "ledger", "covers", "identity", "unit_id", "compression")
    envelopes = [
        {key: held.envelope.model_dump(mode="json")[key] for key in kept}
        for held in ledger.list_raw_files(state, LedgerName.ITEM_HEALTH_SUMMARY, days=days)
    ]
    return {"rows": rows, "envelopes": envelopes}


def disagreements(
    label: str, case: Case, census: list[str], template: Path, python: Ran, typescript: Ran
) -> list[str]:
    """Every way the two implementations differ on one case, each said in a line."""
    found: list[str] = []
    if case.refused:
        if python.error != "ValueError":
            found.append(f"{label}: the Python task no longer refuses ({python.error})")
        if typescript.error != "TaskInputError":
            found.append(f"{label}: the TypeScript task did not refuse alike ({typescript.error})")
        return found
    if python.error is not None or typescript.error is not None:
        return [f"{label}: one side stopped ({python.error}, {typescript.error})"]
    if typescript.passes != python.passes:
        found.append(
            f"{label}: the passes differ\n  python:     {python.passes}\n  typescript: {typescript.passes}"
        )
    untouched = census_bytes(template, census)
    if census_bytes(python.root, census) != untouched or census_bytes(typescript.root, census) != untouched:
        found.append(f"{label}: a pass changed a census file")
    if not case.dry_run and python.passes:
        written = [path for each in python.passes for path in each["written"]]
        if filed(typescript.root, written) != filed(python.root, written):
            found.append(f"{label}: the summaries differ")
    elif python.passes and any(each["written"] for each in python.passes):
        for root in (python.root, typescript.root):
            if (root / "state" / "raw" / "item-health-summary").exists():
                found.append(f"{label}: a dry run filed a summary under {root.name}")
    return found


def test_the_typescript_task_folds_what_the_python_task_folds(tmp_path: Path) -> None:
    """One test, so the census, the Python passes and the one TypeScript process are each built once, whichever worker runs it."""
    template = tmp_path / "template"
    census = build_census(template)
    all_cases = cases()
    trees = build_trees(tmp_path, template, census, all_cases)
    python_runs = run_python(all_cases, trees)
    typescript_runs = run_typescript(all_cases, trees)

    problems = [
        line
        for label, case in all_cases.items()
        for line in disagreements(label, case, census, template, python_runs[label], typescript_runs[label])
    ]
    # Two tasks that both folded nothing would agree and prove nothing.
    for label in ("live, whole folders", "live, a lookback of twenty", "live, a second pass finds the first one's summaries"):
        first = python_runs[label].passes[0] if python_runs[label].passes else None
        if first is None or not first["written"]:
            problems.append(f"{label}: the Python task folded nothing over the census built for it")
    second = python_runs["live, a second pass finds the first one's summaries"].passes
    if len(second) != 2 or second[1]["written"]:
        problems.append("a month already summarised was folded again")
    # Two tasks that both counted a re-run's first try, or both ignored the machine a row names, would agree and prove
    # nothing. The busy day holds the day's own two publish rows, the re-run's two (its third item is replaced), and the
    # named row, which replaces the re-run's first item: four items, and the named row's 21 milliseconds are in the total.
    live = python_runs["live, whole folders"]
    written = [path for each in live.passes for path in each["written"]]
    summaries = filed(live.root, written)["rows"]
    summarised = [row for row in summaries if (row["date"], row["stage"]) == (BUSY_DAY, "publish")]
    if [(row["items"], row["sum_ms"]) for row in summarised] != [(4, 450_121)]:
        problems.append(f"the busy day did not fold as the census was built to fold: {summarised}")
    # Eleven timed rows, 1 to 10 and 900 milliseconds: the median is the sixth and the ninetieth percentile the tenth.
    spread = [
        (row["items"], row["timed"], row["p50_ms"], row["p90_ms"], row["max_ms"], row["sum_ms"])
        for row in summaries
        if (row["date"], row["stage"]) == (SPREAD_DAY, "fetch")
    ]
    if spread != [(11, 11, 6, 10, 900, 955)]:
        problems.append(f"the spread day did not fold as the census was built to fold: {spread}")
    assert not problems, "\n".join(problems)
