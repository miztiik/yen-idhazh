"""Do the Python publisher and the TypeScript landing answer alike: the same word, the same try, the same paths and the same tree left on origin?

Temporary. The `run-tasks` job still lands a shard with `backend/utilities/gardener_publish.py`. `services/gardener` holds
`landShardCommit` and `projectLanding`, which replace it, and nothing calls them yet, so until the job flips this file is
what says the replacement answers as the original does.

Every case is built twice, on two copies of one origin and a checkout of each. The Python publisher lands one and the
TypeScript landing the other, after the same competing push or the same hook, and what each came to is compared: the
landing word, the try it came to rest on, the paths it was stale on, the exit code the word earns, and the tree and the
number of commits origin is left with. Two programs that landed nothing would agree and prove nothing, so every case also
names the answer both must give. One difference is on purpose and is compared as it is declared: the TypeScript landing
names at most the first twenty paths it was stale on and counts them all, where Python listed every one.

Delete this file, and the harness it runs, `services/gardener/test/print-shard-landing.ts`, with the Python publisher when
the job flips.
"""

from __future__ import annotations

import json
import shutil
import subprocess
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Final

import pytest
from support.paths import REPO_ROOT

from idhazh.gardener.outcome import EXIT_INTEGRITY, EXIT_OK, EXIT_PUSH_REFUSED, Shard
from utilities.gardener_publish import PushOutcome

from ._garden import a_hook, an_origin, commits_on, git, quiet_git, write
from .test_publish import (
    AGED,
    KEPT,
    MESSAGE,
    MOVE_MAIN_THEN_REFUSE,
    RECORD,
    SEEDED,
    a_shard,
    landed,
)

pytestmark = [pytest.mark.contract, pytest.mark.slow]

SERVICE: Final = REPO_ROOT / "services" / "gardener"
HARNESS: Final = SERVICE / "test" / "print-shard-landing.ts"
TODAY: Final = "2026-09-27"
RECORD_TEXT: Final = '{"task": "old"}\n'

#: The most stale paths the TypeScript landing names. It counts the rest.
MOST_NAMED: Final = 20

#: The same hook as `MOVE_MAIN_THEN_REFUSE`, once: the first push loses to another writer and every later one passes.
MOVE_MAIN_ONCE_THEN_REFUSE: Final = (
    'if [ -f "$GIT_DIR/raced" ]; then exit 0; fi\ntouch "$GIT_DIR/raced"\n' + MOVE_MAIN_THEN_REFUSE
)

#: The retry policy the repository commits, which both programs read from the checkout they land from.
RETRY: Final = {
    "config/push-retry.json": (REPO_ROOT / "config" / "push-retry.json").read_text(encoding="utf-8")
}

#: Thirty names, each with different bytes, for the case that is stale on more paths than a landing names.
MANY: Final = [f"state/old/many-{index:02}-{'x' * 60}.txt" for index in range(30)]
MANY_FILES: Final = {path: f"old {index}\n" for index, path in enumerate(MANY)}


@dataclass(frozen=True)
class Side:
    """One copy of the origin, and the checkout of it a shard ran in."""

    root: Path
    origin: Path
    checkout: Path


@dataclass(frozen=True)
class Case:
    """What the shard did, how its origin behaves, and the answer both programs must give."""

    id: str
    prepare: Callable[[Side], None]
    word: str | None
    exit_code: int
    written: frozenset[str] = frozenset()
    deleted: frozenset[str] = frozenset()
    attempts: int = 6
    push_try: int | None = None
    stale: tuple[str, ...] = ()
    files: dict[str, str] = field(default_factory=dict)


def make_side(tmp_path: Path, name: str, files: dict[str, str]) -> Side:
    root = tmp_path / name
    origin, checkout = an_origin(root, {**SEEDED, **RETRY, **files})
    return Side(root, origin, checkout)


def a_record(side: Side) -> None:
    write(side.checkout / RECORD, RECORD_TEXT)


def deleting(side: Side, *paths: str) -> None:
    for path in paths:
        (side.checkout / path).unlink()


def another_writer(side: Side, files: dict[str, str], subject: str) -> None:
    """A second clone of this side's origin pushes one commit to main, as a writer that landed first does."""
    mover = side.root / "writer"
    git(side.root, "clone", "--quiet", str(side.origin), str(mover))
    for path, text in files.items():
        write(mover / path, text)
    git(mover, "add", "--all")
    git(mover, "commit", "--quiet", "-m", subject)
    git(mover, "push", "--quiet", "origin", "HEAD:refs/heads/main")


