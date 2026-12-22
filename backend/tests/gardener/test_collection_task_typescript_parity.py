"""Do the Python and the TypeScript collection tasks take, stop, record and call alike over the same GitHub answers and the same record?

Temporary. The run-tasks job still runs `idhazh.gardener.tasks.collection`. `services/gardener` holds the TypeScript
task that replaces it, and nothing calls that yet, so until the job flips this file is what says the replacement
answers as the original does. Both tasks are handed the same recorded replies, built once here as JSON: the Python
one through its `Api` seam, the TypeScript one as `gh api --include` replies. Both read the mark from one tree under
`tmp_path`, whose record the Python ledger door wrote, so the TypeScript reader reads Python-written files too. For
every case the two sides must agree on the pass (what it took and in which order, why it stopped, where it resumes
and the day it handled through), on the events each said, on the addresses each read and on the ids each deleted, in
order. Two tasks that took nothing would agree and prove nothing, so every case also says what the agreed pass holds.
Delete this file, and the harness it runs, `services/gardener/test/print-collection-task-run.ts`, with the Python
task when the job flips.
"""

from __future__ import annotations

import json
import logging
import shutil
import subprocess
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from datetime import date, timedelta
from functools import cache
from pathlib import Path
from typing import Any, Final

import pytest
from support.paths import REPO_ROOT

from idhazh.gardener import event_log
from idhazh.gardener.tasks import collection
from idhazh.prune_pass import Pass, PruneInterruptedError

from ._records import file_a_record
from .tasks._task import context_for
from .test_github_collections import (
    ARTIFACT_PAGES,
    OVER_A_THOUSAND,
    REPOSITORY,
    RUNS_BY_DAY,
    RecordedAnswers,
    artifact_page,
    day_search,
    fixture,
    oldest_first,
    recorded,
)

pytestmark = pytest.mark.contract

SERVICE: Final = REPO_ROOT / "services" / "gardener"
HARNESS: Final = SERVICE / "test" / "print-collection-task-run.ts"

ARTIFACTS: Final = "workflow-artifacts"
RUNS: Final = "workflow-runs"
#: The day the artifacts were recorded: its thirty-day line, 2026-09-05, falls inside the last page.
ARTIFACT_WAKE: Final = "2026-10-05"
#: Ninety days back is 2026-07-06, before the repository was created on 2026-08-20.
ORACLE_WAKE: Final = "2026-10-04"
#: Its ninety-day line, 2026-08-22, is the oldest day with a run.
OLDEST_RUN_WAKE: Final = "2026-11-20"

LEVELS: Final = {logging.INFO: "info", logging.WARNING: "warning", logging.ERROR: "error"}


@dataclass(frozen=True)
class Case:
    """One wake of one collection task: what GitHub answers, what the record holds, and which knobs changed."""

    collection: str
    today: str
    answers: dict[str, Any]
    changes: dict[str, Any] = field(default_factory=dict)
    refusing: dict[str, int] = field(default_factory=dict)
    #: Rows filed through the Python ledger door before the wake: the day filed, and the cells that differ.
    records: tuple[tuple[str, dict[str, Any]], ...] = ()
    #: What the agreed pass must hold, so two tasks that took nothing cannot pass.
    taken: int = 0
    events: tuple[str, ...] = ()


def answers_of(*recordings: str, **replaced: Any) -> dict[str, Any]:
    """The recorded answers of these fixtures, with the repository's own beside them, and `replaced` ones changed."""
    merged: dict[str, Any] = {}
    for name in (*recordings, REPOSITORY):
        recording = json.loads(fixture(name).read_bytes().decode("utf-8"))
        merged.update({"": recording} if name == REPOSITORY else recording)
    return merged | replaced


def artifact_ids() -> list[str]:
    return [str(raw["id"]) for raw in oldest_first(4)]


