"""Do the Python and the TypeScript corpus squash programs answer alike: the due check, and the history rewrite?

Temporary. The history job still runs `backend/utilities/corpus_squash_due.py` and then
`backend/utilities/corpus_history.py`. `services/gardener` holds the TypeScript that replaces them, and no job runs it
yet, so until the job flips this file is what says the replacements answer as the originals do.

The due check is run on data roots of every state it answers for, the TypeScript one through its owner as the history
job will run it, and both print the same six lines. The rewrite is run on two copies of one repository, the Python
program on one and the TypeScript one on the other, with every date and identity pinned and a writer that pushes to
origin before each push. What each left on its origin is then compared: every commit's id, parents, tree, identities,
dates and message, oldest first, and the number of pushes each made (on Windows, ids and line endings are compared as
`left_on` says). One more case runs the rewrite's owner as the history job will run it, over a history dated around
the real day, and compares the same fields with the dates each program took from its own clock checked and masked.
Two programs that left nothing would agree and prove nothing, so every case also names what the agreed history must
hold. Delete this file, and the harness it runs, `services/gardener/test/print-corpus-history-run.ts`, with the two
Python programs when the job flips.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any, Final

import pytest
from support.paths import REPO_ROOT

from ._garden import quiet_git, write
from .test_corpus_history import (
    MANIFEST,
    TODAY,
    History,
    a_declaration,
    a_racer_before_every_push,
    commit,
    dated_git,
    git,
    squash,
    the_six_commits,
)
from .test_plan_typescript_parity import write_owner_settings

pytestmark = [pytest.mark.contract, pytest.mark.slow]

SERVICE: Final = REPO_ROOT / "services" / "gardener"
HARNESS: Final = SERVICE / "test" / "print-corpus-history-run.ts"
DUE_OWNER: Final = SERVICE / "src" / "run-gardener-history-check.ts"
DUE_CHECK: Final = REPO_ROOT / "backend" / "utilities" / "corpus_squash_due.py"
REWRITE_OWNER: Final = SERVICE / "src" / "run-gardener-history-rewrite.ts"
DATASET: Final = "corpus/test-parity"
#: The commit the history job's code was checked out at.
REVISION: Final = "0123456789abcdef0123456789abcdef01234567"
#: What the committed workflow gives the rewrite step of the history job, beyond the commit, the run and `TODAY`.
REWRITE_STEP: Final = {
    "GITHUB_ACTIONS": "true",
    "GITHUB_JOB": "history",
    "GITHUB_EVENT_NAME": "schedule",
    "GITHUB_REF": "refs/heads/main",
    "GITHUB_REPOSITORY": "owner/repo",
    "GITHUB_WORKFLOW_REF": "owner/repo/.github/workflows/idhazh-gardener.yml@refs/heads/main",
}

#: The one instant both programs date the commits they make with: 2026-06-15 at noon, UTC.
PINNED_AT: Final = datetime(2026, 6, 15, 12, 0, 0, tzinfo=UTC)
PINNED_DATE: Final = f"{int(PINNED_AT.timestamp())} +0000"

#: One commit id, as git prints it.
SHA: Final = re.compile(r"[0-9a-f]{40}")

#: What the Python program's exit code 0, 1 and 2 are called in the TypeScript result.
EXIT_OF: Final = {
    "rewritten": 0,
    "recorded-without-rewrite": 0,
    "dry-run": 0,
    "pushes-exhausted": 1,
    "refused": 2,
}


@dataclass(frozen=True)
class Side:
    """One copy of the repository: its bare origin, the job's checkout of it, and the file that counts its pushes."""

    origin: Path
    job: Path
    pushes: Path


