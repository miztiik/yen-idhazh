"""Does the TypeScript operator command list, run and refuse as `python -m idhazh gardener` does?

Temporary. `services/gardener/src/list-gardener-tasks.ts`, `list-gardener-shards.ts` and `run-gardener-task.ts`
answer the lines `python -m idhazh gardener` answers, so until the Python command goes this test is what says they
answer them as the original does. Each runs as a person runs it, in a process of its own: the two listings over the
committed config, and a run over its own copy of one planted checkout. Neither command takes a clock, so the planted
days are counted back from today.

What must agree: the exit code, what was printed, the planted files left on disk and the record each run filed, read
for both by the Python ledger reader - every cell but `duration_ms` and `work_ended_at`, which each process reads off
its own clock, and the identity of the file. A refused line is held to the refusal's words; the usage line above them
names each program by its own name. Where they differ on purpose no case stands on it: a task nothing serves is
refused in each language's own words. Delete this file with the Python command.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
from collections.abc import Sequence
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any, Final

import pytest
from support.paths import CONFIG_DIR, REPO_ROOT, read_text

from idhazh import ledger, telemetry
from idhazh.contracts.base import ServerJob
from idhazh.contracts.collection_prune import CollectionPruneRow

from ._garden import a_config

pytestmark = pytest.mark.contract

SERVICE: Final = REPO_ROOT / "services" / "gardener"
REVISION: Final = "d" * 40
RETENTION: Final = ("digest-fragments", "traces", "trials", "visual-prune")
#: A file the ledger door names by a fresh id, spelt the way a printed path spells it.
_FILE_ID: Final = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
#: Nothing the job that runs this test set may steer either command: no token, repository, summary or listener.
_STEERING: Final = re.compile(r"^(?:GITHUB_|GH_|IDHAZH_|RUN_ID$|BUN_OPTIONS$)")


def run_command(line: Sequence[str]) -> subprocess.CompletedProcess[str]:
    env = {name: value for name, value in os.environ.items() if not _STEERING.match(name)}
    return subprocess.run(
        list(line), cwd=REPO_ROOT, env=env | {"PYTHONPATH": str(REPO_ROOT / "backend")},
        capture_output=True, text=True, encoding="utf-8", timeout=300, check=False,
    )


def python(*words: str) -> subprocess.CompletedProcess[str]:
    return run_command([sys.executable, "-m", "idhazh", "gardener", *words])


def typescript(entry: str, *words: str) -> subprocess.CompletedProcess[str]:
    bun = shutil.which("bun")
    assert bun, "Install Bun to run the operator command parity gate"
    assert (SERVICE / "node_modules").is_dir(), "Install the Gardener package first: bun install --frozen-lockfile --cwd services/gardener"
    return run_command([bun, "--no-install", "run", str(SERVICE / "src" / f"{entry}.ts"), *words])


@pytest.mark.parametrize(
    ("line", "entry"),
    [
        (("list-tasks",), "list-gardener-tasks"),
        (("plan-shards",), "list-gardener-shards"),
        (("plan-shards", "--json"), "list-gardener-shards"),
    ],
)
def test_the_listings_of_the_committed_config_are_the_same(line: tuple[str, ...], entry: str) -> None:
    original, ported = python(*line), typescript(entry, *line[1:])

    assert (original.returncode, ported.returncode) == (0, 0), original.stderr + ported.stderr
    assert ported.stdout == original.stdout


def planted(today: date) -> tuple[dict[str, bytes], set[str]]:
    """Files for every retention task, some past its committed window and some inside it, and the ones a wake takes."""

    def ago(back: int) -> date:
        return today - timedelta(days=back)

    files: dict[str, bytes] = {}
    taken: set[str] = set()

    def plant_one(relative: str, content: bytes, *, goes: bool) -> None:
        files[relative] = content
        if goes:
            taken.add(relative)

    # 40 days back is past the scheduled lookback, so only the range a person names reaches it.
    for back, goes in ((40, True), (20, True), (1, False)):
        trace = telemetry.committed_trace_relpath(run_id=f"{ago(back)}-1", attempt=1, job=ServerJob.WORK, shard=0)
        plant_one(trace, b"{}\n", goes=goes)
    for back, goes in ((392, True), (10, False)):
        plant_one(f"state/digest-fragments/{ago(back):%Y/%m/%d}/{ago(back)}-1.json", b"{}\n", goes=goes)
    for back, goes in ((392, True), (5, False)):
        folder = f"frontend/public/digest/{ago(back):%Y/%m/%d}"
        plant_one(f"{folder}/digest.json", json.dumps({"date": ago(back).isoformat()}).encode() + b"\n", goes=False)
        plant_one(f"{folder}/run.json", b"{}\n", goes=False)
        plant_one(f"{folder}/ai-0001.json", b"x" * 1000, goes=goes)
    for back, goes in ((92, True), (1, False)):
        plant_one(f"state/raw/traces/pipeline-tests/production-settings/{ago(back):%Y/%m/%d}/old.jsonl", b"{}\n", goes=goes)
    return files, taken


def plant(root: Path, files: dict[str, bytes], *, also: Sequence[str] = ()) -> Path:
    """A checkout holding the four committed retention declarations, live, and the planted files."""
    declared = root.parent / f"declared-{root.name}"
    declared.mkdir(parents=True)
    sources: list[Path] = []
    for name in (*RETENTION, *also):
        declaration = json.loads(read_text(CONFIG_DIR / "gardener" / f"{name}.json"))
        target = declared / f"{name}.json"
        target.write_text(json.dumps(declaration | ({"dry_run": False} if name in RETENTION else {})), encoding="ascii")
        sources.append(target)
    config_dir = a_config(root, *sources)
    # Each side's own tests hold the hardware reading; here it would need the host fingerprint package installed.
    app_config = config_dir / "idhazh.json"
    settings = json.loads(app_config.read_text(encoding="utf-8"))
    settings["observability"]["host_fingerprint"] = False
    app_config.write_text(json.dumps(settings), encoding="utf-8")
    for relative, content in files.items():
        path = root / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content)
    return config_dir


def run_line(root: Path, today: date, words: Sequence[str]) -> list[str]:
    return [
        *words, "--repo-root", str(root), "--config", str(root / "config"),
        "--run-id", f"{today}-18012345678", "--attempt", "1", "--git-sha", REVISION,
    ]


def answer(root: Path, done: subprocess.CompletedProcess[str], files: dict[str, bytes]) -> dict[str, Any]:
    """What one run said and left behind, in the words both implementations are compared in."""
    found: dict[str, Any] = {
        "exit": done.returncode,
        "said": _FILE_ID.sub("<file_id>", done.stdout),
        "left": {relative: (root / relative).is_file() for relative in files},
    }
    printed = re.search(r"^shard \d+: wrote (\S+) and pushed nothing$", done.stdout, re.MULTILINE)
    if printed is not None:
        record = root / printed.group(1)
        clocked = {"duration_ms", "work_ended_at"}
        found["rows"] = [row.model_dump(mode="json", exclude=clocked) for row in ledger.load([record], model=CollectionPruneRow)]
        held = ledger.read_envelope(record).model_dump(mode="json")
        keys = ("version", "row_schema_version", "tier", "ledger", "covers", "identity", "unit_id", "compression")
        found["identity"] = {key: held[key] for key in keys}
    return found


def test_a_run_leaves_the_same_files_and_files_the_same_record(tmp_path: Path) -> None:
    """One test, so the two checkouts are planted once and every line runs over what the line before it left."""
    today = datetime.now(UTC).date()
    files, taken = planted(today)
    python_root, typescript_root = tmp_path / "python", tmp_path / "typescript"
    plant(python_root, files)
    plant(typescript_root, files)
    named = str(today - timedelta(days=40))
    lines: tuple[tuple[str, ...], ...] = (
        ("traces", "--from", named, "--to", named),
        ("traces",),
        ("digest-fragments",),
        ("trials",),
        ("visual-prune",),
        ("--shard", "0"),
        ("digest-fragments", "--from", str(today), "--to", str(today)),
    )

    for words in lines:
        original = answer(python_root, python("run-task", *run_line(python_root, today, words)), files)
        ported = answer(typescript_root, typescript("run-gardener-task", *run_line(typescript_root, today, words)), files)
        assert ported == original, words

    # The last line names a day the window keeps, which neither takes: the task fails.
    assert (original["exit"], [row["stopped_because"] for row in original["rows"]]) == (1, ["failed"])
    # Two runs that both took nothing would agree and prove nothing.
    assert original["left"] == {path: path not in taken for path in files}


@pytest.mark.parametrize(
    "words",
    [
        ("--shard", "9"),
        ("nobody",),
        ("traces", "--shard", "0"),
        ("traces", "--from", "2026-01-01"),
        ("traces", "--from", "2026-01", "--to", "2026-02"),
        ("--shard", "0", "--from", "2026-01-01", "--to", "2026-01-02"),
    ],
)
def test_a_line_neither_can_run_is_refused_in_the_same_words(tmp_path: Path, words: tuple[str, ...]) -> None:
    root, today = tmp_path / "checkout", datetime.now(UTC).date()
    plant(root, {})

    original = python("run-task", *run_line(root, today, words))
    ported = typescript("run-gardener-task", *run_line(root, today, words))

    said = [done.stderr.strip().splitlines()[-1].partition(": error: ")[2] for done in (original, ported)]
    assert (ported.returncode, said[1]) == (original.returncode, said[0])
    assert original.returncode == 2 and said[0]


def test_a_history_task_is_refused_before_either_writes(tmp_path: Path) -> None:
    root, today = tmp_path / "checkout", datetime.now(UTC).date()
    plant(root, {}, also=("corpus-squash",))

    for done in (python("run-task", *run_line(root, today, ("corpus-squash",))), typescript("run-gardener-task", *run_line(root, today, ("corpus-squash",)))):
        assert done.returncode == 2
        assert done.stdout.startswith("shard 0: corpus-squash rewrites history, and a history task runs only in its own job")
    assert not (root / "state").exists()
