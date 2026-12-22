"""Do the Python and the TypeScript retention tasks take the same files from the same tree?

Temporary. The shard still runs the Python tasks in `idhazh.gardener.tasks`. `services/gardener` holds the
TypeScript tasks that replace `traces`, `digest-fragments`, `trials` and `visual-prune`, and nothing runs them
yet, so until the shard flips this test is what says the replacement answers as the original does. For each task,
over a dry run and a live pass, over whole named folders and over a scheduled wake, over a named day and a named
month, and under a ceiling, one real tree is written twice: the Python task runs over one copy, and the TypeScript
task over the other. The pass they report matches field by field, the files left on disk are the same, a range a
person may not name is refused by both, and the report `visual-prune` files through the ledger door is the same row
under the same writer identity - read, for the TypeScript copy, by the Python ledger reader.

Where the two differ on purpose, a Python defect the TypeScript port fixed, no case below stands on it: a trial
path that names a month the calendar has not (`2026-13.csv`, `40000000001-00.jsonl`) is dated by arithmetic in
Python and, for a month of 00 or a year of 0001, raises; the TypeScript task keeps such a file. Delete this file,
and the harness it runs, `services/gardener/test/print-retention-passes.ts`, with the Python tasks when the shard flips.
"""

from __future__ import annotations

import dataclasses
import json
import re
import shutil
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Final

import pytest
from support.paths import REPO_ROOT

from idhazh import ledger, telemetry
from idhazh.contracts.base import ServerJob
from idhazh.contracts.ledger_name import LedgerName
from idhazh.prune_pass import Pass

from .tasks._oracle_tree import DIGEST, FRAGMENT_DAYS, TODAY, TRACE_RUNS, TRIAL_FILES, VISUAL_DAYS
from .tasks._task import run_task

pytestmark = pytest.mark.contract

SERVICE: Final = REPO_ROOT / "services" / "gardener"
HARNESS: Final = SERVICE / "test" / "print-retention-passes.ts"
#: A file the ledger door names by a fresh id, spelled the way a recorded path spells it.
_FILE_ID: Final = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")


def tree_files() -> dict[str, bytes]:
    """Every file of the tree both implementations run over, by repository path.

    The files the old passes were recorded over, with files beside them that the committed windows and a
    scheduled wake's lookback draw lines through: a trace past the lookback, a block of a very old day,
    and strays that are no member of any tree.
    """
    files: dict[str, bytes] = {}
    for run in (*TRACE_RUNS, "2027-09-01-1", "2027-07-01-1"):
        path = telemetry.committed_trace_relpath(run_id=run, attempt=1, job=ServerJob.WORK, shard=0)
        files[path] = json.dumps({"run": run}).encode() + b"\n"
    files["state/traces/notes.txt"] = b"a stray\n"
    files["state/traces/2027/11/stray.jsonl"] = b"a stray at the wrong depth\n"
    for day in (*FRAGMENT_DAYS, "2025-03-01"):
        files[f"state/digest-fragments/{day[:4]}/{day[5:7]}/{day[8:]}/{day}-1.json"] = b"{}\n"
    for day, pictures in VISUAL_DAYS.items():
        folder = f"{DIGEST}/{day[:4]}/{day[5:7]}/{day[8:]}"
        files[f"{folder}/digest.json"] = json.dumps({"date": day}).encode() + b"\n"
        files[f"{folder}/run.json"] = b"{}\n"
        for name in pictures:
            files[f"{folder}/{name}"] = b"x" * 1000
    for relative in TRIAL_FILES:
        files[f"state/{relative}"] = b"{}\n"
    return files


def write_tree(root: Path) -> None:
    for relative, content in tree_files().items():
        path = root / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content)


@dataclass(frozen=True)
class Case:
    """One task, one way of asking it, and whether the ask is one a person may not make."""

    task: str
    wake: bool = False
    period_range: tuple[str, str] | None = None
    changes: dict[str, Any] = dataclasses.field(default_factory=dict)
    refused: bool = False