def artifacts_record(on: str, **cells: Any) -> tuple[str, dict[str, Any]]:
    line = (date.fromisoformat(on) - timedelta(days=30)).isoformat()
    return on, {"task": ARTIFACTS, "until": line, **cells}


def with_total(pages: dict[str, Any], total: int) -> dict[str, Any]:
    return {
        path: {**answer, "total_count": total}
        for path, answer in pages.items()
        if "artifacts?" in path
    }


@cache
def cases() -> dict[str, Case]:
    oldest = artifact_ids()
    artifacts = answers_of(ARTIFACT_PAGES)
    pages = {artifact_page(page): artifacts[artifact_page(page)] for page in range(1, 5)}
    last = recorded(ARTIFACT_PAGES, artifact_page(4))
    next(raw for raw in last["artifacts"] if raw["id"] == 10336260332)["created_at"] = (
        "2026-09-15T00:05:00Z"
    )
    second = recorded(ARTIFACT_PAGES, artifact_page(2))["artifacts"]
    third = recorded(ARTIFACT_PAGES, artifact_page(3))["artifacts"]
    pushed = {"total_count": 314, "artifacts": [second[-1], *third[:-1]]}
    live: dict[str, Any] = {"dry_run": False}
    runs = answers_of(RUNS_BY_DAY)
    crowded = answers_of(OVER_A_THOUSAND)
    first_two = [
        run["id"] for run in recorded(RUNS_BY_DAY, day_search("2026-08-22"))["workflow_runs"][:2]
    ]
    newer = recorded(RUNS_BY_DAY, day_search("2026-08-22"))
    later = recorded(RUNS_BY_DAY, day_search("2026-08-25"))
    hour_runs = [
        run["id"]
        for hour in range(24)
        for run in recorded(OVER_A_THOUSAND, day_search("2026-08-22", hour=hour))["workflow_runs"]
    ]
    return {
        "a dry first walk of the artifacts": Case(ARTIFACTS, ARTIFACT_WAKE, artifacts, taken=10),
        "a dry walk of the artifacts from a mark": Case(
            ARTIFACTS,
            ARTIFACT_WAKE,
            artifacts,
            taken=4,
            records=(artifacts_record("2026-10-04", handled_through="2026-08-22"),),
        ),
        "a live pass of the artifacts whose ceiling stops it inside a day": Case(
            ARTIFACTS,
            ARTIFACT_WAKE,
            artifacts,
            live | {"max_deletes_per_run": 7},
            taken=7,
        ),
        "a member GitHub will not delete": Case(
            ARTIFACTS,
            ARTIFACT_WAKE,
            artifacts,
            live | {"max_deletes_per_run": 3},
            refusing={f"actions/artifacts/{oldest[1]}": 422},
            taken=2,
        ),
        "members already gone": Case(
            ARTIFACTS,
            ARTIFACT_WAKE,
            artifacts,
            live | {"max_deletes_per_run": 6},
            refusing={f"actions/artifacts/{oldest[1]}": 404, f"actions/artifacts/{oldest[3]}": 410},
            taken=6,
        ),
        "an answer that says the request was wrong": Case(
            ARTIFACTS,
            ARTIFACT_WAKE,
            artifacts,
            live | {"max_deletes_per_run": 5},
            refusing={f"actions/artifacts/{oldest[1]}": 403},
            taken=1,
        ),
        "the first page answered 503": Case(
            ARTIFACTS,
            ARTIFACT_WAKE,
            artifacts,
            live,
            refusing={artifact_page(1): 503},
            records=(artifacts_record("2026-10-04", handled_through="2026-08-19", dry_run=False),),
        ),
        "the first page answered 429": Case(
            ARTIFACTS,
            ARTIFACT_WAKE,
            artifacts,
            live,
            refusing={artifact_page(1): 429},
        ),
        "a page out of order": Case(
            ARTIFACTS,
            ARTIFACT_WAKE,
            artifacts | {artifact_page(4): last},
            taken=10,
            records=(artifacts_record("2026-10-04", handled_through="2026-08-21"),),
            events=("gardener_window_chosen", "gardener_page_out_of_order"),
        ),
        "a count that grows between two reads": Case(
            ARTIFACTS,
            ARTIFACT_WAKE,
            artifacts | {artifact_page(3): pushed},
            taken=10,
            records=(artifacts_record("2026-10-04", handled_through="2026-08-21"),),
            events=("gardener_window_chosen", "gardener_page_count_changed"),
        ),
        "a full last page with artifacts after it": Case(
            ARTIFACTS,
            ARTIFACT_WAKE,
            artifacts | with_total(pages, 300),
            events=("gardener_window_chosen", "gardener_list_end_missing"),
        ),
        "a last page holding more than is left": Case(
            ARTIFACTS,
            ARTIFACT_WAKE,
            artifacts | with_total(pages, 250),
            events=("gardener_window_chosen", "gardener_list_end_missing"),
        ),
        "a full last page with nothing after it": Case(
            ARTIFACTS,
            ARTIFACT_WAKE,
            artifacts
            | with_total(pages, 300)
            | {artifact_page(4): {"total_count": 300, "artifacts": []}},
        ),
        "a page read after deletes is held to the count they left": Case(
            ARTIFACTS,
            "2026-10-15",
            artifacts
            | {artifact_page(2): recorded(ARTIFACT_PAGES, artifact_page(2)) | {"total_count": 300}},
            live | {"max_deletes_per_run": None},
            taken=57,
            records=(artifacts_record("2026-10-14", handled_through="2026-08-19", dry_run=False),),
        ),
        "a dry pass of the runs from a mark": Case(
            RUNS,
            ORACLE_WAKE,
            runs,
            records=(("2026-10-03", {"handled_through": "2026-06-30"}),),
        ),
        "the first search of the runs answered 503": Case(
            RUNS,
            ORACLE_WAKE,
            runs,
            refusing={day_search("2026-07-01"): 503},
            records=(("2026-10-03", {"handled_through": "2026-06-30"}),),
        ),
        "a day counted over a thousand": Case(
            RUNS,
            OLDEST_RUN_WAKE,
            crowded,
            taken=len(hour_runs),
            records=(("2026-11-19", {"handled_through": "2026-08-21"}),),
        ),
        "a live pass stopped inside a day searched by the hour": Case(
            RUNS,
            OLDEST_RUN_WAKE,
            crowded,
            live | {"max_deletes_per_run": 5},
            taken=5,
            records=(("2026-11-19", {"handled_through": "2026-08-21", "dry_run": False}),),
        ),
        "a live pass whose ceiling stops it inside a day": Case(
            RUNS,
            OLDEST_RUN_WAKE,
            runs,
            live | {"max_deletes_per_run": 2},
            taken=2,
            records=(("2026-11-19", {"handled_through": "2026-08-21", "dry_run": False}),),
        ),
        "a dry pass that counts the rest of its day": Case(
            RUNS,
            OLDEST_RUN_WAKE,
            runs,
            {"max_deletes_per_run": 2},
            taken=2,
            records=(("2026-11-19", {"handled_through": "2026-08-21"}),),
        ),
        "a live pass beside a mark only a dry run wrote": Case(
            RUNS,
            ORACLE_WAKE,
            runs,
            live,
            records=(("2026-10-03", {"handled_through": "2026-06-30"}),),
        ),
        "no mark and a repository newer than the line": Case(RUNS, ORACLE_WAKE, runs),
        "no mark and a first walk found by halving": Case(
            RUNS,
            OLDEST_RUN_WAKE,
            runs,
            taken=43,
        ),
        "a run newer than the line in the page for the line": Case(
            RUNS,
            "2026-11-19",
            {day_search("2026-08-21"): newer},
            records=(("2026-11-18", {"handled_through": "2026-08-20"}),),
        ),
        "a live pass over a day of two pages": Case(
            RUNS,
            "2026-11-23",
            runs,
            live | {"max_deletes_per_run": None},
            taken=121,
            records=(("2026-11-22", {"handled_through": "2026-08-24", "dry_run": False}),),
        ),
        "a run GitHub will not delete and one already gone": Case(
            RUNS,
            OLDEST_RUN_WAKE,
            runs,
            live | {"max_deletes_per_run": 5},
            refusing={f"actions/runs/{first_two[0]}": 422, f"actions/runs/{first_two[1]}": 410},
            taken=4,
            records=(("2026-11-19", {"handled_through": "2026-08-21", "dry_run": False}),),
        ),
        "a search that answers with the runs of a later day": Case(
            RUNS,
            "2026-11-23",
            runs
            | {
                day_search("2026-08-21"): {
                    "total_count": 100,
                    "workflow_runs": later["workflow_runs"],
                },
                day_search("2026-08-23"): {"total_count": 0, "workflow_runs": []},
                day_search("2026-08-24"): {"total_count": 0, "workflow_runs": []},
            },
            records=(("2026-11-22", {"handled_through": "2026-08-20"}),),
            taken=50,
            events=("gardener_window_chosen", "gardener_member_out_of_order"),
        ),
    }


