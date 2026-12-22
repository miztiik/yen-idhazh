"""Does a shard that checks out only its code decide from names and download only what it reads?

A wake's shard is a depth-1 partial clone whose sparse checkout names the
folders its code lives in and none of the folders its tasks own. Every name a
task decides from comes from the commit, the complement task's folders included,
so a task that decides from dates in paths downloads nothing, and a deletion
lands from the name alone. A task that reads a file's content fetches its folder
first, in one download. These tests clone the way a wake clones - a partial clone
of a `file://` origin, which a plain local clone would not be, because a local
clone copies every file and would hide a file the shard never downloaded - and
count what the clone downloaded from git's own trace of it.
"""

from __future__ import annotations

import json
import logging
import shutil
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any, Final

import pytest
from support.paths import CONFIG_DIR, REPO_ROOT, read_text

from idhazh import config, ledger
from idhazh.config import GardenerSettings
from idhazh.contracts.base import ServerJob
from idhazh.contracts.collection_prune import CollectionPruneRow, StopReason
from idhazh.contracts.file_envelope import Period, WriterIdentity
from idhazh.contracts.gardener_events import ShardPublished
from idhazh.contracts.ledger_index import CompactEntry, CompactIndex, EntryState
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.shard_landing import ShardLanding
from idhazh.contracts.visual_prune import VisualPruneRow
from idhazh.gardener.outcome import EXIT_INTEGRITY, EXIT_OK, EXIT_TASK_FAILED, Outcome
from utilities import gardener_publish

from ._events import the_event
from ._garden import (
    GARDENER_FIXTURES,
    OriginTrees,
    a_config,
    a_partial_clone,
    an_origin,
    git,
    lazy_fetches,
    on_origin,
    planner_raw_fixture,
    quiet_git,
    write,
)
from ._garden import task_package as a_package

WAKE: Final = datetime(2026, 9, 27, 0, 40, tzinfo=UTC)
RUN_ID: Final = "2026-09-27-18012345678"

#: A day `old-days` has aged out, and one it keeps.
AGED: Final = "state/old-days/2026/09/19/2026-09-19.txt"
FRESH: Final = "state/old-days/2026/09/26/2026-09-26.txt"
#: A configured trial root and period, both named by the declaration and the wake.
STRAY: Final = (
    "state/raw/traces/pipeline-tests/production-settings/2026/06/25/2026-06-25.txt"
)
#: What the fixture compaction reads before it writes its summary.
COMPACTED: Final = "state/compact/gardener/monthly/2025/08.parquet"

#: Every file holds different bytes: git keeps equal files as one object, and a
#: file outside the checkout whose bytes matched one inside it would be in the
#: clone after all. The attributes are the repository's own rule, so writes are
#: hashed the way a wake hashes them.
FILES: Final = {
    ".gitattributes": "* text=auto eol=lf\n",
    AGED: "aged\n",
    FRESH: "fresh\n",
    "state/rehearsal/2026/09/19/2026-09-19.txt": "rehearsed\n",
    STRAY: "a trial run\n",
    COMPACTED: "compacted before this wake\n",
}