def racers(side: Side, count: int) -> None:
    """Commits stacked on main by another writer, each pushed to `refs/race/<n>` for a hook to move main to."""
    racer = side.root / "racer"
    git(side.root, "clone", "--quiet", str(side.origin), str(racer))
    for race in range(1, count + 1):
        write(racer / f"docs/race-{race}.md", f"writer {race}\n")
        git(racer, "add", "--all")
        git(racer, "commit", "--quiet", "-m", f"writer {race} landed")
        git(racer, "push", "--quiet", "origin", f"HEAD:refs/race/{race}")


def landed_by_python(side: Side) -> None:
    """The shard of `lands`, landed by the Python publisher, so a second landing finds it there."""
    a_record(side)
    deleting(side, AGED)
    pushed, _ = landed(a_shard(deleted={AGED}), side.checkout)
    assert pushed.exit_code == EXIT_OK


def lands(side: Side) -> None:
    a_record(side)
    deleting(side, AGED)


def after_a_writer(side: Side) -> None:
    another_writer(side, {"docs/moved.md": "the other shard\n"}, "another shard landed first")
    lands(side)


def after_a_lost_push(side: Side) -> None:
    racers(side, 1)
    a_hook(side.origin, MOVE_MAIN_ONCE_THEN_REFUSE)
    lands(side)


def refused_by_main(side: Side) -> None:
    a_hook(side.origin, "exit 1")
    a_record(side)


def lost_to_writers(side: Side) -> None:
    racers(side, 2)
    a_hook(side.origin, MOVE_MAIN_THEN_REFUSE)
    a_record(side)


def stale_on_a_file(side: Side) -> None:
    another_writer(side, {KEPT: "newer, on main\n"}, "main changed a file the shard also writes")
    a_record(side)
    deleting(side, AGED)
    write(side.checkout / KEPT, "older, from the shard\n")


def stale_on_many(side: Side) -> None:
    changed = [*MANY[:24], MANY[29]]
    another_writer(
        side, dict.fromkeys(changed, "main changed it\n"), "main changed 25 of the 30 paths"
    )
    a_record(side)
    deleting(side, *MANY)


def a_second_record(side: Side) -> None:
    landed_by_python(side)
    write(side.checkout / RECORD, '{"task": "somebody else"}\n')


def a_folder_as_a_write(side: Side) -> None:
    a_record(side)
    write(side.checkout / "state/old/newdir/x.txt", "x\n")


def an_ignored_write(side: Side) -> None:
    a_record(side)
    write(side.checkout / "state/old/note.skip", "ignored\n")


def a_write_main_holds(side: Side) -> None:
    a_record(side)


def a_write_outside(side: Side) -> None:
    a_record(side)
    write(side.checkout / "README.md", "outside the task and venue declarations\n")


def a_deletion_outside(side: Side) -> None:
    a_record(side)
    (side.checkout / "README.md").unlink()


CASES: Final = [
    Case("lands", lands, "landed", EXIT_OK, deleted=frozenset({AGED}), push_try=1),
    Case(
        "tip-moved-elsewhere",
        after_a_writer,
        "landed",
        EXIT_OK,
        deleted=frozenset({AGED}),
        push_try=1,
    ),
    Case(
        "lost-once",
        after_a_lost_push,
        "landed",
        EXIT_OK,
        deleted=frozenset({AGED}),
        attempts=2,
        push_try=2,
    ),
    Case(
        "refused-every-try", refused_by_main, "refused", EXIT_PUSH_REFUSED, attempts=2, push_try=2
    ),
    Case("lost-every-try", lost_to_writers, "lost", EXIT_OK, attempts=2, push_try=2),
    Case(
        "stale-on-a-file",
        stale_on_a_file,
        "stale",
        EXIT_OK,
        written=frozenset({KEPT}),
        deleted=frozenset({AGED}),
        push_try=1,
        stale=(KEPT,),
    ),
    Case(
        "stale-on-more-paths-than-are-named",
        stale_on_many,
        "stale",
        EXIT_OK,
        deleted=frozenset(MANY),
        push_try=1,
        stale=(*MANY[:24], MANY[29]),
        files=MANY_FILES,
    ),
    Case(
        "already-on-main",
        landed_by_python,
        "already-on-main",
        EXIT_OK,
        deleted=frozenset({AGED}),
        push_try=1,
    ),
    Case("a-second-record", a_second_record, None, EXIT_INTEGRITY, deleted=frozenset({AGED})),
    Case(
        "a-folder-as-a-write",
        a_folder_as_a_write,
        None,
        EXIT_INTEGRITY,
        written=frozenset({"state/old/newdir"}),
    ),
    Case(
        "an-ignored-write",
        an_ignored_write,
        None,
        EXIT_INTEGRITY,
        written=frozenset({"state/old/note.skip"}),
    ),
    Case(
        "a-write-main-holds",
        a_write_main_holds,
        "landed",
        EXIT_OK,
        written=frozenset({KEPT}),
        push_try=1,
    ),
    Case(
        "a-write-outside", a_write_outside, None, EXIT_INTEGRITY, written=frozenset({"README.md"})
    ),
    Case(
        "a-deletion-outside",
        a_deletion_outside,
        None,
        EXIT_INTEGRITY,
        deleted=frozenset({"README.md"}),
    ),
    Case(
        "a-deletion-the-commit-never-held",
        a_record,
        None,
        EXIT_INTEGRITY,
        deleted=frozenset({"state/old/never-there.txt"}),
    ),
]


