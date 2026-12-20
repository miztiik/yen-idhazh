"""Does publish_live_telemetry push one parentless commit, skip unchanged data, and refuse main?"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
from datetime import UTC, datetime
from pathlib import Path
from typing import Final

import pytest
from fixture_git import command as fixture_git_command
from support.paths import CONFIG_DIR

from idhazh import ledger
from idhazh.contracts.base import ServerJob
from idhazh.contracts.file_envelope import Format, Period, WriterIdentity
from idhazh.contracts.ledger_index import CompactEntry, CompactIndex
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.live_index import LiveIndex
from idhazh.contracts.seen import PublishedRow
from utilities import live_telemetry_delivery, publish_live_telemetry
from utilities.native_publication import Status
from utilities.record_live_telemetry_run import build_live_telemetry_row, record_live_telemetry_run
from utilities.record_pages_publication import record_pages_publication

pytestmark = [pytest.mark.contract, pytest.mark.slow]

_SEED_IDENTITY: Final = (
    "-c",
    "user.name=Fixture Seed",
    "-c",
    "user.email=seed@example.invalid",
)
_GIT_SHA: Final = "b" * 40
_SHA_ONE: Final = "1" * 64
_SHA_TWO: Final = "2" * 64


def _git(
    repo: Path,
    *args: str,
    bare_policy: str = "explicit",
) -> str:
    """Run Git targeting `repo` explicitly, honoring `safe.bareRepository` policy."""
    cmd = fixture_git_command(repo, "-c", f"safe.bareRepository={bare_policy}", *args)
    env = dict(os.environ)
    env.pop("GIT_INDEX_FILE", None)
    done = subprocess.run(
        cmd,
        cwd=repo,
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    assert done.returncode == 0, f"git {' '.join(args)} failed: {done.stderr}"
    return done.stdout


def _init_fixture_repo(
    root: Path,
    *,
    default_branch: str = "main",
    live_branch: str = "live-telemetry",
) -> tuple[Path, Path]:
    """Create a real bare origin and working clone with config/ and initial commit."""
    root.mkdir(parents=True, exist_ok=True)
    origin = root / "origin.git"
    work = root / "work"
    _git(root, "init", "--quiet", "--bare", "-b", default_branch, str(origin))
    _git(root, "clone", "--quiet", origin.as_uri(), str(work))

    config_dir = work / "config"
    config_dir.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(CONFIG_DIR / "ledgers.json", config_dir / "ledgers.json")
    shutil.copyfile(CONFIG_DIR / "data-delivery.json", config_dir / "data-delivery.json")
    shutil.copyfile(CONFIG_DIR / "push-retry.json", config_dir / "push-retry.json")
    app_payload = json.loads((CONFIG_DIR / "idhazh.json").read_text(encoding="utf-8"))
    app_payload["ledger"]["live_branch"] = live_branch
    (config_dir / "idhazh.json").write_text(json.dumps(app_payload), encoding="utf-8")

    _git(work, *_SEED_IDENTITY, "add", "config")
    _git(work, *_SEED_IDENTITY, "commit", "--quiet", "-m", "seed config")
    _git(work, "push", "--quiet", "origin", f"HEAD:refs/heads/{default_branch}")
    return origin, work


def _write_published(state_dir: Path, day: str, url_key: str, item_id: str) -> Path:
    written = ledger.persist(
        state_dir,
        [
            PublishedRow(
                version=PublishedRow.schema_version(),
                url_key=url_key,
                published_on=day,
                item_id=item_id,
            )
        ],
        ledger=LedgerName.PUBLISHED,
        covers=day,
        identity=WriterIdentity(
            run_id=f"{day}-1",
            attempt=1,
            job=ServerJob.ASSEMBLE,
            shard=0,
            producer="assemble",
            git_sha=_GIT_SHA,
        ),
        fmt=Format.PARQUET,
    )
    assert len(written) == 1
    return written[0]


def _write_daily_index(state_dir: Path, ledger_name: LedgerName, days: list[str]) -> Path:
    index = CompactIndex.from_period_entries(
        ledger=ledger_name,
        period=Period.DAILY,
        entries=[CompactEntry(covers=day, rows=1, bytes=128) for day in days],
    )
    path = ledger.compact_index_path(state_dir, ledger_name, Period.DAILY)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(index.to_json(), encoding="ascii")
    return path


@pytest.mark.parametrize("bare_policy", ["explicit", "all"])
def test_orphan_push_replace_skip_unchanged_and_leave_main_untouched(
    tmp_path: Path,
    bare_policy: str,
) -> None:
    origin, work = _init_fixture_repo(tmp_path)
    main_tip_before = _git(origin, "rev-parse", "refs/heads/main", bare_policy=bare_policy).strip()
    work_head_before = _git(work, "rev-parse", "HEAD").strip()

    state_dir = work / "state"
    _write_daily_index(state_dir, LedgerName.PUBLISHED, ["2026-11-10"])
    _write_published(state_dir, "2026-11-11", _SHA_ONE, "ai-001")
    _write_published(state_dir, "2026-11-12", _SHA_TWO, "ai-002")

    # Dry run does not create the remote branch.
    dry = publish_live_telemetry.publish_live_telemetry(
        repo_root=work,
        today="2026-11-12",
        dry_run=True,
        generated_at=datetime(2026, 11, 12, 10, 0, 0, tzinfo=UTC),
    )
    assert dry.status == "dry-run"
    assert dry.commit_sha is None
    assert _git(origin, "for-each-ref", "refs/heads/live-telemetry", bare_policy=bare_policy) == ""

    # First real push creates one parentless commit on live-telemetry.
    first = publish_live_telemetry.publish_live_telemetry(
        repo_root=work,
        today="2026-11-12",
        generated_at=datetime(2026, 11, 12, 10, 50, 0, tzinfo=UTC),
    )
    assert first.status == "pushed"
    assert first.previous_tip is None
    assert first.commit_sha is not None
    assert first.ledger_count == 1
    assert first.file_count == 2

    count_1 = _git(
        origin, "rev-list", "--count", "refs/heads/live-telemetry", bare_policy=bare_policy
    ).strip()
    assert count_1 == "1"
    parents_1 = _git(
        origin, "rev-list", "--parents", "-n", "1", "refs/heads/live-telemetry",
        bare_policy=bare_policy,
    ).strip().split()
    assert parents_1 == [first.commit_sha]

    ident = _git(
        origin,
        "show",
        "--no-patch",
        "--format=%an <%ae>|%cn <%ce>|%aI|%cI",
        "refs/heads/live-telemetry",
        bare_policy=bare_policy,
    ).strip()
    config = work / "config/data-delivery.json"
    declared = json.loads(config.read_text(encoding="utf-8"))
    expected_id = f"{declared['name']} <{declared['email']}>"
    author, committer, authored, committed = ident.split("|")
    assert author == committer == expected_id
    expected_instant = datetime(2026, 11, 12, 10, 50, tzinfo=UTC).isoformat()
    assert [datetime.fromisoformat(value).isoformat() for value in (authored, committed)] == [
        expected_instant,
        expected_instant,
    ]

    tree_1 = set(
        _git(
            origin,
            "ls-tree",
            "-r",
            "--name-only",
            "refs/heads/live-telemetry",
            bare_policy=bare_policy,
        ).splitlines()
    )
    assert tree_1 == {
        "state/live/index.json",
        "state/live/published/2026/11/11.parquet",
        "state/live/published/2026/11/12.parquet",
    }

    # Unchanged data at a later timestamp skips pushing and keeps the exact same commit.
    config.unlink()
    unchanged = publish_live_telemetry.publish_live_telemetry(
        repo_root=work,
        today="2026-11-12",
        generated_at=datetime(2026, 11, 12, 11, 50, 0, tzinfo=UTC),
    )
    assert unchanged.status == "unchanged"
    assert unchanged.previous_tip == first.commit_sha
    assert unchanged.commit_sha is None
    tip_after_skip = _git(
        origin, "rev-parse", "refs/heads/live-telemetry", bare_policy=bare_policy
    ).strip()
    assert tip_after_skip == first.commit_sha

    # Compact 11Nov and advance to 13Nov -> second push replaces single commit and evicts 11Nov.
    name, email = "Snapshot Publisher", "snapshot-publisher@example.invalid"
    config.write_text(json.dumps({"name": name, "email": email}), encoding="utf-8")
    _write_daily_index(state_dir, LedgerName.PUBLISHED, ["2026-11-10", "2026-11-11"])
    second = publish_live_telemetry.publish_live_telemetry(
        repo_root=work,
        today="2026-11-13",
        generated_at=datetime(2026, 11, 13, 0, 50, 0, tzinfo=UTC),
    )
    assert second.status == "pushed"
    assert second.previous_tip == first.commit_sha
    assert second.commit_sha is not None and second.commit_sha != first.commit_sha
    assert second.file_count == 1
    updated_id = f"{name} <{email}>"
    assert _git(
        origin, "show", "--no-patch", "--format=%an <%ae>|%cn <%ce>", second.commit_sha,
        bare_policy=bare_policy,
    ).strip() == f"{updated_id}|{updated_id}"

    count_2 = _git(
        origin, "rev-list", "--count", "refs/heads/live-telemetry", bare_policy=bare_policy
    ).strip()
    assert count_2 == "1"
    tree_2 = set(
        _git(
            origin,
            "ls-tree",
            "-r",
            "--name-only",
            "refs/heads/live-telemetry",
            bare_policy=bare_policy,
        ).splitlines()
    )
    assert tree_2 == {
        "state/live/index.json",
        "state/live/published/2026/11/12.parquet",
    }
    remote_index = LiveIndex.from_json(
        _git(
            origin,
            "show",
            "refs/heads/live-telemetry:state/live/index.json",
            bare_policy=bare_policy,
        )
    )
    assert remote_index.ledgers[LedgerName.PUBLISHED].compact_through == "2026-11-11"
    assert [d.covers for d in remote_index.ledgers[LedgerName.PUBLISHED].days] == ["2026-11-12"]

    # main and working checkout HEAD/staging remain completely untouched.
    assert (
        _git(origin, "rev-parse", "refs/heads/main", bare_policy=bare_policy).strip()
        == main_tip_before
    )
    assert _git(work, "rev-parse", "HEAD").strip() == work_head_before
    assert _git(work, "diff", "--cached", "--name-only").strip() == ""


def test_completed_run_records_refresh_the_snapshot_without_changing_content_counts(
    tmp_path: Path,
) -> None:
    origin, work = _init_fixture_repo(tmp_path)
    state_dir = work / "state"
    day = "2026-11-12"
    instant = datetime(2026, 11, 12, 10, 50, tzinfo=UTC)
    _write_published(state_dir, day, _SHA_ONE, "ai-001")
    result_file = work / "publish-result.json"
    first = publish_live_telemetry.publish_live_telemetry(
        repo_root=work, today=day, generated_at=instant, result_file=result_file
    )
    original_result = result_file.read_bytes()
    completed = first
    for run_id in (1, 2):
        row = build_live_telemetry_row(
            {"LIVE_WORKFLOW_RUN_ID": str(run_id), "LIVE_PUBLISH_OUTCOME": "success"},
            source_git_sha=_GIT_SHA,
            publish_result=json.loads(original_result),
            recorded_at=instant,
        )
        ledger.persist(
            state_dir,
            [row],
            ledger=LedgerName.LIVE_TELEMETRY_RUNS,
            covers=day,
            identity=WriterIdentity.for_pipeline_task(
                run_id=f"{day}-{run_id}", attempt=1, pipeline_name="live-telemetry",
                task_name="record", shard=0, producer="utilities.record_live_telemetry_run",
                git_sha=_GIT_SHA,
            ),
        )

        previous = completed
        completed = publish_live_telemetry.publish_live_telemetry(
            repo_root=work, today=day, generated_at=instant
        )
        assert completed.status == "pushed"
        assert completed.previous_tip == previous.commit_sha
        assert completed.ledgers_changed == 0
        assert completed.ledgers_packed == first.ledgers_packed == 1
        assert result_file.read_bytes() == original_result
        index = LiveIndex.from_json(_git(origin, "show", "refs/heads/live-telemetry:state/live/index.json"))
        assert index.ledgers[LedgerName.LIVE_TELEMETRY_RUNS].days[0].rows == run_id

    unchanged = publish_live_telemetry.publish_live_telemetry(
        repo_root=work, today=day, generated_at=instant
    )
    assert unchanged.status == "unchanged"
    assert unchanged.previous_tip == completed.commit_sha
    assert _git(origin, "rev-list", "--count", "refs/heads/live-telemetry").strip() == "1"


def _commit_inputs(work: Path, *files: Path) -> None:
    _git(work, "add", "--", *(path.relative_to(work).as_posix() for path in files))
    _git(work, *_SEED_IDENTITY, "commit", "--quiet", "-m", "commit inputs")
    _git(work, "push", "--quiet", "origin", "HEAD:refs/heads/main")


def _record_revision(
    work: Path, instant: datetime, run_id: str, result_file: Path | None = None
) -> tuple[str, str]:
    result = record_live_telemetry_run(
        repo_root=work,
        result_file=result_file,
        env={"LIVE_WORKFLOW_RUN_ID": run_id, "LIVE_PUBLISH_OUTCOME": "success"},
        recorded_at=instant,
    )
    assert result and result.status is Status.LANDED and result.base and result.candidate
    return result.base, result.candidate


def test_confirmed_delivery_reuses_only_the_same_committed_inputs_and_live_tip(
    tmp_path: Path,
) -> None:
    origin, seed = _init_fixture_repo(tmp_path)
    day = "2026-11-12"
    instant = datetime(2026, 11, 12, 10, 50, tzinfo=UTC)
    article = _write_published(seed / "state", "2026-11-11", _SHA_ONE, "ai-001")
    _commit_inputs(seed, article)
    work = tmp_path / "job"
    _git(tmp_path, "clone", "--quiet", "--depth=1", origin.as_uri(), str(work))
    assert live_telemetry_delivery.lookup_key(work, today=day) is None

    result_file = work / "first-pass.json"
    publish_live_telemetry.publish_live_telemetry(
        repo_root=work, today=day, generated_at=instant, result_file=result_file
    )
    base, record = _record_revision(work, instant, "100", result_file)
    key = live_telemetry_delivery.publish_completed_run(
        work, record_base=base, record_commit=record, today=day
    )
    assert key is not None

    fresh = tmp_path / "fresh"
    _git(tmp_path, "clone", "--quiet", origin.as_uri(), str(fresh))
    assert live_telemetry_delivery.lookup_key(fresh, today=day) == key
    assert live_telemetry_delivery.lookup_key(fresh, today="2026-11-13") != key

    old = fresh / "state/raw/published/2026/10/31/old.parquet"
    old.parent.mkdir(parents=True)
    old.write_bytes(b"not in the live window")
    _commit_inputs(fresh, old)
    assert live_telemetry_delivery.lookup_key(fresh, today=day) == key

    # A receipt stranded by a failed final pass must invalidate the old evidence.
    _record_revision(fresh, instant, "101")
    pages = tmp_path / "pages"
    _git(tmp_path, "clone", "--quiet", "--depth=1", origin.as_uri(), str(pages))
    pages_source = _git(pages, "rev-parse", "HEAD").strip()
    stranded = live_telemetry_delivery.lookup_key(pages, today=day)
    assert stranded and stranded != key

    pages_env = {
        "PAGES_WORKFLOW_RUN_ID": "200",
        "PAGES_DECIDE_RESULT": "success",
        "PAGES_BUILD_RESULT": "skipped",
        "PAGES_DEPLOY_RESULT": "skipped",
        "PAGES_PUBLISH_DECIDED": "false",
    }
    assert record_pages_publication(
        repo_root=pages, env=pages_env, recorded_at=instant, dry_run=True
    ) is None
    assert _git(origin, "rev-parse", "refs/heads/main").strip() == pages_source
    assert not (pages / "state/raw/pages-publications").exists()

    mover = tmp_path / "pages-mover"
    _git(tmp_path, "clone", "--quiet", "--depth=1", origin.as_uri(), str(mover))
    unrelated = mover / "unrelated.txt"
    unrelated.write_text("A newer commit unrelated to Pages.\n", encoding="ascii")
    _commit_inputs(mover, unrelated)
    moved = _git(mover, "rev-parse", "HEAD").strip()
    assert moved != pages_source
    result = record_pages_publication(
        repo_root=pages, env=pages_env, recorded_at=instant,
    )
    assert result and result.status is Status.LANDED and result.candidate
    assert result.base == moved and result.push_count == 1
    assert _git(origin, "rev-list", "--parents", "-n", "1", "main").split() == [
        result.candidate, moved,
    ]
    assert _git(pages, "rev-parse", "HEAD").strip() == pages_source
    [record_path] = _git(
        origin, "diff-tree", "--no-commit-id", "--name-only", "-r", "main"
    ).splitlines()
    assert record_path.startswith("state/raw/pages-publications/2026/11/12/")
    assert ledger.read_envelope(pages / record_path).identity.git_sha == pages_source
    check = tmp_path / "check"
    _git(tmp_path, "clone", "--quiet", origin.as_uri(), str(check))
    assert (check / record_path).read_bytes() == (pages / record_path).read_bytes()
    after_pages = live_telemetry_delivery.lookup_key(check, today=day)
    assert after_pages and after_pages != stranded

    index = _write_daily_index(check / "state", LedgerName.PUBLISHED, ["2026-11-11"])
    _commit_inputs(check, index)
    after_compaction = live_telemetry_delivery.lookup_key(check, today=day)
    assert after_compaction and after_compaction != after_pages

    publish_live_telemetry.publish_live_telemetry(repo_root=check, today=day)
    index_payload = LiveIndex.from_json(
        _git(origin, "show", "refs/heads/live-telemetry:state/live/index.json")
    )
    assert LedgerName.PUBLISHED not in index_payload.ledgers
    assert index_payload.ledgers[LedgerName.PAGES_PUBLICATIONS].days[0].rows == 1
    assert live_telemetry_delivery.lookup_key(check, today=day) != after_compaction


@pytest.mark.parametrize("fault", ["incomplete", "concurrent-input"])
def test_final_pass_never_certifies_an_incomplete_or_different_source_tree(
    tmp_path: Path, fault: str
) -> None:
    origin, work = _init_fixture_repo(tmp_path)
    day = "2026-11-12"
    instant = datetime(2026, 11, 12, 10, 50, tzinfo=UTC)
    if fault == "incomplete":
        broken = work / "state/raw/live-telemetry-runs/2026/11/12/broken.parquet"
        broken.parent.mkdir(parents=True)
        broken.write_bytes(b"cannot settle this run receipt")
        _commit_inputs(work, broken)
    else:
        other = tmp_path / "other"
        _git(tmp_path, "clone", "--quiet", origin.as_uri(), str(other))
        article = _write_published(other / "state", day, _SHA_ONE, "ai-001")
        _commit_inputs(other, article)
        hook = origin / "hooks" / "post-receive"
        hook.write_bytes(
            b"#!/bin/sh\n"
            b"set -eu\n"
            b"read -r old new ref\n"
            b'test "$ref" = refs/heads/main || exit 0\n'
            b"later=$(git --git-dir=. -c 'user.name=Fixture Seed' "
            b"-c user.email=seed@example.invalid "
            b'commit-tree "$new^{tree}" -p "$new" -m "A later writer advanced main")\n'
            b'git --git-dir=. update-ref "$ref" "$later" "$new"\n'
        )
        hook.chmod(0o755)

    base, record = _record_revision(work, instant, "100")
    if fault == "concurrent-input":
        observed = _git(origin, "rev-parse", "main").strip()
        assert record != observed
        assert _git(origin, "rev-parse", "main^").strip() == record
        assert _git(origin, "rev-list", "--parents", "-n", "1", record).split() == [record, base]
    assert live_telemetry_delivery.publish_completed_run(
        work, record_base=base, record_commit=record, today=day
    ) is None
    index = LiveIndex.from_json(
        _git(origin, "show", "refs/heads/live-telemetry:state/live/index.json")
    )
    assert index.ledgers[LedgerName.LIVE_TELEMETRY_RUNS].days[0].rows == 1


def test_refuses_targeting_main_or_remote_default_branch(tmp_path: Path) -> None:
    origin_main, work_main = _init_fixture_repo(tmp_path / "main-case", default_branch="main")
    with pytest.raises(publish_live_telemetry.RefusedBranchError, match="protected or malformed"):
        publish_live_telemetry.publish_live_telemetry(
            repo_root=work_main,
            today="2026-11-12",
            branch_override="main",
        )
    assert _git(origin_main, "rev-list", "--count", "refs/heads/main").strip() == "1"

    # Also refuses when live_branch equals a non-main remote default branch (e.g. trunk).
    origin_trunk, work_trunk = _init_fixture_repo(
        tmp_path / "trunk-case",
        default_branch="trunk",
        live_branch="trunk",
    )
    with pytest.raises(publish_live_telemetry.RefusedBranchError, match="remote default branch"):
        publish_live_telemetry.publish_live_telemetry(
            repo_root=work_trunk,
            today="2026-11-12",
        )
    assert _git(origin_trunk, "rev-list", "--count", "refs/heads/trunk").strip() == "1"


def test_planner_unchanged_data_skips_push_despite_random_file_id(tmp_path: Path) -> None:
    from gardener._garden import planner_raw_fixture

    assert shutil.which("bun") is not None
    origin, work = _init_fixture_repo(tmp_path)
    planner_raw_fixture(work, LedgerName.FEED_INGEST_PLAN_PLAN_RUNS)

    first = publish_live_telemetry.publish_live_telemetry(
        repo_root=work,
        today="2026-10-21",
        generated_at=datetime(2026, 10, 21, 10, 50, 0, tzinfo=UTC),
    )
    assert first.status == "pushed"
    assert first.commit_sha is not None

    second = publish_live_telemetry.publish_live_telemetry(
        repo_root=work,
        today="2026-10-21",
        generated_at=datetime(2026, 10, 21, 11, 50, 0, tzinfo=UTC),
    )
    assert second.status == "unchanged"
    assert second.previous_tip == first.commit_sha
    assert second.commit_sha is None
    assert (
        _git(origin, "rev-parse", "refs/heads/live-telemetry").strip() == first.commit_sha
    )


def test_replaces_legacy_root_live_tree_with_state_live(tmp_path: Path) -> None:
    origin, work = _init_fixture_repo(tmp_path)
    state_dir = work / "state"
    _write_daily_index(state_dir, LedgerName.PUBLISHED, ["2026-11-10"])
    _write_published(state_dir, "2026-11-12", _SHA_TWO, "ai-002")

    # Seed origin/live-telemetry with a legacy root-level `live/` parentless commit.
    legacy_blob = _git(origin, "hash-object", "-w", "--stdin", bare_policy="all")
    legacy_tree_input = f"100644 blob {legacy_blob.strip()}\tindex.json\n"
    sub_proc = subprocess.run(
        fixture_git_command(origin, "-c", "safe.bareRepository=all", "mktree"),
        input=legacy_tree_input,
        capture_output=True,
        text=True,
        check=True,
    )
    root_proc = subprocess.run(
        fixture_git_command(origin, "-c", "safe.bareRepository=all", "mktree"),
        input=f"040000 tree {sub_proc.stdout.strip()}\tlive\n",
        capture_output=True,
        text=True,
        check=True,
    )
    legacy_commit = _git(
        origin,
        *_SEED_IDENTITY,
        "commit-tree",
        root_proc.stdout.strip(),
        "-m",
        "legacy root live tree",
        bare_policy="all",
    ).strip()
    _git(
        origin,
        "update-ref",
        "refs/heads/live-telemetry",
        legacy_commit,
        bare_policy="all",
    )

    pushed = publish_live_telemetry.publish_live_telemetry(
        repo_root=work,
        today="2026-11-12",
        generated_at=datetime(2026, 11, 12, 12, 50, 0, tzinfo=UTC),
    )
    assert pushed.status == "pushed"
    assert pushed.previous_tip == legacy_commit
    assert pushed.commit_sha is not None and pushed.commit_sha != legacy_commit
    assert _git(origin, "rev-list", "--count", "refs/heads/live-telemetry").strip() == "1"
    tree = set(_git(origin, "ls-tree", "-r", "--name-only", "refs/heads/live-telemetry").splitlines())
    assert tree == {
        "state/live/index.json",
        "state/live/published/2026/11/12.parquet",
    }
