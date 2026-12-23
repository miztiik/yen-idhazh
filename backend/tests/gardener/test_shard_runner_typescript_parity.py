"""Do the Python runner and the TypeScript shard library run the same tasks, hold them to what they own, and file the same record?

Temporary. The shard still runs `idhazh.gardener.runner`. `services/gardener/src/run-shard-tasks.ts` is the library that
replaces it, and nothing calls it yet, so until the shard flips this test is what says the replacement answers as the
original does. Over gardens built the way every gardener test builds one (`a_config`), each case is written twice: the
Python runner runs one copy with the clock pinned, and the TypeScript library runs the other. The real retention tasks
run in both, live and dry, over the tree their own parity test built; the plain tasks the Python runner tests use run in
both, as do a task that fails with a sibling still running, a paused Gardener family, a task that reaches outside what it
owns, the reports a task files, and a collection task, which would need the network, so both sides run a stand-in for it.

What must agree: the record both implementations filed, read for both by the Python ledger reader - every cell of every row
except `duration_ms` (Python times a task with the monotonic clock, which cannot be pinned), the file's identity and its
`unit_id`, which every later read of the record derives from; the files the shard lands and the files it deletes; the events
each task said, field for field; the level an event was logged at against the severity it carries; and, for a shard a check
refused, which check, which task and which path.

Where they differ on purpose no case stands on it: the Python runner prints a sentence for a refusal and the library names a
closed id (`path-not-owned`, `append-outside-day`, `record-not-filed`, `task-not-served`); an exception is named by its own
language's class and place. Delete this file, and the harness it runs, `services/gardener/test/print-shard-run.ts`, with the
Python runner when the shard flips.
"""

from __future__ import annotations

import importlib
import json
import logging
import re
import shutil
import subprocess
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any, Final
from uuid import uuid4

import pytest
from support.paths import CONFIG_DIR, REPO_ROOT, read_text

from idhazh import config, ledger
from idhazh.contracts.collection_prune import CollectionPruneRow
from idhazh.contracts.gardener_events import TaskFinished, TaskPlanned
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.ledgers import LedgerLifecycleStatus, LedgersConfig
from idhazh.gardener import event_log, runner
from idhazh.gardener import tasks as shipped_tasks
from idhazh.gardener.outcome import EXIT_INTEGRITY
from idhazh.ledger import paths
from idhazh.telemetry import machine_api

from ._garden import GARDENER_FIXTURES, a_config, task_package
from .tasks._oracle_tree import TODAY as REAL_TODAY
from .test_retention_tasks_typescript_parity import tree_files as real_tree_files

pytestmark = pytest.mark.contract

SERVICE: Final = REPO_ROOT / "services" / "gardener"
HARNESS: Final = SERVICE / "test" / "print-shard-run.ts"
REVISION: Final = "d" * 40
#: A file the ledger door names by a fresh id, spelt the way a recorded path spells it.
_FILE_ID: Final = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")

FIXTURE_DAY: Final = "2026-09-27"
AGED, FRESH = "2026/09/19/2026-09-19.txt", "2026/09/26/2026-09-26.txt"
#: The tree the plain tasks run over: an old day file and a fresh one for the live task, the old one again for the dry run.
RUNNER_FILES: Final = {
    f"state/old-days/{AGED}": b"aged\n",
    f"state/old-days/{FRESH}": b"fresh\n",
    f"state/rehearsal/{AGED}": b"aged\n",
    "state/compact/gardener/monthly/2025/08.parquet": b"compacted\n",
}

#: The task a collection declaration is served by when nothing may reach the network: the Python twin of the stand-in
#: the harness gives the TypeScript library. It takes the same two ids and stops at the same ceiling.
COLLECTION_MODULE: Final = '''"""A collection task that takes two ids and asks nobody."""

from idhazh.contracts.collection_prune import StopReason
from idhazh.contracts.knobs.gardener import TaskKind
from idhazh.gardener.context import TaskContext
from idhazh.prune_pass import Pass

KIND = TaskKind.COLLECTION


def run(context: TaskContext) -> Pass:
    return Pass(
        collection=context.policy.collection.value, since=None, until="2027-11-01", ceiling=2, dry_run=context.policy.dry_run,
        seen=5, selected=3, taken=("111", "112"), written=(), bytes_freed=4096, stopped_because=StopReason.CEILING,
        resume_from="113", pages_read=4,
    )
'''