@contextmanager
def said() -> Iterator[list[dict[str, Any]]]:
    """Every gardener event logged inside, as the type, severity and data the TypeScript side prints for it."""
    heard: list[dict[str, Any]] = []

    class Collector(logging.Handler):
        def emit(self, record: logging.LogRecord) -> None:
            event = event_log.payload(record)
            if event is None:
                return
            name = event_log.name_of(type(event)).replace("-", "_")
            heard.append(
                {
                    "type": f"gardener_{name}",
                    "severity": LEVELS[record.levelno],
                    "data": event.model_dump(mode="json"),
                }
            )

    logger = logging.getLogger(event_log.__name__)
    before = logger.level
    handler = Collector()
    logger.addHandler(handler)
    logger.setLevel(logging.INFO)
    try:
        yield heard
    finally:
        logger.removeHandler(handler)
        logger.setLevel(before)


def pass_of(outcome: Pass) -> dict[str, Any]:
    return {
        "collection": outcome.collection,
        "since": outcome.since,
        "until": outcome.until,
        "ceiling": outcome.ceiling,
        "dry_run": outcome.dry_run,
        "seen": outcome.seen,
        "selected": outcome.selected,
        "taken": list(outcome.taken),
        "written": list(outcome.written),
        "bytes_freed": outcome.bytes_freed,
        "stopped_because": outcome.stopped_because.value,
        "resume_from": outcome.resume_from,
        "appended": list(outcome.appended),
        "handled_through": outcome.handled_through,
        "fault": None if outcome.fault is None else outcome.fault.value,
        "recovered": [
            {"note": held.note.value, "subject": held.subject} for held in outcome.recovered
        ],
        "pages_read": outcome.pages_read,
    }


