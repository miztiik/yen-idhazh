"""Does the TypeScript compaction of trial roots come to what Python's pass for each root comes to?

Temporary: it runs both implementations of the compaction, so it is deleted with the
Python task when the TypeScript one takes it over.

The Python ledger writer files item-health rows under the committed trial roots, raw
files only. The tree is copied twice: Python's runner wakes one copy and the TypeScript
task, through the shard runner, wakes the other. The cap is two days, so the second
root needs another wake and neither side reaches the third. Every read is of a file
the test or a pass names (CLAUDE.md Guardrail 12).
"""

from __future__ import annotations

import json
import logging
import shutil
import subprocess
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any, Final

import pytest
from pydantic import TypeAdapter
from support.ledger import writer_identity
from support.paths import CONFIG_DIR, CONTRACT_FIXTURES_DIR, read_text

from idhazh import ledger
from idhazh.contracts.collection_prune import StopReason
from idhazh.contracts.gardener_events import PeriodsChosen
from idhazh.contracts.item_health import ItemHealthRow
from idhazh.contracts.knobs.gardener import TaskPolicy
from idhazh.contracts.ledger_name import LedgerName
from idhazh.gardener import event_log, registry, runner
from idhazh.prune_pass import Pass

from .._events import events
from .._garden import a_config, named_task_modules
from . import _task
from ._compare_compaction_outputs import compare_written, sort_pass_paths
from ._oracle_tree import RUN_ID
from .test_compaction_day_typescript_parity import HARNESS, SERVICE

pytestmark = pytest.mark.contract

TASK: Final = "compact-trial-item-health"
TODAY: Final = date(2026, 10, 5)
#: The trial case of each raw file and the UTC day its one row covers, in the order the roots run.
RAW_DAYS: Final = (
    ("production-settings", "2026-10-02"),
    ("no-visual-plan", "2026-10-01"),
    ("no-visual-plan", "2026-10-03"),
    ("parallel-summarization", "2026-10-02"),
)


def _declared() -> TaskPolicy:
    held = json.loads(read_text(CONFIG_DIR / "gardener" / f"{TASK}.json"))
    held.update(
        dry_run=False, yearly_keep_months=None, yearly_prune_enable=False, max_periods_per_run=2
    )
    policy: TaskPolicy = TypeAdapter(TaskPolicy).validate_python(held)
    return policy


def _plant(tree: Path) -> list[str]:
    """One raw file of one row for each pair, under its trial root, by repository path."""
    row = ItemHealthRow.model_validate_json(
        read_text(CONTRACT_FIXTURES_DIR / "item-health-row" / "published.json")
    )
    planted = []
    for number, (case, day) in enumerate(RAW_DAYS, start=1):
        with ledger.use_registry(ledger.overlay_registry(("pipeline-tests", case))):
            (written,) = ledger.persist(
                tree / ledger.STATE_DIRNAME,
                [row.model_copy(update={"date": day, "run_id": f"{day}-{number}"})],
                ledger=LedgerName.ITEM_HEALTH,
                covers=day,
                identity=writer_identity(f"{day}-{number}", producer="tests.parity"),
            )
        planted.append(written.relative_to(tree).as_posix())
    return planted


def test_the_typescript_trial_compaction_comes_to_what_the_python_one_comes_to(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    bun = shutil.which("bun")
    assert bun is not None, "Bun runs the TypeScript Gardener"
    assert (SERVICE / "node_modules").is_dir(), "install it: bun install --cwd services/gardener"
    policy = _declared()
    tree = tmp_path / "tree"
    planted = _plant(tree)
    declaration = tmp_path / f"{TASK}.json"
    declaration.write_text(json.dumps(policy.model_dump(mode="json")), encoding="ascii")
    python, typescript = tmp_path / "python", tmp_path / "typescript"
    for copy in (python, typescript):
        shutil.copytree(tree, copy)
        # The declaration reader holds a trial compaction's reach to the trials task's window.
        a_config(copy, declaration, CONFIG_DIR / "gardener" / "trials.json")
    ended = datetime(TODAY.year, TODAY.month, TODAY.day, 2, tzinfo=UTC)
    asked: dict[str, Any] = {
        "name": TASK, "root": str(typescript), "task": TASK, "period_range": None,
        "today": TODAY.isoformat(), "run_id": RUN_ID, "revision": _task.GIT_SHA,
        "ended_at_ms": int(ended.timestamp() * 1000), "commit": None,
    }

    ran = subprocess.run(
        [bun, "--no-install", "run", str(HARNESS)], cwd=SERVICE, input=json.dumps([asked]),
        capture_output=True, text=True, encoding="utf-8", check=False,
    )
    context = _task._context(
        TASK, {TASK: policy}, python, today=TODAY, period_range=None, wake=True,
        first_year=_task.first_ledger_year(),
    )
    held = registry.bind(TASK, policy.kind, named_task_modules())
    with caplog.at_level(logging.INFO, logger=event_log.__name__):
        passed = runner._run_compaction_roots(held, context)

    assert ran.returncode == 0, ran.stderr
    (answer,) = json.loads(ran.stdout)
    assert (passed.stopped_because, passed.resume_from) == (StopReason.CEILING, "2026-10-03")
    assert sorted(passed.taken) == sorted(planted[:2])
    assert answer["error"] is None
    assert answer["run"]["check"] is None
    expected = sort_pass_paths(TypeAdapter(Pass).dump_python(passed, mode="json"))
    assert sort_pass_paths(answer["pass"]) == expected
    said = [
        held.model_dump(mode="json", exclude={"severity"})
        for held in events(caplog.records, PeriodsChosen)
    ]
    assert [
        held["data"] for held in answer["events"] if held["type"] == "gardener_periods_chosen"
    ] == said
    landed = (sorted(answer["run"]["written"]), sorted(answer["run"]["deleted"]))
    assert landed == (expected["written"], expected["taken"])
    for path in expected["written"]:
        assert compare_written(LedgerName.ITEM_HEALTH, path, python, typescript) == []
    for side in (python, typescript):
        assert [(side / path).is_file() for path in planted] == [False, False, True, True]
