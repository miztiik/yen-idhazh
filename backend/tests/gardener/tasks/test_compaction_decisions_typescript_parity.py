"""Do the TypeScript compaction decisions answer as the Python ones do, over a grid of cases generated here?

Temporary. `services/gardener/src` holds, in TypeScript, the decisions a compaction pass makes before it touches a file:
how far each period is packed, which periods each step may take on a wake, what a first day run looks back over, which
years expire, where an absent index is looked for, which raw days re-open a month, what fits the download budget, the
index an entry list makes and what a pass took. Nothing calls them yet, so until a task does this test is what says they
decide as the Python pass does. One grid of cases (`_compaction_grid`, generated here as literals, from the Python tests'
own cases and a seeded draw over the calendar's edges) is answered twice: by the Python functions themselves
(`_answer_compaction_decisions`), and by the TypeScript ones in one `bun` process
(`services/gardener/test/print-compaction-decisions.ts`). The two answers are compared as JSON, one test for each family.

Where they differ on purpose no case stands on it: a monthly window that drops months is a declaration the TypeScript
decisions are not made for (so the grid holds none), a month or year shifted off the calendar is refused where Python
printed text no stamp could hold, and the time and size budgets of a step have no Python twin. Delete this file, the
two helpers beside it and the harness it runs with the Python compaction.
"""

from __future__ import annotations

import json
import shutil
import subprocess
from typing import Any, Final

import pytest
from support.paths import REPO_ROOT

from ._answer_compaction_decisions import answer
from ._compaction_grid import grid

pytestmark = pytest.mark.contract

SERVICE: Final = REPO_ROOT / "services" / "gardener"
HARNESS: Final = SERVICE / "test" / "print-compaction-decisions.ts"

Answers = dict[str, list[Any]]


@pytest.fixture(scope="module")
def cases() -> dict[str, list[dict[str, Any]]]:
    return grid()


@pytest.fixture(scope="module")
def python(cases: dict[str, list[dict[str, Any]]], tmp_path_factory: pytest.TempPathFactory) -> Answers:
    """What the Python functions answer, normalised the way JSON carries it."""
    held: Answers = json.loads(json.dumps(answer(cases, tmp_path_factory.mktemp("decisions"))))
    return held


@pytest.fixture(scope="module")
def typescript(cases: dict[str, list[dict[str, Any]]]) -> Answers:
    """What the TypeScript functions answer, from one process over every case."""
    bun = shutil.which("bun")
    assert bun, "Install Bun to run the compaction decisions parity gate"
    assert (SERVICE / "node_modules").is_dir(), (
        "Install the Gardener package first: bun install --frozen-lockfile --cwd services/gardener"
    )
    completed = subprocess.run(
        [bun, "--no-install", "run", str(HARNESS)], cwd=SERVICE, input=json.dumps(cases), text=True, encoding="utf-8",
        capture_output=True, check=False, timeout=600,
    )
    assert completed.returncode == 0, completed.stderr
    held: Answers = json.loads(completed.stdout)
    return held


@pytest.mark.parametrize(
    "family",
    ["marks", "choose", "first_run_months", "idle", "expiry", "rebuild", "classify", "fit", "index", "taken"],
)
def test_the_typescript_decisions_answer_every_case_as_the_python_ones_do(
    family: str, cases: dict[str, list[dict[str, Any]]], python: Answers, typescript: Answers
) -> None:
    asked, said, found = cases[family], python[family], typescript[family]
    assert len(asked) == len(said) == len(found), f"{family}: a side answered a different number of cases"
    differing = [
        f"{case['id']}\n    python:     {theirs}\n    typescript: {ours}"
        for case, theirs, ours in zip(asked, said, found, strict=True)
        if theirs != ours
    ]
    assert not differing, f"{len(differing)} of {len(asked)} {family} cases differ; the first:\n" + "\n".join(differing[:4])


def reached(answers: list[Any], pick: Any) -> set[Any]:
    """What `pick` finds in the answers that were not refused."""
    return {pick(each) for each in answers if each != {"refused": True}}


def test_the_grid_reaches_every_way_each_step_can_start_and_stop(python: Answers) -> None:
    """A grid every case of which ended the same way would hold the two sides to nothing."""
    chosen = [each["chosen"] for each in python["choose"] if each != {"refused": True}]
    for step, starts in (
        ("years", {"mark", "oldest-indexed", "operator-range", "none"}),
        ("months", {"mark", "oldest-indexed", "operator-range", "none"}),
        ("days", {"mark", "oldest-raw-day", "operator-range", "none"}),
    ):
        steps = [each[step] for each in chosen if each[step] is not None]
        assert starts <= {each["start"] for each in steps}, step
        assert {"ceiling", "deferred", None} <= {each["stopped_because"] for each in steps}, step
        assert any(each["first"] is not None for each in steps), step
    assert {"outside-range", "empty", "not-due"} == {each["idle"] for each in python["choose"] if each != {"refused": True}}
    assert any(each["rerun_span"] is not None for each in chosen) and any(each["rerun_span"] is None for each in chosen)
    assert any(each["years"] is None for each in chosen) and any(each["years"] is not None for each in chosen)
    assert any(each == {"refused": True} for each in python["choose"]), "no range that runs backward was refused"
    assert {"outside-range", "empty", "not-due"} == set(python["idle"])


def test_the_grid_reaches_every_way_a_year_can_expire_and_an_index_can_be_looked_for(python: Answers) -> None:
    expiry = python["expiry"]
    assert any(each["event_years"] is None and not each["stops"] for each in expiry), "no declaration kept every year"
    assert any(each["event_years"] == [] for each in expiry), "no wake found no year due"
    assert any(each["event_years"] for each in expiry), "no wake expired a year"
    assert {"ceiling", "deferred"} <= {stop["because"] for each in expiry for stop in each["stops"]}
    assert any(each["years"] and each["months"] and each["days"] for each in python["rebuild"])
    assert any(each["years"] == [] for each in python["rebuild"]) and any(each["days"] == [] for each in python["rebuild"])


def test_the_grid_reaches_every_way_a_raw_day_is_sorted_and_a_budget_is_spent(python: Answers) -> None:
    for kind in ("reopen", "refused", "again"):
        assert any(each[kind] for each in python["classify"]), kind
    fitted = python["fit"]
    assert any(each["over"] is None for each in fitted)
    assert {"ceiling", "failed"} == {each["over"]["because"] for each in fitted if each["over"] is not None}
    assert {"error", "info"} == {each["over"]["severity"] for each in fitted if each["over"] is not None}
    assert any(each["fits"] and each["over"] is not None for each in fitted), "no step took some periods and stopped"


def test_the_grid_reaches_every_way_an_index_is_built_and_a_pass_took_a_period(python: Answers) -> None:
    built = [each for each in python["index"] if each != {"refused": True}]
    assert built and len(built) < len(python["index"]), "no index was refused, or none was built"
    for kind in (
        "days_packed", "days_retaken", "months_closed", "years_packed", "years_expired", "empty_periods", "lost_days",
        "set_aside_paths",
    ):
        assert any(each[kind] for each in python["taken"]), kind
    assert reached(python["marks"], lambda each: each["yearly"] is None) == {True, False}