def file_records(case: Case, root: Path) -> None:
    for run, (on, cells) in enumerate(case.records, start=1):
        file_a_record(root / "state", on=on, run=run, **{"task": case.collection} | cells)


def run_with_python(case: Case, root: Path) -> dict[str, Any]:
    file_records(case, root)
    api = RecordedAnswers(answering=case.answers, refusing=case.refusing)
    context = context_for(
        case.collection, root, today=date.fromisoformat(case.today), **case.changes
    )
    error: str | None = None
    with said() as events:
        try:
            outcome: Pass = collection.run(context, api=api)
        except PruneInterruptedError as stopped:
            outcome, error = stopped.so_far, "interrupted"
    return {
        "name": None,
        "error": error,
        "pass": pass_of(outcome),
        "read": api.read_paths,
        "removed": api.removed,
        "events": events,
    }


@pytest.fixture(scope="module")
def planted(tmp_path_factory: pytest.TempPathFactory) -> dict[str, Path]:
    """One tree for each case, holding the record the Python door filed for it."""
    root = tmp_path_factory.mktemp("collection-parity")
    return {name: root / f"case-{index}" for index, name in enumerate(cases())}


@pytest.fixture(scope="module")
def python_side(planted: dict[str, Path]) -> dict[str, dict[str, Any]]:
    said_by_python = {}
    for name, case in cases().items():
        planted[name].mkdir()
        said_by_python[name] = run_with_python(case, planted[name]) | {"name": name}
    return said_by_python