def with_python(side: Side, case: Case) -> PushOutcome:
    shard: Shard = a_shard(written=set(case.written), deleted=set(case.deleted))
    pushed, _ = landed(shard, side.checkout, attempts=case.attempts)
    return pushed


def with_typescript(side: Side, case: Case) -> dict[str, Any]:
    bun = shutil.which("bun")
    assert bun, "Install Bun to run the landing parity gate"
    assert (SERVICE / "node_modules").is_dir(), (
        "Install the Gardener package first: bun install --frozen-lockfile --cwd services/gardener"
    )
    request = {
        "root": str(side.checkout),
        "revision": git(side.checkout, "rev-parse", "HEAD").strip(),
        "today": TODAY,
        "owns": ["state/old", "state/dir"],
        "record": RECORD,
        "written": sorted({RECORD, *case.written}),
        "deleted": sorted(case.deleted),
        "attempts": case.attempts,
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
    ending: dict[str, Any] = json.loads(done.stdout)["ending"]
    return ending


def exit_of(ending: dict[str, Any]) -> int:
    """The exit code the owner gives an ending: a check that refused is 2, a push main refused is 3."""
    if ending["stopped_because"] == "check-refused":
        return EXIT_INTEGRITY
    return EXIT_PUSH_REFUSED if ending["landing"] == "refused" else EXIT_OK


def left_on(side: Side) -> tuple[str, int]:
    """The tree origin's main ends in, and how many commits lead to it."""
    return git(side.origin, "rev-parse", "main^{tree}").strip(), len(commits_on(side.origin))


def authored(side: Side) -> str:
    """Who authored and committed origin's tip, and what it said."""
    return git(side.origin, "log", "-1", "--format=%an <%ae>|%cn <%ce>|%s", "main").strip()


@pytest.mark.parametrize("case", CASES, ids=[case.id for case in CASES])
def test_both_land_a_shard_alike(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, case: Case
) -> None:
    quiet_git(tmp_path, monkeypatch)
    python, typescript = (
        make_side(tmp_path, name, case.files) for name in ("python", "typescript")
    )
    for side in (python, typescript):
        case.prepare(side)

    pushed = with_python(python, case)
    ending = with_typescript(typescript, case)

    assert (ending["landing"], ending["push_try"], exit_of(ending)) == (
        None if pushed.landing is None else pushed.landing.value,
        pushed.push_try,
        pushed.exit_code,
    )
    assert ending["stale_paths"] == list(pushed.stale_paths[:MOST_NAMED])
    assert ending["stale_count"] == len(pushed.stale_paths)
    assert left_on(typescript) == left_on(python), "the two programs left different trees on origin"
    if ending["landing"] == "landed":
        assert authored(typescript) == authored(python)
        assert authored(python).endswith(f"|{MESSAGE}")
    assert (
        ending["landing"],
        ending["push_try"],
        exit_of(ending),
        tuple(ending["stale_paths"]),
    ) == (
        case.word,
        case.push_try,
        case.exit_code,
        case.stale[:MOST_NAMED],
    )
    assert ending["stale_count"] == len(case.stale)