def a_shard(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> tuple[Path, Path, GardenerSettings]:
    """An origin holding `FILES`, and a shard's clone of it whose checkout holds only config."""
    quiet_git(tmp_path, monkeypatch)
    origin, _ = an_origin(tmp_path, FILES)
    shard = a_partial_clone(tmp_path, origin, "config")
    declared = a_config(
        shard, GARDENER_FIXTURES / "runner", GARDENER_FIXTURES / "garden" / "trials.json"
    )
    return origin, shard, config.load_gardener(declared)


def landed(
    names: tuple[str, ...],
    settings: GardenerSettings,
    shard: Path,
    origin: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> tuple[Outcome, dict[str, CollectionPruneRow], list[str], int]:
    """One shard run and landed, and how many downloads the clone started while it ran."""
    trace = shard.parent / "git-trace.log"
    monkeypatch.setenv("GIT_TRACE", str(trace))
    said: list[str] = []
    outcome = gardener_publish.run_and_land(
        names,
        settings=settings,
        repo_root=shard,
        run_id=RUN_ID,
        attempt=1,
        shard=0,
        package=a_package("garden_tasks_ok", monkeypatch),
        trees=OriginTrees(origin),
        clock=lambda: WAKE,
        say=said.append,
    )
    monkeypatch.delenv("GIT_TRACE")
    assert outcome.record is not None, "the shard wrote no record"
    rows = {row.task: row for row in ledger.load([outcome.record], model=CollectionPruneRow)}
    return outcome, rows, said, lazy_fetches(trace)


@pytest.mark.parametrize("moved_path", [None, AGED], ids=["unrelated", "stale-target"])
def test_a_shard_that_decides_from_names_verifies_the_whole_batch_without_downloading(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture,
    moved_path: str | None,
) -> None:
    """Every task here decides from the day in a path, the complement's included.

    The file the live task deleted was never downloaded, and the push still
    lands its deletion. The shard's weight still counts every file it owns.
    """
    origin, shard, settings = a_shard(tmp_path, monkeypatch)
    mover = tmp_path / "mover"
    git(tmp_path, "clone", "--quiet", str(origin), str(mover))
    changed = moved_path or "unrelated.txt"
    write(mover / changed, "Another writer advanced main.\n")
    git(mover, "add", "--", changed)
    git(mover, "commit", "--quiet", "-m", "Move main before delivery")
    git(mover, "push", "--quiet", "origin", "HEAD:refs/heads/main")
    moved = git(mover, "rev-parse", "HEAD").strip()
    index = shard / ".git" / "index"
    index_before = index.read_bytes()

    with caplog.at_level(logging.INFO):
        outcome, rows, said, downloads = landed(
            ("old-days", "rehearsal", "trials"), settings, shard, origin, monkeypatch
        )

    assert outcome.exit_code == EXIT_OK, said
    terminal = the_event(caplog.records, ShardPublished)
    assert downloads == 0, "a task that decides from names downloaded a file"
    assert index.read_bytes() == index_before
    assert [task.task for task in outcome.finished_tasks] == ["old-days", "rehearsal", "trials"]
    assert outcome.record is not None
    record = outcome.record.relative_to(shard).as_posix()
    assert on_origin(origin, changed) == "Another writer advanced main.\n"
    if moved_path is not None:
        assert terminal.landing is ShardLanding.STALE
        assert git(origin, "rev-parse", "main").strip() == moved
        assert on_origin(origin, record) is None, "a stale shard must not land even its record"
        return
    assert git(origin, "rev-parse", "main^").strip() == moved
    assert terminal.landing is ShardLanding.LANDED
    assert git(origin, "ls-tree", "main", "--", record).split()[0] == "100644"
    assert git(origin, "rev-parse", f"main:{record}").strip() == git(
        shard, "hash-object", "--no-filters", "--", record
    ).strip()
    assert on_origin(origin, AGED) is None, "the deletion of a file never downloaded did not land"
    assert on_origin(origin, FRESH) == FILES[FRESH]
    assert on_origin(origin, STRAY) == FILES[STRAY], "a dry run deleted a file"
    assert not (shard / "state" / "old-days").exists(), "a folder was checked out"
    assert (rows["trials"].stopped_because, rows["trials"].selected) == (StopReason.EXHAUSTED, 1)
    assert (rows["rehearsal"].dry_run, rows["rehearsal"].deleted) == (True, 1)
    assert {row.cone_bytes for row in rows.values()} == {None}
    assert {row.downloaded_bytes for row in rows.values()} == {0}


def test_a_task_that_reads_its_folder_downloads_it_in_one_fetch(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The compaction reads what it owns, so that folder arrives whole, and nothing else does."""
    origin, shard, settings = a_shard(tmp_path, monkeypatch)

    outcome, rows, said, downloads = landed(
        ("compact-gardener", "old-days"), settings, shard, origin, monkeypatch
    )

    assert outcome.exit_code == EXIT_OK, said
    assert downloads == 1
    assert (shard / COMPACTED).is_file()
    assert not (shard / "state" / "old-days").exists(), "a folder nobody read was checked out"
    assert {row.downloaded_bytes for row in rows.values()} == {len(FILES[COMPACTED])}
    assert on_origin(origin, "state/compact/gardener/2026-09-27.summary") is not None
    assert on_origin(origin, AGED) is None


def test_a_listing_github_cannot_size_runs_no_task_and_exits_1(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A size nobody can give is refused rather than read as nothing, so no task runs on it."""
    origin, shard, settings = a_shard(tmp_path, monkeypatch)

    class MissingSize(OriginTrees):
        def read(self, path: str) -> dict[str, Any]:
            reply = super().read(path)
            for entry in reply["tree"]:
                entry.pop("size", None)
            return reply

    said: list[str] = []
    outcome = gardener_publish.run_and_land(
        ("old-days",),
        settings=settings,
        repo_root=shard,
        run_id=RUN_ID,
        attempt=1,
        shard=0,
        package=a_package("garden_tasks_ok", monkeypatch),
        trees=MissingSize(origin),
        clock=lambda: WAKE,
        say=said.append,
    )

    assert (outcome.exit_code, outcome.record, outcome.landing) == (EXIT_TASK_FAILED, None, None)
    (line,) = [line for line in said if "could not be listed, so no task ran" in line]
    assert "(ValueError at idhazh.gardener.file_listing:" in line, line
    assert "did not report a size" not in line, "the line printed the exception's text"
    assert on_origin(origin, AGED) == FILES[AGED]


def test_a_deletion_the_commit_never_listed_lands_nothing(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A task that walked the disk took a file nobody committed, so its shard lands nothing."""
    quiet_git(tmp_path, monkeypatch)
    origin, checkout = an_origin(tmp_path, FILES)
    declared = a_config(checkout, GARDENER_FIXTURES / "runner" / "old-days.json")
    settings = config.load_gardener(declared)
    uncommitted = checkout / "state" / "old-days" / "2026-09-18.txt"
    uncommitted.write_text("left here\n", encoding="ascii")

    said: list[str] = []
    outcome = gardener_publish.run_and_land(
        ("old-days",),
        settings=settings,
        repo_root=checkout,
        run_id=RUN_ID,
        attempt=1,
        shard=0,
        package=a_package("garden_tasks_disk", monkeypatch),
        clock=lambda: WAKE,
        say=said.append,
    )

    assert outcome.exit_code == EXIT_INTEGRITY
    assert (
        "shard 0: state/old-days/2026-09-18.txt was deleted, and the commit this shard read "
        "lists no such file. Nothing lands"
    ) in said
    assert on_origin(origin, AGED) == FILES[AGED], "a deletion landed"


#: The ledger the month-closing shard packs, the wake it closes September on, and
#: the days of September that hold a row. The planner names only the ledger's
#: marks on that wake, so September is named by the month step as it runs.
CLOSED: Final = LedgerName.VISUAL_PRUNES
CLOSING_WAKE: Final = datetime(2026, 11, 15, 0, 40, tzinfo=UTC)
SEPTEMBER_ROWS: Final = ("2026-09-12", "2026-09-20")


def a_ledger_on_origin(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> tuple[Path, list[str]]:
    """An origin holding one ledger packed from 12 September to 1 October, and its day files."""
    quiet_git(tmp_path, monkeypatch)
    origin, seeder = an_origin(tmp_path, {".gitattributes": "* text=auto eol=lf\n"})
    state_dir = seeder / ledger.STATE_DIRNAME
    identity = WriterIdentity(
        run_id="2026-10-02-1",
        attempt=1,
        job=ServerJob.RUN_TASKS,
        shard=0,
        producer="gardener.tasks.compaction",
        git_sha="d" * 40,
    )
    entries: list[CompactEntry] = []
    day_files: list[str] = []
    first = date(2026, 9, 12)
    for offset in range(20):
        day = (first + timedelta(days=offset)).isoformat()
        if day not in SEPTEMBER_ROWS:
            entries.append(CompactEntry(covers=day, rows=0, bytes=0, state=EntryState.EMPTY))
            continue
        row = VisualPruneRow(
            version=VisualPruneRow.schema_version(),
            date=day,
            run_id=f"{day}-1",
            policy_months=-1,
            max_deletes_per_run=200,
            dry_run=True,
            candidates_found=0,
            deleted=0,
            skipped_by_fuse=0,
            fuse_tripped=False,
            bytes_reclaimed=0,
            oldest_kept=None,
            payload_bytes_before=1,
            payload_bytes_after=1,
        )
        raw = ledger.persist(tmp_path / "scratch", [row], ledger=CLOSED, covers=day, identity=identity)
        written = ledger.persist_period(
            state_dir,
            ledger.load_stored(raw, model=VisualPruneRow),
            model=VisualPruneRow,
            ledger=CLOSED,
            period=Period.DAILY,
            covers=day,
            identity=identity,
            built_from=1,
        )
        entries.append(CompactEntry(covers=day, rows=1, bytes=written.stat().st_size))
        day_files.append(written.relative_to(seeder).as_posix())
    for period, held in ((Period.DAILY, entries), (Period.MONTHLY, []), (Period.YEARLY, [])):
        index = ledger.compact_index_path(state_dir, CLOSED, period)
        index.parent.mkdir(parents=True, exist_ok=True)
        index.write_bytes(
            CompactIndex.from_period_entries(
                ledger=CLOSED, period=period, entries=held
            )
            .to_json()
            .encode("ascii")
        )
    git(seeder, "add", "--all")
    git(seeder, "commit", "--quiet", "-m", "a packed ledger")
    git(seeder, "push", "--quiet", "origin", "HEAD:refs/heads/main")
    return origin, day_files


def test_a_month_the_step_names_as_it_runs_is_closed_and_its_deletions_land(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The shard's listing named only the ledger's marks; the month step names September itself.

    September's day files come from the commit when the step names them, arrive
    in the one download that reads them, and their deletions land beside the
    month file that replaces them.
    """
    origin, day_files = a_ledger_on_origin(tmp_path, monkeypatch)
    shard = a_partial_clone(tmp_path, origin, "config")
    declaration = tmp_path / "compact-visual-prunes.json"
    committed = json.loads(read_text(CONFIG_DIR / "gardener" / "compact-visual-prunes.json"))
    declaration.write_text(json.dumps(committed | {"dry_run": False}), encoding="ascii")
    settings = config.load_gardener(a_config(shard, declaration))

    said: list[str] = []
    outcome = gardener_publish.run_and_land(
        ("compact-visual-prunes",),
        settings=settings,
        repo_root=shard,
        run_id=RUN_ID,
        attempt=1,
        shard=0,
        trees=OriginTrees(origin),
        clock=lambda: CLOSING_WAKE,
        say=said.append,
    )

    assert outcome.exit_code == EXIT_OK, said
    compact_root = f"state/compact/{CLOSED.value}"
    assert on_origin(origin, f"{compact_root}/monthly/2026/09.parquet") is not None
    assert all(on_origin(origin, path) is None for path in day_files), "a day file stayed"
    monthly = on_origin(origin, f"{compact_root}/index/monthly.json")
    assert monthly is not None
    assert [entry.covers for entry in CompactIndex.from_json(monthly).entries] == ["2026-09"]


def planner_indexes(root: Path, which: LedgerName) -> tuple[str, ...]:
    """The three existing scheduler marks beside this recorded native planner input."""
    paths = []
    for period in Period:
        path = ledger.compact_index_path(root / ledger.STATE_DIRNAME, which, period)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(CompactIndex.from_period_entries(
            ledger=which, period=period, entries=[],
        ).to_json(), encoding="ascii")
        paths.append(path.relative_to(root).as_posix())
    return tuple(paths)


def test_planner_only_shard_needs_git_only_when_actual_final_publication_starts(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
) -> None:
    which = LedgerName.FEED_INGEST_PLAN_DISCOVERED_ARTICLES
    name = "compact-feed-ingest-plan-discovered-articles"
    root = tmp_path / "local"
    raw = planner_raw_fixture(root, which)
    planner_indexes(root, which)
    settings = config.load_gardener(a_config(root, CONFIG_DIR / "gardener" / f"{name}.json"))
    sha = git(REPO_ROOT, "rev-parse", "HEAD").strip()
    bun = shutil.which("bun")
    assert bun is not None
    monkeypatch.setenv("PATH", str(Path(bun).parent))
    assert shutil.which("git") is None
    said: list[str] = []
    outcome = gardener_publish.run_and_land(
        (name,), settings=settings, repo_root=root, run_id="2026-10-23-700",
        attempt=1, shard=0, git_sha=sha, period_range=("2026-10", "2026-10"),
        clock=lambda: datetime(2026, 10, 23, tzinfo=UTC), say=said.append,
    )
    assert outcome.record is not None
    (row,) = list(ledger.load([outcome.record], model=CollectionPruneRow))
    assert row.downloaded_bytes == 0
    assert row.stopped_because is not StopReason.FAILED
    assert not raw.exists()
    target = ledger.compact_path(root / "state", which, Period.DAILY, "2026-10-21")
    assert target.is_file() and target.read_bytes()[:4] == b"PAR1"
    assert outcome.exit_code == EXIT_INTEGRITY and outcome.landing is not None
    assert outcome.landing.deleted_paths == {raw.relative_to(root).as_posix()}


def test_mixed_shard_reads_planner_input_locally_and_preserves_legacy_acquisition_and_delivery(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
) -> None:
    origin, day_files = a_ledger_on_origin(tmp_path, monkeypatch)
    seed = tmp_path / "checkout"
    which = LedgerName.FEED_INGEST_PLAN_DISCOVERED_ARTICLES
    name = "compact-feed-ingest-plan-discovered-articles"
    raw = planner_raw_fixture(seed, which)
    indexes = planner_indexes(seed, which)
    raw_path = raw.relative_to(seed).as_posix()
    git(seed, "add", "--", raw_path, *indexes)
    git(seed, "commit", "--quiet", "-m", "record native planner inputs beside legacy ledger data")
    git(seed, "push", "--quiet", "origin", "HEAD:refs/heads/main")
    shard = a_partial_clone(
        tmp_path, origin, "config", "state/raw/feed-ingest-plan", "state/compact/feed-ingest-plan",
    )
    sha = git(shard, "rev-parse", "HEAD").strip()
    settings = config.load_gardener(a_config(
        shard, CONFIG_DIR / "gardener" / f"{name}.json",
        CONFIG_DIR / "gardener" / "compact-visual-prunes.json",
    ))
    trace = tmp_path / "mixed-git-trace.log"
    monkeypatch.setenv("GIT_TRACE", str(trace))
    said: list[str] = []
    outcome = gardener_publish.run_and_land(
        (name, "compact-visual-prunes"), settings=settings, repo_root=shard,
        run_id="2026-11-15-700", attempt=1, shard=0, git_sha=sha,
        trees=OriginTrees(origin), clock=lambda: CLOSING_WAKE, say=said.append,
    )
    assert outcome.exit_code == EXIT_OK, said
    assert outcome.record is not None
    rows = {row.task: row for row in ledger.load([outcome.record], model=CollectionPruneRow)}
    downloaded = rows[name].downloaded_bytes
    assert downloaded is not None and downloaded > 0
    assert rows["compact-visual-prunes"].downloaded_bytes == downloaded
    assert on_origin(origin, raw_path) is None
    target = ledger.compact_path(shard / "state", which, Period.DAILY, "2026-10-21")
    assert on_origin(origin, target.relative_to(shard).as_posix()) is not None
    assert all(on_origin(origin, path) is None for path in day_files)
    commands = trace.read_text(encoding="utf-8").splitlines()
    acquisition = [line for line in commands if "ls-tree -r -l" in line or "sparse-checkout add" in line]
    assert acquisition and any("visual-prunes" in line for line in acquisition)
    assert all("feed-ingest-plan" not in line for line in acquisition)