def cases() -> dict[str, Case]:
    found: dict[str, Case] = {}
    for task in ("traces", "digest-fragments", "visual-prune", "trials"):
        for dry_run in (True, False):
            for wake in (False, True):
                # Over whole folders the trials task is told the days it may take, as its oracle run was.
                named = ("2026-01-01", "2027-08-17") if task == "trials" and not wake else None
                # A wake names a path for each day of the lookback and the committed trace lookback is ninety, so
                # the wake's own lookback is shortened to keep the listing it names small: the arithmetic is the same.
                changes: dict[str, Any] = {"dry_run": dry_run, **({"lookback": 10} if task == "traces" and wake else {})}
                label = f"{task}, {'dry' if dry_run else 'live'}, {'a scheduled wake' if wake else 'whole folders'}"
                found[label] = Case(task, wake=wake, period_range=named, changes=changes)
    live = {"dry_run": False}
    found["digest-fragments, one named day"] = Case("digest-fragments", period_range=("2026-10-19", "2026-10-19"), changes=live)
    found["visual-prune, one named day"] = Case("visual-prune", period_range=("2026-10-19", "2026-10-19"), changes=live)
    found["trials, one named month"] = Case("trials", period_range=("2027-08", "2027-08"), changes=live)
    found["traces, under a ceiling"] = Case("traces", changes={**live, "max_deletes_per_run": 1})
    found["visual-prune, under a ceiling"] = Case("visual-prune", changes={**live, "max_deletes_per_run": 2})
    found["digest-fragments, a range written backwards"] = Case("digest-fragments", period_range=("2026-10-20", "2026-10-19"), refused=True)
    found["digest-fragments, a range into the kept days"] = Case("digest-fragments", period_range=("2026-10-20", "2026-10-21"), refused=True)
    found["visual-prune, a range into the kept days"] = Case("visual-prune", period_range=("2026-10-20", "2026-10-21"), refused=True)
    return found


@dataclass(frozen=True)
class Ran:
    """What one implementation did with one case: the pass it reported, or the error that stopped it."""

    pass_: dict[str, Any] | None
    error: str | None
    root: Path


def as_json(outcome: Pass) -> dict[str, Any]:
    plain: dict[str, Any] = json.loads(json.dumps(dataclasses.asdict(outcome), default=str))
    plain["appended"] = [_FILE_ID.sub("<file_id>", path) for path in plain["appended"]]
    return plain


def build_trees(base: Path, all_cases: dict[str, Case]) -> dict[str, tuple[Path, Path]]:
    """One copy of the tree for each implementation, for every case."""
    built: dict[str, tuple[Path, Path]] = {}
    for index, label in enumerate(all_cases):
        python_root, typescript_root = base / f"python-{index}", base / f"typescript-{index}"
        write_tree(python_root)
        write_tree(typescript_root)
        built[label] = (python_root, typescript_root)
    return built


def run_python(all_cases: dict[str, Case], trees: dict[str, tuple[Path, Path]]) -> dict[str, Ran]:
    runs: dict[str, Ran] = {}
    for label, case in all_cases.items():
        root = trees[label][0]
        try:
            outcome = run_task(
                case.task, root, today=TODAY, period_range=case.period_range, wake=case.wake, **case.changes
            )
        except ValueError as error:
            runs[label] = Ran(None, type(error).__name__, root)
        else:
            runs[label] = Ran(as_json(outcome), None, root)
    return runs


def run_typescript(all_cases: dict[str, Case], trees: dict[str, tuple[Path, Path]]) -> dict[str, Ran]:
    """What the TypeScript tasks say for every case, from one process."""
    bun = shutil.which("bun")
    assert bun, "Install Bun to run the retention task parity gate"
    assert (SERVICE / "node_modules").is_dir(), (
        "Install the Gardener package first: bun install --frozen-lockfile --cwd services/gardener"
    )
    request = [
        {
            "name": label,
            "task": case.task,
            "root": str(trees[label][1]),
            "today": TODAY.isoformat(),
            "wake": case.wake,
            "period_range": None if case.period_range is None else list(case.period_range),
            "changes": case.changes,
        }
        for label, case in all_cases.items()
    ]
    completed = subprocess.run(
        [bun, "--no-install", "run", str(HARNESS)], cwd=SERVICE, input=json.dumps(request),
        text=True, encoding="utf-8", capture_output=True, check=False, timeout=300,
    )
    assert completed.returncode == 0, completed.stderr
    runs: dict[str, Ran] = {}
    for row in json.loads(completed.stdout):
        label = row["name"]
        said = row.get("pass")
        if said is not None:
            said["appended"] = [_FILE_ID.sub("<file_id>", path) for path in said["appended"]]
        runs[label] = Ran(said, row.get("error"), trees[label][1])
    return runs