@dataclass(frozen=True)
class Case:
    """One garden: the declarations it holds, the files under them, the tasks one shard runs, and which tasks serve them."""

    label: str
    #: The declaration files, by repository path of the committed or fixture file, and the keys each is told to change.
    declarations: tuple[tuple[Path, dict[str, Any]], ...]
    names: tuple[str, ...]
    files: dict[str, bytes]
    #: "retention" is the real Python tasks, "collection" is the stand-in module, any other word is a fixture task package.
    package: str
    tables: str
    day: str = FIXTURE_DAY
    period_range: tuple[str, str] | None = None
    pause_the_family: bool = False


def committed(name: str, **changes: Any) -> tuple[Path, dict[str, Any]]:
    return CONFIG_DIR / "gardener" / f"{name}.json", changes


def fixture(folder: str, name: str) -> tuple[Path, dict[str, Any]]:
    return GARDENER_FIXTURES / folder / f"{name}.json", {}


def cases() -> list[Case]:
    found: list[Case] = []
    real = tuple(real_tree_files().items())
    for dry_run in (True, False):
        changes = {"dry_run": dry_run}
        found.append(Case(
            f"the four retention tasks, {'dry' if dry_run else 'live'}",
            (
                committed("digest-fragments", **changes), committed("traces", **changes, lookback=10), committed("trials", **changes),
                committed("visual-prune", **changes),
            ),
            ("digest-fragments", "traces", "trials", "visual-prune"), dict(real), "retention", "retention", day=REAL_TODAY.isoformat(),
        ))
    # Dropping months is not ported, and the TypeScript library refuses a compaction whose window asks for it, so this
    # one keeps every month and packs each finished year, as every committed declaration does.
    packs_years = {"monthly_window": {"unit": "forever"}, "monthly_keep_days": 93}
    compaction = (fixture("runner", "compact-gardener")[0], packs_years)
    runner_garden = (compaction, fixture("runner", "old-days"), fixture("runner", "rehearsal"))
    found.append(Case(
        "a live task, a dry run and a compaction", runner_garden, ("compact-gardener", "old-days", "rehearsal"), dict(RUNNER_FILES),
        "garden_tasks_ok", "fixtures",
    ))
    found.append(Case("a dry run alone still files a record", runner_garden, ("rehearsal",), dict(RUNNER_FILES), "garden_tasks_ok", "fixtures"))
    found.append(Case("a shard of no task has no record to file", runner_garden, (), {}, "garden_tasks_ok", "fixtures"))
    found.append(Case(
        "a task that raises, with its sibling still running", (fixture("breaks", "defect"), fixture("breaks", "old-days")),
        ("defect", "old-days"), {f"state/old-days/{AGED}": b"aged\n", "state/defect/.keep": b""}, "garden_tasks_breaks", "fixtures",
    ))
    found.append(Case(
        "a task whose service is down, with its sibling still running", (fixture("breaks", "broken"), fixture("breaks", "old-days")),
        ("broken", "old-days"), {f"state/old-days/{AGED}": b"aged\n", "state/broken/.keep": b""}, "garden_tasks_breaks", "fixtures",
    ))
    found.append(Case(
        "a paused Gardener family", runner_garden, ("old-days",), dict(RUNNER_FILES), "garden_tasks_ok", "fixtures", pause_the_family=True,
    ))
    found.append(Case(
        "a task that reaches outside what it owns", (fixture("wander", "wanderer"),), ("wanderer",),
        {f"state/mine/{AGED}": b"mine\n", f"state/neighbour/{AGED}": b"theirs\n"}, "garden_tasks_wander", "fixtures",
    ))
    reports = {"state/reporter/.keep": b"", "state/astray/.keep": b"", "state/late/.keep": b""}
    for name, what in (("reporter", "a report filed on a dry run"), ("astray", "a report into a ledger it never names"), ("late", "a report under another day")):
        found.append(Case(what, (fixture("report", name),), (name,), dict(reports), "garden_tasks_report", "fixtures"))
    found.append(Case(
        "a collection task, live and dry", (committed("workflow-runs", dry_run=False), committed("workflow-artifacts", dry_run=True)),
        ("workflow-runs", "workflow-artifacts"), {}, "collection", "collection",
    ))
    return found