def make_side(
    history: History, name: str, *, race: bool, raced_at: str = "2026-06-14T09:00:00Z"
) -> Side:
    """A copy of origin and a checkout of it, with a hook that counts the pushes and, when asked, races each one.

    The racing writer holds one commit, made with every date and identity pinned so both sides hold the same one. It
    pushes it before the first push is received, and again before the second, which then changes nothing.
    """
    origin = history.root / f"{name}.git"
    git(history.root, "clone", "--quiet", "--bare", history.origin.as_uri(), str(origin))
    job = history.root / f"{name}-job"
    git(history.root, "clone", "--quiet", origin.as_uri(), str(job))
    pushes = history.root / f"{name}-pushes.log"
    body = f'echo push >> "{pushes.as_posix()}"'
    racer = job
    if race:
        racer = history.root / f"{name}-racer"
        git(history.root, "clone", "--quiet", origin.as_uri(), str(racer))
        commit(
            racer,
            raced_at,
            "a run pushed meanwhile",
            {"docs/raced.md": "a run pushed meanwhile\n", MANIFEST: '{"rows": 2}\n'},
        )
        body += "\ngit push --quiet origin HEAD:refs/heads/main"
    a_racer_before_every_push(job, racer, body)
    return Side(origin, job, pushes)


def rewrite_with_python(side: Side, monkeypatch: pytest.MonkeyPatch) -> int:
    monkeypatch.setenv("GIT_AUTHOR_DATE", PINNED_DATE)
    monkeypatch.setenv("GIT_COMMITTER_DATE", PINNED_DATE)
    try:
        return squash(side.job)
    finally:
        monkeypatch.delenv("GIT_AUTHOR_DATE")
        monkeypatch.delenv("GIT_COMMITTER_DATE")


def rewrite_with_typescript(side: Side) -> dict[str, Any]:
    bun = shutil.which("bun")
    assert bun, "Install Bun to run the corpus history parity gate"
    assert (SERVICE / "node_modules").is_dir(), (
        "Install the Gardener package first: bun install --frozen-lockfile --cwd services/gardener"
    )
    request = {
        "repo": str(side.job),
        "policy": a_declaration(),
        "today": TODAY,
        "now_ms": int(PINNED_AT.timestamp()) * 1000,
        "git_environment": {
            "GIT_CONFIG_GLOBAL": os.environ["GIT_CONFIG_GLOBAL"],
            "GIT_CONFIG_NOSYSTEM": os.environ["GIT_CONFIG_NOSYSTEM"],
        },
    }
    done = subprocess.run(
        [bun, "--no-install", "run", str(HARNESS)],
        cwd=SERVICE,
        input=json.dumps(request),
        text=True,
        encoding="utf-8",
        capture_output=True,
        check=False,
        timeout=900,
    )
    assert done.returncode == 0, done.stderr
    said: dict[str, Any] = json.loads(done.stdout)
    return said


def log_rows(side: Side) -> list[str]:
    """Origin's `main` along first parents, oldest first: every field the rewrite makes or keeps, and the id."""
    printed = git(
        side.origin,
        "log",
        "--first-parent",
        "--reverse",
        "--date=raw",
        "--format=%H|%P|%T|%an <%ae>|%ad|%cn <%ce>|%cd|%s|%B%x00",
        "main",
    )
    return [row.strip("\n") for row in printed.split("\x00") if row.strip("\n")]


def alike(rows: list[str]) -> list[str]:
    """The rows with their line endings made alike and each commit id replaced by its place in the history."""
    rows = [row.replace("\r\n", "\n") for row in rows]
    place = {row.split("|", 1)[0]: f"#{index}" for index, row in enumerate(rows)}
    return [SHA.sub(lambda found: place.get(found.group(), found.group()), row) for row in rows]


def left_on(side: Side) -> list[str]:
    """What the rewrite left on origin, as the two programs' histories are compared.

    On Windows the Python rewrite pipes each replayed message through a text-mode pipe, which turns every
    line feed in it into a carriage return and a line feed. The replayed commits then differ from the
    TypeScript ones by that and by their ids, and by nothing else, and the Linux runner the job runs on does
    not do it. So there the line endings are made alike and each id is replaced by its place in the history;
    everywhere else every field is compared as git prints it.
    """
    rows = log_rows(side)
    return alike(rows) if os.name == "nt" else rows