def survivors(root: Path) -> dict[str, bool]:
    """Which of the tree's own files are still there: the named paths, never a walk."""
    return {relative: (root / relative).is_file() for relative in tree_files()}


def filed_report(root: Path, appended: list[str]) -> dict[str, Any]:
    state = root / ledger.STATE_DIRNAME
    (held,) = ledger.list_raw_files(state, LedgerName.VISUAL_PRUNES)
    (row,) = ledger.load_visual_prunes(state)
    assert [_FILE_ID.sub("<file_id>", held.path.relative_to(root).as_posix())] == appended
    envelope = held.envelope.model_dump(mode="json")
    # The writer and the instant are the two things that differ between a Python and a TypeScript file.
    kept = ("version", "row_schema_version", "tier", "ledger", "covers", "identity", "unit_id", "compression")
    return {"row": row.model_dump(mode="json"), **{key: envelope[key] for key in kept}}


#: The cases whose report is compared as a file, read for the TypeScript copy by the Python ledger reader.
REPORTED: Final = (
    "visual-prune, dry, whole folders",
    "visual-prune, live, whole folders",
    "visual-prune, live, a scheduled wake",
    "visual-prune, one named day",
    "visual-prune, under a ceiling",
)


def disagreements(label: str, case: Case, python: Ran, typescript: Ran) -> list[str]:
    """Every way the two implementations differ on one case, each said in a line."""
    if case.refused:
        found = []
        if python.error != "ValueError":
            found.append(f"{label}: the Python task no longer refuses ({python.error})")
        if typescript.error != "TaskInputError":
            found.append(f"{label}: the TypeScript task did not refuse alike ({typescript.error})")
        if not survivors(python.root) == survivors(typescript.root) == dict.fromkeys(tree_files(), True):
            found.append(f"{label}: a refused pass changed a file")
        return found
    if python.error is not None or typescript.error is not None:
        return [f"{label}: one side stopped ({python.error}, {typescript.error})"]
    found = []
    if typescript.pass_ != python.pass_:
        found.append(f"{label}: the passes differ\n  python:     {python.pass_}\n  typescript: {typescript.pass_}")
    if survivors(typescript.root) != survivors(python.root):
        found.append(f"{label}: they leave different files")
    if label in REPORTED and python.pass_ is not None and typescript.pass_ is not None:
        if filed_report(typescript.root, typescript.pass_["appended"]) != filed_report(python.root, python.pass_["appended"]):
            found.append(f"{label}: the reports differ")
    return found


def test_the_typescript_tasks_take_what_the_python_tasks_take(tmp_path: Path) -> None:
    """One test, so the trees, the Python passes and the one TypeScript process are each built once, whichever worker runs it."""
    all_cases = cases()
    trees = build_trees(tmp_path, all_cases)
    python_runs = run_python(all_cases, trees)
    typescript_runs = run_typescript(all_cases, trees)

    problems = [
        line
        for label, case in all_cases.items()
        for line in disagreements(label, case, python_runs[label], typescript_runs[label])
    ]
    # Two tasks that both took nothing would agree and prove nothing.
    for task in ("traces", "digest-fragments", "visual-prune", "trials"):
        taken = python_runs[f"{task}, live, whole folders"].pass_
        if taken is None or not taken["taken"]:
            problems.append(f"{task} took nothing over the tree built for it")
    assert not problems, "\n".join(problems)