@dataclass
class Ran:
    """What one implementation did with one case, in the words both are compared in."""

    refused: str | None = None
    refusal: str | None = None
    record: Path | None = None
    rows: list[dict[str, Any]] = field(default_factory=list)
    identity: dict[str, Any] = field(default_factory=dict)
    written: list[str] = field(default_factory=list)
    deleted: list[str] = field(default_factory=list)
    finished: list[dict[str, Any]] = field(default_factory=list)
    planned: list[dict[str, Any]] = field(default_factory=list)
    levels: list[str] = field(default_factory=list)
    downloaded: int | None = None
    over_budget: bool = False
    survivors: dict[str, bool] = field(default_factory=dict)


def plain(path: str) -> str:
    return _FILE_ID.sub("<file_id>", path)


def plant(root: Path, case: Case, directory: Path) -> Path:
    """The garden under `root`: its config folder, built as every gardener test builds one, and the files under it."""
    declared: list[Path] = []
    for source, changes in case.declarations:
        target = directory / source.name
        target.write_text(json.dumps(json.loads(read_text(source)) | changes), encoding="ascii")
        declared.append(target)
    config_dir = a_config(root, *declared)
    for relative, content in case.files.items():
        path = root / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content)
    if case.pause_the_family:
        (config_dir / "ledgers.json").write_text(json.dumps(_paused_registry()), encoding="ascii")
    return config_dir


def _paused_registry() -> dict[str, Any]:
    raw: dict[str, Any] = json.loads(read_text(CONFIG_DIR / paths.REGISTRY_FILENAME))
    for family in raw["families"]:
        if any(held["name"] == LedgerName.GARDENER.value for held in family["ledgers"]):
            family["lifecycle_status"] = LedgerLifecycleStatus.PAUSED.value
    return raw


def a_package(case: Case, base: Path, monkeypatch: pytest.MonkeyPatch) -> Any:
    if case.package == "retention":
        return shipped_tasks
    if case.package == "collection":
        name = f"garden_tasks_{uuid4().hex}"
        (base / name).mkdir()
        (base / name / "__init__.py").write_text('"""A package holding one collection task that asks nobody."""\n', encoding="ascii")
        (base / name / "collection.py").write_text(COLLECTION_MODULE, encoding="ascii")
        monkeypatch.syspath_prepend(str(base))
        return importlib.import_module(name)
    return task_package(case.package, monkeypatch)


def read_record(record: Path) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """The rows of a record and the identity of its file, read by the Python ledger reader, whoever wrote it."""
    rows = [row.model_dump(mode="json") for row in ledger.load([record], model=CollectionPruneRow)]
    envelope = ledger.read_envelope(record)
    held = envelope.model_dump(mode="json")
    return rows, {key: held[key] for key in ("version", "row_schema_version", "tier", "ledger", "covers", "identity", "unit_id", "compression")}


def survivors(root: Path, case: Case) -> dict[str, bool]:
    return {relative: (root / relative).is_file() for relative in case.files}