@pytest.fixture(scope="module")
def typescript_side(
    planted: dict[str, Path], python_side: dict[str, dict[str, Any]]
) -> dict[str, dict[str, Any]]:
    """What the TypeScript task says for every case, from one process, over the trees Python wrote."""
    bun = shutil.which("bun")
    assert bun, "Install Bun to run the collection task parity gate"
    assert (SERVICE / "node_modules").is_dir(), (
        "Install the Gardener package first: bun install --frozen-lockfile --cwd services/gardener"
    )
    request = [
        {
            "name": name,
            "root": str(planted[name]),
            "collection": case.collection,
            "changes": case.changes,
            "today": case.today,
            "answers": case.answers,
            "refusing": case.refusing,
        }
        for name, case in cases().items()
    ]
    completed = subprocess.run(
        [bun, "--no-install", "run", str(HARNESS)],
        cwd=SERVICE,
        input=json.dumps(request),
        text=True,
        encoding="utf-8",
        capture_output=True,
        check=False,
        timeout=900,
    )
    assert completed.returncode == 0, completed.stderr
    return {row["name"]: row for row in json.loads(completed.stdout)}


@pytest.mark.parametrize("name", list(cases()))
def test_both_tasks_answer_alike_over_the_same_answers_and_record(
    name: str, python_side: dict[str, dict[str, Any]], typescript_side: dict[str, dict[str, Any]]
) -> None:
    python, typescript = python_side[name], typescript_side[name]
    for part in ("error", "pass", "read", "removed", "events"):
        assert typescript[part] == python[part], f"{name}: the two tasks disagree about {part}"


@pytest.mark.parametrize("name", list(cases()))
def test_the_agreed_pass_holds_what_the_case_says_it_must(
    name: str, python_side: dict[str, dict[str, Any]]
) -> None:
    """Two tasks that both took nothing would agree and prove nothing."""
    case, agreed = cases()[name], python_side[name]
    assert len(agreed["pass"]["taken"]) == case.taken, name
    assert [event["type"] for event in agreed["events"]][: len(case.events)] == list(case.events), (
        name
    )
    if agreed["pass"]["dry_run"]:
        assert agreed["removed"] == [], f"{name}: a dry run called a delete"


def test_the_cases_cover_both_collections_both_ways_and_every_way_a_pass_can_end(
    python_side: dict[str, dict[str, Any]],
) -> None:
    """The cases are the reason the agreement means something."""
    passes = [agreed["pass"] for agreed in python_side.values()]
    assert {(held["collection"], held["dry_run"]) for held in passes} == {
        (ARTIFACTS, True),
        (ARTIFACTS, False),
        (RUNS, True),
        (RUNS, False),
    }
    assert {held["stopped_because"] for held in passes} == {
        "exhausted",
        "ceiling",
        "failed",
        "deferred",
    }
    assert {held["fault"] for held in passes} == {None, "raised", "api-unavailable"}
    assert {note["note"] for held in passes for note in held["recovered"]} == {"not-deletable"}
    heard = {event["type"] for agreed in python_side.values() for event in agreed["events"]}
    assert heard == {
        "gardener_window_chosen",
        "gardener_member_out_of_order",
        "gardener_page_out_of_order",
        "gardener_page_count_changed",
        "gardener_list_end_missing",
    }