def without_clock_dates(rows: list[str], started: int) -> list[str]:
    """The rows with the dates each program took from its own clock checked and then masked.

    They are the squash's committer date and both dates of the record commit, each at or after `started`.
    """
    fields = [row.split("|", 8) for row in rows]
    for index, field in ((0, 6), (-1, 4), (-1, 6)):
        assert int(fields[index][field].split()[0]) >= started, fields[index]
        fields[index][field] = "now"
    return ["|".join(row) for row in fields]


def subjects_of(rows: list[str]) -> list[str]:
    return [row.split("|")[7] for row in rows]


def pushes_made(side: Side) -> int:
    return len(side.pushes.read_text(encoding="utf-8").splitlines())


def both_rewrite(
    history: History, monkeypatch: pytest.MonkeyPatch, *, race: bool, status: str
) -> tuple[Side, Side]:
    """Copy the published repository twice, rewrite one copy with each program, and check they agree."""
    python, typescript = (make_side(history, name, race=race) for name in ("python", "typescript"))
    said = rewrite_with_typescript(typescript)
    assert said["result"]["status"] == status, said
    assert rewrite_with_python(python, monkeypatch) == EXIT_OF[status]
    assert left_on(typescript) == left_on(python), "the two programs left different histories"
    assert pushes_made(typescript) == pushes_made(python), (
        "the two programs pushed a different number of times"
    )
    for side in (python, typescript):
        assert git(side.job, "status", "--porcelain").strip() == ""
        assert (
            git(side.job, "rev-parse", "HEAD").strip()
            == git(side.origin, "rev-parse", "main").strip()
        )
    return python, typescript