def run_python(
    case: Case, root: Path, config_dir: Path, base: Path, caplog: pytest.LogCaptureFixture, monkeypatch: pytest.MonkeyPatch
) -> Ran:
    settings = config.load_gardener(config_dir)
    day = datetime.fromisoformat(f"{case.day}T00:40:00+00:00")
    said: list[str] = []
    caplog.clear()
    with monkeypatch.context() as patched:
        patched.delenv(machine_api.ORIGIN_ENV, raising=False)
        if case.pause_the_family:
            patched.setattr(paths, "_CONFIG", LedgersConfig.model_validate(_paused_registry()))
        with caplog.at_level(logging.INFO, logger=event_log.__name__):
            outcome = runner.run(
                case.names, settings=settings, repo_root=root, run_id=f"{case.day}-18012345678", attempt=1, shard=0, git_sha=REVISION,
                committed_folders=None, cone_bytes=None, listing=None, period_range=case.period_range,
                package=a_package(case, base, patched), clock=lambda: day, say=said.append,
            )
    ran = Ran(
        refused=None if outcome.exit_code != EXIT_INTEGRITY else " ".join(said),
        finished=[held.model_dump(mode="json") for held in outcome.finished_tasks],
        planned=[held.model_dump(mode="json") for record in caplog.records if isinstance(held := event_log.payload(record), TaskPlanned)],
        levels=[
            logging.getLevelName(record.levelno).lower()
            for record in caplog.records if isinstance(event_log.payload(record), TaskFinished)
        ],
        downloaded=outcome.downloaded_bytes, over_budget=outcome.over_budget, survivors=survivors(root, case),
    )
    if outcome.landing is not None and outcome.record is not None:
        ran.record = outcome.record
        ran.rows, ran.identity = read_record(outcome.record)
        ran.written = sorted(plain(path) for path in outcome.landing.written_paths)
        ran.deleted = sorted(plain(path) for path in outcome.landing.deleted_paths)
    return ran


