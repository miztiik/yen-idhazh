"""Do the Python publisher and the TypeScript route with the owner's ending run the same shard of the shipped traces task alike?

Temporary. The `run-tasks` job still runs a shard with `backend/utilities/gardener_publish.py`. `services/gardener` holds
the route that runs and lands a shard and the ending that prints its event, summary and exit code, and nothing calls them
until the job flips, so until then this file is what says the replacement answers as the original does.

Every case is built twice, on two copies of one origin with a checkout of each, running the shipped `traces` retention
task, which both languages have, over the same files and the same clock. The Python publisher runs one and the
TypeScript route and ending run the other, and what each came to is compared: the exit code, the shard's last event
field for field, the summary page word for word, the workflow commands beside the events, and the tree, the author and
the message origin is left with. A record's own name is a fresh identifier in each run, so it is compared by its shape.
Two programs that did nothing would agree and prove nothing, so every case also names the answer both must give.

One difference is on purpose and is compared as it is declared: the TypeScript event names at most twenty stale paths and
counts them all, where Python listed every one; no case here has more than one.

Delete this file, and the harness it runs, `services/gardener/test/print-shard-owner.ts`, with the Python publisher when
the job flips.
"""

from __future__ import annotations

import json
import logging
import re
import shutil
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Final

import pytest
from support.paths import CONFIG_DIR

from idhazh import config
from idhazh.contracts.gardener_events import ShardPublished
from idhazh.contracts.ledgers import LedgersConfig
from idhazh.gardener import event_log
from idhazh.gardener.outcome import EXIT_INTEGRITY, EXIT_OK, EXIT_PUSH_REFUSED
from idhazh.ledger import paths
from utilities import gardener_publish

from ._events import the_event
from ._garden import a_config, a_hook, an_origin, git, quiet_git, write
from ._typescript_harness import SERVICE, run_harness
from .test_run_summary import on_github

pytestmark = [pytest.mark.contract, pytest.mark.slow]

HARNESS: Final = SERVICE / "test" / "print-shard-owner.ts"
WAKE: Final = datetime(2026, 9, 27, 0, 40, tzinfo=UTC)
RUN_ID: Final = "2026-09-27-18012345678"

#: Seven days of traces are kept, so the 10th is old on the 27th and the 26th is not.
OLD_TRACE: Final = "state/traces/2026/09/10/2026-09-10-1-1-work-00.jsonl"
FRESH_TRACE: Final = "state/traces/2026/09/26/2026-09-26-1-1-work-00.jsonl"
#: Short waits and two tries, so a case that retries does not wait out the committed policy.
RETRY: Final = {
    "deadline_seconds": {"default": 120},
    "base_step_seconds": 0.01,
    "ceiling_seconds": 0.02,
    "ceiling_after": 2,
}
FILES: Final = {
    OLD_TRACE: '{"old": "trace"}\n',
    FRESH_TRACE: '{"new": "trace"}\n',
    "config/push-retry.json": json.dumps(RETRY),
}

#: The name of a record file, a fresh identifier in every run.
RECORD_FILE: Final = re.compile(
    r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.parquet"
)


@dataclass(frozen=True)
class Side:
    """One copy of the origin, the checkout of it a shard runs in, and that checkout's config."""

    root: Path
    origin: Path
    checkout: Path
    config_dir: Path


@dataclass(frozen=True)
class Case:
    """What the shard meets, and the answer both programs must give."""

    id: str
    prepare: Callable[[Side], None]
    exit_code: int
    landing: str | None
    stopped_because: str | None = None
    old_trace_left_on_origin: bool = False
    dry_run: bool = False
    family_paused: bool = False


def make_side(tmp_path: Path, name: str, *, dry_run: bool) -> Side:
    root = tmp_path / name
    origin, checkout = an_origin(root, FILES)
    declaration = CONFIG_DIR / "gardener" / "traces.json"
    if dry_run:
        declaration = root / "traces.json"
        declaration.write_text(
            json.dumps(
                {
                    **json.loads((CONFIG_DIR / "gardener" / "traces.json").read_text("utf-8")),
                    "dry_run": True,
                }
            ),
            encoding="utf-8",
        )
    config_dir = a_config(checkout, declaration)
    # The TypeScript route reads the shard owner's wait from the checkout, to hold the time budget below it; Python reads none.
    shutil.copyfile(CONFIG_DIR / "gardener-service.json", config_dir / "gardener-service.json")
    gardener = config_dir / "gardener" / "config" / "idhazh_gardener.json"
    settings = json.loads(gardener.read_text(encoding="utf-8"))
    gardener.write_text(
        json.dumps({**settings, "shards": 1, "attempts": 2}, indent=2) + "\n", encoding="utf-8"
    )
    return Side(root, origin, checkout, config_dir)


def another_writer(side: Side, files: dict[str, str], subject: str) -> None:
    """A second clone of this side's origin pushes one commit to main, as a writer that landed first does."""
    mover = side.root / "writer"
    git(side.root, "clone", "--quiet", str(side.origin), str(mover))
    for path, text in files.items():
        write(mover / path, text)
    git(mover, "add", "--all")
    git(mover, "commit", "--quiet", "-m", subject)
    git(mover, "push", "--quiet", "origin", "HEAD:refs/heads/main")


def nothing_in_the_way(side: Side) -> None:
    del side


def main_changed_the_old_trace(side: Side) -> None:
    another_writer(
        side, {OLD_TRACE: "changed by another writer\n"}, "another writer rewrote the trace"
    )


def main_refuses(side: Side) -> None:
    a_hook(side.origin, "exit 1")