def test_a_rewrite_that_loses_a_race_leaves_the_same_history_and_pushes_alike(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    quiet_git(tmp_path, monkeypatch)
    history = the_six_commits(tmp_path)
    history.publish()

    python, typescript = both_rewrite(history, monkeypatch, race=True, status="rewritten")

    chain = subjects_of(left_on(typescript))
    assert chain == [
        "corpus: squash history older than 60 days",
        "a change just after the cut",
        "a recent change",
        "a harvest",
        "a run pushed meanwhile",
        f"corpus: pruned {TODAY}",
    ]
    assert pushes_made(typescript) == pushes_made(python) == 2


def test_a_wake_with_nothing_old_enough_records_and_pushes_alike(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    quiet_git(tmp_path, monkeypatch)
    history = History(tmp_path, declared=a_declaration())
    history.add("2026-05-01T09:00:00Z", "the root")
    history.add("2026-06-01T09:00:00Z", "a recent change")
    history.publish()

    python, typescript = both_rewrite(
        history, monkeypatch, race=False, status="recorded-without-rewrite"
    )

    assert subjects_of(left_on(typescript)) == [
        "the root",
        "a recent change",
        f"corpus: pruned {TODAY}",
    ]
    assert pushes_made(typescript) == pushes_made(python) == 1


def test_a_merge_that_carried_its_own_change_is_recreated_alike(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    quiet_git(tmp_path, monkeypatch)
    history = History(tmp_path, declared=a_declaration())
    history.add("2026-03-01T09:00:00Z", "the root")
    history.add("2026-03-10T09:00:00Z", "an old change")
    git(history.author, "checkout", "--quiet", "-b", "side")
    history.add("2026-05-02T09:00:00Z", "a side change")
    git(history.author, "checkout", "--quiet", "main")
    history.add("2026-05-01T09:00:00Z", "a main change")
    dated_git(
        history.author, "2026-05-03T09:00:00Z", "merge", "--quiet", "--no-ff", "--no-commit", "side"
    )
    write(history.author / "docs" / "only-the-merge.md", "made by the merge\n")
    dated_git(history.author, "2026-05-03T09:00:00Z", "add", "--all")
    dated_git(
        history.author, "2026-05-03T09:00:00Z", "commit", "--quiet", "-m", "a merge with a change"
    )
    history.add("2026-06-01T09:00:00Z", "the newest change")
    history.publish()

    _, typescript = both_rewrite(history, monkeypatch, race=False, status="rewritten")

    assert subjects_of(left_on(typescript)) == [
        "corpus: squash history older than 60 days",
        "a main change",
        "a merge with a change",
        "the newest change",
        f"corpus: pruned {TODAY}",
    ]


def due_checkout(root: Path, stamp: str | None, **declared: Any) -> Path:
    """Only the named inputs the job's shallow checkout gives the due check, in a folder of their own."""
    declaration = {
        "dry_run": False,
        "every_days": 30,
        "kind": "history",
        "lifecycle_status": "active",
        "max_deletes_per_run": None,
        "owns": ["corpus"],
        "window": {"unit": "days", "value": 60},
    } | declared
    write(root / "config" / "gardener" / "corpus-squash.json", json.dumps(declaration))
    write(
        root / "config" / "corpus-harvester" / "harvest-corpus.json",
        json.dumps({"dataset_root": DATASET}),
    )
    if stamp is not None:
        write(root / DATASET / "corpus-squash.meta.json", stamp)
    return root


def due_with_python(checkout: Path, *, force: bool) -> list[str]:
    env = {name: value for name, value in os.environ.items() if name != "FORCE"}
    if force:
        env["FORCE"] = "true"
    done = subprocess.run(
        [sys.executable, "-I", "-S", str(DUE_CHECK)],
        cwd=checkout,
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    assert done.returncode == 0, done.stderr
    return done.stdout.splitlines()


def runner_free_environment() -> dict[str, str]:
    """This process's variables with every one a runner steers an owner by replaced by one run of one commit."""
    env = {
        name: value
        for name, value in os.environ.items()
        if not name.startswith(("GITHUB_", "IDHAZH_MACHINE_"))
        and name not in {"RUN_ID", "FORCE", "TODAY", "BUN_OPTIONS"}
    }
    return env | {"GITHUB_SHA": REVISION, "GITHUB_RUN_ID": "17", "GITHUB_RUN_ATTEMPT": "1"}


def due_with_typescript(code: Path, data: Path, *, force: bool) -> list[str]:
    """The check's owner, run as the history job will run it: from a code root, told the data root beside it."""
    bun = shutil.which("bun")
    assert bun, "Install Bun to run the corpus squash parity gate"
    assert (SERVICE / "node_modules").is_dir(), (
        "Install the Gardener package first: bun install --frozen-lockfile --cwd services/gardener"
    )
    env = runner_free_environment()
    if force:
        env["FORCE"] = "true"
    done = subprocess.run(
        [bun, "--no-install", "run", str(DUE_OWNER), "--history-root", f"../{data.name}"],
        cwd=code,
        env=env,
        text=True,
        encoding="utf-8",
        capture_output=True,
        check=False,
        timeout=300,
    )
    assert done.returncode == 0, done.stderr
    return done.stdout.splitlines()


def instant(today: date, days: int, at: str = "09:00:00") -> str:
    """`days` before `today` at `at`, UTC, as these histories date a commit."""
    return f"{(today - timedelta(days=days)).isoformat()}T{at}Z"


def a_history_dated_around(root: Path, today: date) -> History:
    """Six commits either side of the cut the 60-day window gives on `today`, the root four months before it.

    The owner holds `TODAY` within a day of its own clock, so its histories are dated from the real day.
    """
    built = History(root, declared=a_declaration())
    built.add(instant(today, 120), "the root")
    built.add(instant(today, 100), "an old change")
    built.add(instant(today, 60, "00:00:00"), "a change at the cut")
    built.add(instant(today, 60, "00:00:01"), "a change just after the cut")
    built.add(instant(today, 45), "a recent change")
    built.add(instant(today, 10), "a harvest", {MANIFEST: '{"rows": 1}\n'})
    return built


def quiet_home(home: Path) -> dict[str, str]:
    """The folder variables that give an owner's git the quiet settings this writes to `home/.gitconfig`.

    The owner gives its git `HOME` and no `GIT_CONFIG_*`, so without them Windows' own `autocrlf` would apply.
    """
    write(home / ".gitconfig", "[core]\n\tlongpaths = true\n\tautocrlf = false\n")
    return {"HOME": str(home), "USERPROFILE": str(home), "XDG_CONFIG_HOME": str(home)}


def rewrite_with_the_owner(
    code: Path, data: Path, today: date, home: Path
) -> subprocess.CompletedProcess[str]:
    """The rewrite's owner, run as the history job will run it: from a code root, told the data root beside it."""
    bun = shutil.which("bun")
    assert bun, "Install Bun to run the corpus history parity gate"
    assert (SERVICE / "node_modules").is_dir(), (
        "Install the Gardener package first: bun install --frozen-lockfile --cwd services/gardener"
    )
    env = runner_free_environment() | REWRITE_STEP | quiet_home(home) | {"TODAY": today.isoformat()}
    return subprocess.run(
        [bun, "--no-install", "run", str(REWRITE_OWNER), "--history-root", f"../{data.name}"],
        cwd=code,
        env=env,
        text=True,
        encoding="utf-8",
        capture_output=True,
        check=False,
        timeout=900,
    )


def test_the_owner_run_as_the_history_job_runs_it_leaves_the_history_the_python_program_leaves(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Both lose one race, redo the squash on the new tip, and push twice."""
    quiet_git(tmp_path, monkeypatch)
    today = datetime.now(UTC).date()
    history = a_history_dated_around(tmp_path, today)
    history.publish()
    python, typescript = (
        make_side(history, name, race=True, raced_at=instant(today, 2))
        for name in ("python", "typescript")
    )
    code = tmp_path / "code"
    code.mkdir()
    write_owner_settings(code)
    started = int(datetime.now(UTC).timestamp())

    owner = rewrite_with_the_owner(code, typescript.job, today, tmp_path / "home")

    assert owner.returncode == 0, owner.stderr
    assert owner.stdout.startswith("history rewritten "), owner.stdout
    assert owner.stdout.endswith(" pushes=2\n"), owner.stdout
    assert squash(python.job, today.isoformat()) == 0
    mine, theirs = (
        without_clock_dates(alike(log_rows(side)), started) for side in (typescript, python)
    )
    assert mine == theirs, "the two programs left different histories"
    assert pushes_made(typescript) == pushes_made(python) == 2
    assert subjects_of(mine) == [
        "corpus: squash history older than 60 days",
        "a change just after the cut",
        "a recent change",
        "a harvest",
        "a run pushed meanwhile",
        f"corpus: pruned {today.isoformat()}",
    ]


@pytest.mark.parametrize(
    ("stamp", "force", "declared", "due"),
    [
        (json.dumps({"version": "2026-12-06", "last_run": None}), False, {}, "true"),
        (json.dumps({"version": "2026-12-06", "last_run": "2000-01-01"}), False, {}, "true"),
        (json.dumps({"version": "2026-12-06", "last_run": "2999-12-31"}), False, {}, "false"),
        (json.dumps({"version": "2026-12-06", "last_run": "2999-12-31"}), True, {}, "true"),
        (
            json.dumps({"version": "2026-12-06", "last_run": "2000-01-01"}),
            True,
            {"lifecycle_status": "paused"},
            "false",
        ),
        (
            json.dumps({"version": "2026-12-06", "last_run": None}),
            False,
            {"window": {"unit": "days", "value": 45}},
            "true",
        ),
    ],
    ids=["never-run", "long-ago", "far-ahead", "forced", "paused", "a-45-day-window"],
)
def test_both_due_checks_print_the_same_six_lines(
    tmp_path: Path, stamp: str, force: bool, declared: dict[str, Any], due: str
) -> None:
    data = due_checkout(tmp_path / "data", stamp, **declared)
    # The owner takes only a folder holding a `.git` folder as its data root.
    (data / ".git").mkdir()
    code = tmp_path / "code"
    code.mkdir()
    write_owner_settings(code)
    # Each check reads the clock itself, so a run that straddles 00:00 UTC is run again.
    for _ in range(2):
        python = due_with_python(data, force=force)
        typescript = due_with_typescript(code, data, force=force)
        if python[2] == typescript[2]:
            break
    assert typescript == python
    assert [line.split("=")[0] for line in python] == [
        "due",
        "keep_days",
        "today",
        "boundary",
        "last_run",
        "lifecycle_status",
    ]
    assert python[0] == f"due={due}"