def run_typescript(requests: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    bun = shutil.which("bun")
    assert bun, "Install Bun to run the shard runner parity gate"
    assert (SERVICE / "node_modules").is_dir(), "Install the Gardener package first: bun install --frozen-lockfile --cwd services/gardener"
    completed = subprocess.run(
        [bun, "--no-install", "run", str(HARNESS)], cwd=SERVICE, input=json.dumps(requests), text=True, encoding="utf-8",
        capture_output=True, check=False, timeout=900,
    )
    assert completed.returncode == 0, completed.stderr
    return {row["name"]: row for row in json.loads(completed.stdout)}


def typescript_ran(case: Case, root: Path, answer: dict[str, Any]) -> Ran:
    assert answer["error"] is None, f"{case.label}: the TypeScript library stopped on {answer['error']}"
    run = answer["run"]
    planned = [{**held["data"]} for held in answer["events"] if held["type"] == "gardener_task_planned"]
    ran = Ran(
        refused=run["check"]["id"] if run["check"] is not None else None,
        refusal=None if run["check"] is None else json.dumps(run["check"], sort_keys=True),
        finished=run["finished"], planned=planned,
        levels=[held["severity"] for held in answer["events"] if held["type"] == "gardener_task_finished"],
        downloaded=run["downloaded_bytes"], over_budget=run["over_budget"], survivors=survivors(root, case),
    )
    for item in ran.finished:
        item.pop("severity", None)
    if run["check"] is None:
        ran.record = root / run["record"]
        ran.rows, ran.identity = read_record(ran.record)
        ran.written = sorted(plain(path) for path in [run["record"], *run["written"], *run["appended"]])
        ran.deleted = sorted(plain(path) for path in run["deleted"])
    return ran


#: What the Python runner prints for a refusal, as the closed id the library names for it, and the pattern that takes the task and path out.
REFUSALS: Final = (
    ("path-not-owned", re.compile(r"shard 0: (?P<task>\S+) touched (?P<path>\S+), which it does not own")),
    ("append-outside-day", re.compile(r"shard 0: (?P<task>\S+) filed (?P<path>\S+), which is not a report")),
    ("record-not-filed", re.compile(r"paused or retired")),
    ("task-not-served", re.compile(r"served by no module|history rewrites history")),
)


#: What the Python runner refuses each case as, by the id the library names for it. A case not named here is not refused.
REFUSED_AS: Final = {
    "a shard of no task has no record to file": "record-not-filed",
    "a paused Gardener family": "record-not-filed",
    "a task that reaches outside what it owns": "path-not-owned",
    "a report into a ledger it never names": "append-outside-day",
    "a report under another day": "append-outside-day",
}


def refusal_of(said: str) -> tuple[str, str | None, str | None]:
    for word, pattern in REFUSALS:
        found = pattern.search(said)
        if found is not None:
            named = found.groupdict()
            return word, named.get("task"), plain(named["path"]) if "path" in named else None
    return "unrecognised", None, None


# The exception a task raised is named by its own language's class and by a place in its own code, so only whether it was
# named at all is held equal. Only the library names a failed ledger write, so its empty field is not compared.
def comparable(event: dict[str, Any]) -> dict[str, Any]:
    return {
        key: ("<named>" if value is not None else None) if key in ("error", "where") else value
        for key, value in event.items() if key != "duration_ms" and (key, value) != ("writer_failure", None)
    }


def disagreements(case: Case, python: Ran, typescript: Ran) -> list[str]:
    found: list[str] = []
    label = case.label

    def differ(what: str, left: Any, right: Any) -> None:
        if left != right:
            found.append(f"{label}: {what} differ\n  python:     {left}\n  typescript: {right}")

    if (python.refused is None) != (typescript.refused is None):
        return [f"{label}: one refused and the other did not (python {python.refused!r}, typescript {typescript.refused!r})"]
    differ("the tasks that ran and how each ended", [comparable(held) for held in python.finished], [comparable(held) for held in typescript.finished])
    differ("the planned events", python.planned, typescript.planned)
    differ("the level each ending was said at", python.levels, typescript.levels)
    differ("the files left on disk", python.survivors, typescript.survivors)
    differ("what was downloaded", (python.downloaded, python.over_budget), (typescript.downloaded, typescript.over_budget))
    if python.refused is not None:
        word, task, path = refusal_of(python.refused)
        check = json.loads(typescript.refusal or "{}")
        named = check.get("path")
        differ("the check that refused the shard", (word, task, path), (check.get("id"), check.get("task"), None if named is None else plain(named)))
        return found
    differ("the rows of the record", [{**row, "duration_ms": 0} for row in python.rows], [{**row, "duration_ms": 0} for row in typescript.rows])
    differ("the identity of the record's file", python.identity, typescript.identity)
    differ("the files the shard lands", python.written, typescript.written)
    differ("the files the shard deletes", python.deleted, typescript.deleted)
    return found


def test_the_typescript_library_runs_a_shard_as_the_python_runner_does(
    tmp_path: Path, caplog: pytest.LogCaptureFixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    """One test, so every garden, every Python run and the one TypeScript process are each built once, whichever worker runs it."""
    all_cases = cases()
    python_runs: dict[str, Ran] = {}
    gardens: dict[str, Path] = {}
    requests: list[dict[str, Any]] = []
    for index, case in enumerate(all_cases):
        base = tmp_path / f"case-{index}"
        python_root, typescript_root = base / "python", base / "typescript"
        for root in (python_root, typescript_root):
            root.mkdir(parents=True)
        (base / "declared").mkdir()
        python_config = plant(python_root, case, base / "declared")
        plant(typescript_root, case, base / "declared")
        gardens[case.label] = typescript_root
        python_runs[case.label] = run_python(case, python_root, python_config, base, caplog, monkeypatch)
        requests.append({
            "name": case.label, "root": str(typescript_root), "names": list(case.names), "tables": case.tables,
            "period_range": None if case.period_range is None else list(case.period_range), "today": case.day,
            "run_id": f"{case.day}-18012345678", "revision": REVISION,
            "ended_at_ms": int(datetime.fromisoformat(f"{case.day}T00:40:00+00:00").timestamp() * 1000),
        })
    answers = run_typescript(requests)

    problems = [
        line for case in all_cases
        for line in disagreements(case, python_runs[case.label], typescript_ran(case, gardens[case.label], answers[case.label]))
    ]
    # Two shards that both refused, or both took nothing, would agree and prove nothing: so which cases the Python runner
    # refuses, and that every shard it did not refuse filed a record, are held here.
    for case in all_cases:
        python = python_runs[case.label]
        word = None if python.refused is None else refusal_of(python.refused)[0]
        if word != REFUSED_AS.get(case.label):
            problems.append(f"{case.label}: the Python runner refused as {word!r}, and this case was written for {REFUSED_AS.get(case.label)!r}")
        if python.refused is None and (not python.rows or python.record is None):
            problems.append(f"{case.label}: no record was filed")
    live = python_runs["the four retention tasks, live"]
    if not live.deleted or any(held["outcome"] == "failed" for held in live.finished):
        problems.append("the live retention shard deleted nothing, or a task failed, over the tree built for it")
    assert not problems, "\n".join(problems)