def the_family_is_paused(side: Side) -> None:
    """The checkout's registry says the Gardener's own family is paused, which is where the TypeScript route reads it."""
    path = side.config_dir / "ledgers.json"
    registry = json.loads(path.read_text(encoding="utf-8"))
    for family in registry["families"]:
        if any(ledger["name"] == "gardener" for ledger in family["ledgers"]):
            family["lifecycle_status"] = "paused"
    path.write_text(json.dumps(registry), encoding="utf-8")


def python_reads_the_paused_family(monkeypatch: pytest.MonkeyPatch, side: Side) -> None:
    """The Python ledger door reads its registry once, from the repository, so the same registry is given it in memory."""
    registry = json.loads((side.config_dir / "ledgers.json").read_text(encoding="utf-8"))
    monkeypatch.setattr(paths, "_CONFIG", LedgersConfig.model_validate(registry))


CASES: Final = [
    Case("lands", nothing_in_the_way, EXIT_OK, "landed"),
    Case(
        "a-dry-run-lands-its-record-alone",
        nothing_in_the_way,
        EXIT_OK,
        "landed",
        old_trace_left_on_origin=True,
        dry_run=True,
    ),
    Case(
        "main-changed-a-path-the-shard-deleted",
        main_changed_the_old_trace,
        EXIT_OK,
        "stale",
        old_trace_left_on_origin=True,
    ),
    Case(
        "main-refuses-every-push",
        main_refuses,
        EXIT_PUSH_REFUSED,
        "refused",
        old_trace_left_on_origin=True,
    ),
    Case(
        "the-family-takes-no-record",
        the_family_is_paused,
        EXIT_INTEGRITY,
        None,
        "check-refused",
        old_trace_left_on_origin=True,
        family_paused=True,
    ),
]


def shaped(text: str) -> str:
    """Text with each record's own file name replaced by what every record's name looks like."""
    return RECORD_FILE.sub("<record>.parquet", text)


def with_python(side: Side, caplog: pytest.LogCaptureFixture) -> dict[str, Any]:
    summary = side.root / "summary.md"
    caplog.clear()
    with caplog.at_level(logging.INFO):
        outcome = gardener_publish.run_and_land(
            ("traces",),
            settings=config.load_gardener(side.config_dir),
            repo_root=side.checkout,
            run_id=RUN_ID,
            attempt=1,
            shard=0,
            clock=lambda: WAKE,
            say=lambda _: None,
            summary=summary,
        )
    published = the_event(caplog.records, ShardPublished)
    (said,) = [held for held in caplog.records if event_log.payload(held) is published]
    return {
        "exit_code": outcome.exit_code,
        "event": published.model_dump(mode="json"),
        "severity": {logging.ERROR: "error", logging.WARNING: "warning", logging.INFO: "info"}[
            said.levelno
        ],
        "commands": [line for line in on_github(caplog.records) if line.startswith("::")],
        "summary": summary.read_text(encoding="ascii"),
    }


def with_typescript(side: Side) -> dict[str, Any]:
    done = run_harness(
        HARNESS,
        {
            "root": str(side.checkout),
            "revision": git(side.checkout, "rev-parse", "HEAD").strip(),
            "run_id": RUN_ID,
            "summary": str(side.root / "summary.md"),
        },
    )
    lines: list[str] = done["lines"]
    ended = [json.loads(line) for line in lines if line.startswith("{")]
    (published,) = [each for each in ended if each["type"] == "gardener_shard_published"]
    data = dict(published["data"])
    # The two fields the TypeScript event adds: the level the line is logged at, and the count of the stale paths.
    severity = data.pop("severity")
    assert data.pop("stale_count") in (0, len(data["stale_paths"]))
    return {
        "exit_code": done["exit_code"],
        "event": data,
        "severity": severity,
        "commands": [line for line in lines if line.startswith("::")],
        "summary": done["summary"],
    }


def tree_of(side: Side) -> list[str]:
    """Every path main on origin holds, one per line, with a record's file name in the shape every record's has."""
    return sorted(shaped(git(side.origin, "ls-tree", "-r", "--name-only", "main")).splitlines())


def authored(side: Side) -> str:
    """Who authored and committed origin's tip, and what it said."""
    return git(side.origin, "log", "-1", "--format=%an <%ae>|%cn <%ce>|%s", "main").strip()


@pytest.mark.parametrize("case", CASES, ids=[case.id for case in CASES])
def test_both_run_and_land_a_shard_alike(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture, case: Case
) -> None:
    quiet_git(tmp_path, monkeypatch)
    python, typescript = (
        make_side(tmp_path, name, dry_run=case.dry_run) for name in ("python", "typescript")
    )
    for side in (python, typescript):
        case.prepare(side)
    if case.family_paused:
        python_reads_the_paused_family(monkeypatch, python)

    said_by_python = with_python(python, caplog)
    said_by_typescript = with_typescript(typescript)

    assert said_by_typescript["exit_code"] == said_by_python["exit_code"] == case.exit_code
    event = said_by_python["event"]
    assert (event["landing"], event["stopped_because"]) == (case.landing, case.stopped_because)
    assert {
        **said_by_typescript["event"],
        "record": shaped(str(said_by_typescript["event"]["record"])),
    } == {
        **event,
        "record": shaped(str(event["record"])),
    }
    assert said_by_typescript["severity"] == said_by_python["severity"]
    assert said_by_typescript["commands"] == said_by_python["commands"]
    assert shaped(said_by_typescript["summary"]) == shaped(said_by_python["summary"])
    assert tree_of(typescript) == tree_of(python), "the two programs left different trees on origin"
    assert (OLD_TRACE in tree_of(python)) is case.old_trace_left_on_origin
    if event["landing"] == "landed":
        assert authored(typescript) == authored(python)
    assert (
        git(python.origin, "rev-list", "--count", "main").strip()
        == git(typescript.origin, "rev-list", "--count", "main").strip()
    )
