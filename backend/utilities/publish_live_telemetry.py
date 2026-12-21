"""Build and publish the ephemeral live telemetry snapshot to its parentless orphan branch.

Reads `ledger.live_branch` and `ledger.live_max_tail_days` from
`config/idhazh.json`, refuses to target `main` or the remote default branch,
builds the uncompacted snapshot into a temporary directory via
`idhazh.ledger.live_snapshot.build_live_snapshot`, skips pushing when the remote
snapshot's semantic payload is unchanged, and otherwise commits a parentless
single-commit tree using a private `GIT_INDEX_FILE` and pushes with
`--no-thin --force-with-lease`.

Never modifies the caller's working tree, staging index, or `HEAD`.

Usage:
    python backend/utilities/publish_live_telemetry.py [--dry-run] [--today YYYY-MM-DD]
        [--repo-root PATH] [--remote NAME]
"""

from __future__ import annotations

import argparse
import dataclasses
import json
import logging
import os
import subprocess
import sys
import tempfile
import time
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Final, Literal
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from idhazh import atomic_write
from idhazh.command_logging import configure_command_logging
from idhazh.contracts.app_config import AppConfig
from idhazh.contracts.base import StalePayloadError
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.live_index import LiveIndex
from idhazh.ledger import live_snapshot, paths
from idhazh.ledger.live_snapshot_inputs import LiveSnapshotInputs
from utilities.publication_identity import git_identity_env, load_publication_identity

#: Checkout root containing `config/` and `state/`.
REPO_ROOT: Final = Path(__file__).resolve().parents[2]
#: Default Git remote name.
DEFAULT_REMOTE: Final = "origin"
#: Protected branch spellings that live snapshot publishing must always refuse.
_REFUSED_BRANCHES: Final = frozenset({"main", "refs/heads/main"})

logger = logging.getLogger("idhazh.live_telemetry")


class RefusedBranchError(ValueError):
    """Raised when the configured live branch targets `main` or the remote default branch."""


class GitCommandError(RuntimeError):
    """Raised when a required Git plumbing or transport command fails."""


@dataclass(frozen=True, slots=True)
class LivePublishResult:
    """Structured event payload emitted for every live-telemetry publish run."""

    event: Literal["live-telemetry-publish"]
    status: Literal["pushed", "unchanged", "dry-run"]
    branch: str
    remote: str
    today: str
    max_tail_days: int
    ledger_count: int
    file_count: int
    previous_tip: str | None
    commit_sha: str | None
    tree_sha: str | None
    duration_ms: int = 0
    consented_ledger_count: int = 0
    ledgers_packed: int = 0
    ledgers_changed: int = 0
    files_packed: int = 0
    rows_packed: int = 0
    bytes_packed: int = 0
    set_aside_count: int = 0
    failed_ledger_count: int = 0


def _run_git(
    repo_root: Path,
    *args: str,
    data: bytes | None = None,
    index_file: Path | None = None,
    extra_env: dict[str, str] | None = None,
) -> subprocess.CompletedProcess[bytes]:
    """Execute one Git command against `repo_root` without leaking the caller's index."""
    env = dict(os.environ)
    env.pop("GIT_INDEX_FILE", None)
    if extra_env:
        env.update(extra_env)
    cmd_prefix: list[str] = ["git", "-C", str(repo_root)]
    if index_file is not None:
        env["GIT_INDEX_FILE"] = str(index_file)
        cmd_prefix.extend(("-c", "core.sparseCheckout=false", "-c", "index.sparse=false"))
    return subprocess.run(
        [*cmd_prefix, *args],
        input=data,
        capture_output=True,
        env=env,
        check=False,
    )


def _git(
    repo_root: Path,
    *args: str,
    data: bytes | None = None,
    index_file: Path | None = None,
    extra_env: dict[str, str] | None = None,
) -> bytes:
    """Run a Git command and return stdout bytes, raising `GitCommandError` on failure."""
    done = _run_git(repo_root, *args, data=data, index_file=index_file, extra_env=extra_env)
    if done.returncode != 0:
        detail = done.stderr.decode("utf-8", errors="replace").strip()
        raise GitCommandError(f"git {args[0]} failed (exit {done.returncode}): {detail}")
    return done.stdout


def _remote_default_branch(repo_root: Path, remote: str) -> str | None:
    """Read the remote's default branch name from `git ls-remote --symref <remote> HEAD`."""
    output = _git(repo_root, "ls-remote", "--symref", remote, "HEAD").decode("utf-8")
    for line in output.splitlines():
        if not line.startswith("ref: "):
            continue
        parts = line.split("\t", 1)
        if len(parts) == 2 and parts[1].strip() == "HEAD":
            target = parts[0].removeprefix("ref: ").strip()
            if target.startswith("refs/heads/"):
                return target.removeprefix("refs/heads/")
    return None


def remote_branch_tip(repo_root: Path, remote: str, branch: str) -> str | None:
    """Return the 40-hex commit SHA of `refs/heads/<branch>` on `remote`, or `None`."""
    ref = f"refs/heads/{branch}"
    output = _git(repo_root, "ls-remote", "--heads", remote, ref).decode("utf-8")
    for line in output.splitlines():
        parts = line.split("\t", 1)
        if len(parts) == 2 and parts[1].strip() == ref:
            return parts[0].strip()
    return None


def validate_target_branch(repo_root: Path, remote: str, branch: str) -> None:
    """Refuse `main`, full ref prefixes, or any branch matching the remote default branch."""
    if not branch or branch.lower() in _REFUSED_BRANCHES or branch.startswith("refs/"):
        raise RefusedBranchError(
            f"live telemetry refuses to target protected or malformed branch {branch!r}"
        )
    default_branch = _remote_default_branch(repo_root, remote)
    if default_branch is not None and branch == default_branch:
        raise RefusedBranchError(
            f"live telemetry refuses to target remote default branch {default_branch!r}"
        )


def _fetch_remote_tip(repo_root: Path, remote: str, branch: str) -> None:
    """Fetch the remote orphan branch tip into `FETCH_HEAD` without touching local refs."""
    _git(repo_root, "fetch", "--quiet", "--no-tags", remote, f"refs/heads/{branch}")


def _remote_blob(repo_root: Path, commit_sha: str, relpath: str) -> bytes | None:
    """Read one blob from a fetched commit tree, or `None` when absent."""
    done = _run_git(repo_root, "cat-file", "blob", f"{commit_sha}:{relpath}")
    if done.returncode != 0:
        return None
    return done.stdout


def _ledger_matches_remote(
    repo_root: Path,
    remote_tip: str,
    ledger_name: LedgerName,
    snapshot: live_snapshot.LiveSnapshotResult,
    remote_index: LiveIndex,
    files_by_key: dict[tuple[LedgerName, str], live_snapshot.LiveSnapshotFile],
) -> bool:
    """Whether one ledger's live entries match the remote tip semantically."""
    new_record = snapshot.index.ledgers[ledger_name]
    remote_record = remote_index.ledgers[ledger_name]
    if remote_record.compact_through != new_record.compact_through:
        return False
    if len(remote_record.days) != len(new_record.days):
        return False
    for new_day, remote_day in zip(new_record.days, remote_record.days, strict=True):
        if (
            new_day.covers != remote_day.covers
            or new_day.rows != remote_day.rows
            or new_day.set_aside != remote_day.set_aside
        ):
            return False
        if new_day.file_sha256 == remote_day.file_sha256 and new_day.bytes == remote_day.bytes:
            continue
        if not paths.is_planner_ledger(ledger_name):
            return False
        built_file = files_by_key[(ledger_name, new_day.covers)]
        remote_parquet = _remote_blob(repo_root, remote_tip, built_file.relpath)
        if remote_parquet is None:
            return False
        try:
            remote_content_sha256 = live_snapshot.parquet_content_sha256(remote_parquet)
        except ValueError:
            return False
        if remote_content_sha256 != built_file.content_sha256:
            return False
    return True


def _compare_snapshot_against_remote(
    repo_root: Path,
    remote_tip: str | None,
    snapshot: live_snapshot.LiveSnapshotResult,
) -> tuple[bool, int]:
    """Compare every ledger, counting changed content ledgers separately from run records."""
    excluded = live_snapshot.SELF_TELEMETRY_LEDGER
    new_names = set(snapshot.index.ledgers)
    content_count = len(new_names - {excluded})
    if remote_tip is None:
        return False, content_count

    raw_index = _remote_blob(repo_root, remote_tip, live_snapshot.LIVE_INDEX_RELPATH)
    if raw_index is None:
        return False, content_count
    try:
        remote_index = LiveIndex.from_json(raw_index.decode("utf-8"))
    except (UnicodeDecodeError, ValueError, StalePayloadError):
        return False, content_count

    if remote_index.max_tail_days != snapshot.index.max_tail_days:
        return False, content_count

    remote_names = set(remote_index.ledgers)
    files_by_key = {(item.ledger, item.covers): item for item in snapshot.files}
    changed = bool(remote_names - new_names)
    changed_present = 0
    for ledger_name in new_names:
        if ledger_name not in remote_names or not _ledger_matches_remote(
            repo_root, remote_tip, ledger_name, snapshot, remote_index, files_by_key
        ):
            changed = True
            if ledger_name is not excluded:
                changed_present += 1
    return not changed, changed_present


def _snapshot_is_unchanged(
    repo_root: Path,
    remote_tip: str,
    snapshot: live_snapshot.LiveSnapshotResult,
) -> bool:
    """Whether the newly built snapshot matches the remote tip semantically."""
    unchanged, _ = _compare_snapshot_against_remote(repo_root, remote_tip, snapshot)
    return unchanged


def _build_orphan_commit(
    repo_root: Path,
    output_dir: Path,
    snapshot: live_snapshot.LiveSnapshotResult,
    *,
    temp_dir: Path,
    today_str: str,
    commit_instant: datetime,
    commit_env: dict[str, str],
) -> tuple[str, str]:
    """Build a parentless single-commit tree using a private `GIT_INDEX_FILE`."""
    entries: list[tuple[str, Path]] = [(live_snapshot.LIVE_INDEX_RELPATH, snapshot.index_path)]
    entries.extend(
        (item.relpath, output_dir.joinpath(*item.relpath.split("/"))) for item in snapshot.files
    )
    entries.sort(key=lambda pair: pair[0])

    index_lines: list[str] = []
    for relpath, file_path in entries:
        oid = (
            _git(repo_root, "hash-object", "-w", "--stdin", data=file_path.read_bytes())
            .decode("ascii")
            .strip()
        )
        index_lines.append(f"100644 {oid}\t{relpath}\0")

    private_index = temp_dir / f"live-telemetry-{uuid4().hex}.index"
    try:
        _git(
            repo_root,
            "update-index",
            "-z",
            "--index-info",
            data="".join(index_lines).encode("utf-8"),
            index_file=private_index,
        )
        tree_sha = _git(repo_root, "write-tree", index_file=private_index).decode("ascii").strip()
    finally:
        private_index.unlink(missing_ok=True)
        Path(f"{private_index}.lock").unlink(missing_ok=True)

    ledger_count = len(snapshot.index.ledgers)
    file_count = len(snapshot.files)
    commit_epoch = f"{int(commit_instant.astimezone(UTC).timestamp())} +0000"
    message = (
        f"live-telemetry: snapshot {today_str} ({ledger_count} ledgers, {file_count} files)"
    )
    commit_sha = (
        _git(
            repo_root,
            "commit-tree",
            tree_sha,
            "-m",
            message,
            extra_env=commit_env | {
                "GIT_AUTHOR_DATE": commit_epoch,
                "GIT_COMMITTER_DATE": commit_epoch,
            },
        )
        .decode("ascii")
        .strip()
    )
    return tree_sha, commit_sha


def publish_live_telemetry(
    *,
    repo_root: Path = REPO_ROOT,
    remote: str = DEFAULT_REMOTE,
    today: date | str | None = None,
    dry_run: bool = False,
    branch_override: str | None = None,
    generated_at: datetime | None = None,
    result_file: Path | None = None,
    confirm_delivery: Callable[[LiveSnapshotInputs, str], None] | None = None,
) -> LivePublishResult:
    """Build the live snapshot and force-push a single parentless commit to `live_branch`."""
    started = time.monotonic()
    resolved_root = repo_root.resolve()
    config_dir = resolved_root / "config"
    state_dir = resolved_root / "state"
    app_config = AppConfig.from_json((config_dir / "idhazh.json").read_text(encoding="utf-8"))
    target_branch = app_config.ledger.live_branch if branch_override is None else branch_override
    max_tail_days = app_config.ledger.live_max_tail_days

    validate_target_branch(resolved_root, remote, target_branch)

    instant = datetime.now(UTC) if generated_at is None else generated_at.astimezone(UTC)
    today_date = (
        instant.date()
        if today is None
        else date.fromisoformat(today)
        if isinstance(today, str)
        else today
    )
    today_str = today_date.isoformat()

    with tempfile.TemporaryDirectory(prefix="idhazh-live-publish-") as temp_name:
        temp_dir = Path(temp_name)
        output_dir = temp_dir / "snapshot"
        snapshot = live_snapshot.build_live_snapshot(
            state_dir=state_dir,
            output_dir=output_dir,
            config_dir=config_dir,
            today=today_date,
            generated_at=instant,
            max_tail_days=max_tail_days,
        )

        def _emit(outcome: LivePublishResult) -> LivePublishResult:
            serialized = json.dumps(
                dataclasses.asdict(outcome), sort_keys=True, separators=(",", ":")
            )
            logger.info("%s", serialized)
            if result_file is not None:
                atomic_write.write_atomic(result_file, serialized + "\n")
            tip = outcome.commit_sha if outcome.status == "pushed" else outcome.previous_tip
            if confirm_delivery and snapshot.complete and tip and outcome.status != "dry-run":
                confirm_delivery(snapshot.inputs, tip)
            return outcome

        ledger_count = len(snapshot.index.ledgers)
        file_count = len(snapshot.files)
        excluded = live_snapshot.SELF_TELEMETRY_LEDGER
        non_self_files = [item for item in snapshot.files if item.ledger is not excluded]
        ledgers_packed = sum(1 for name in snapshot.index.ledgers if name is not excluded)
        files_packed = len(non_self_files)
        rows_packed = sum(item.rows for item in non_self_files)
        bytes_packed = sum(item.bytes for item in non_self_files)

        old_tip = remote_branch_tip(resolved_root, remote, target_branch)
        if old_tip is not None:
            _fetch_remote_tip(resolved_root, remote, target_branch)
        unchanged, ledgers_changed = _compare_snapshot_against_remote(
            resolved_root, old_tip, snapshot
        )
        if old_tip is not None and unchanged:
            return _emit(
                LivePublishResult(
                    event="live-telemetry-publish",
                    status="unchanged",
                    branch=target_branch,
                    remote=remote,
                    today=today_str,
                    max_tail_days=max_tail_days,
                    ledger_count=ledger_count,
                    file_count=file_count,
                    previous_tip=old_tip,
                    commit_sha=None,
                    tree_sha=None,
                    duration_ms=max(0, int((time.monotonic() - started) * 1000)),
                    consented_ledger_count=snapshot.consented_ledger_count,
                    ledgers_packed=ledgers_packed,
                    ledgers_changed=0,
                    files_packed=files_packed,
                    rows_packed=rows_packed,
                    bytes_packed=bytes_packed,
                    set_aside_count=snapshot.set_aside_count,
                    failed_ledger_count=snapshot.failed_ledger_count,
                )
            )

        if dry_run:
            return _emit(
                LivePublishResult(
                    event="live-telemetry-publish",
                    status="dry-run",
                    branch=target_branch,
                    remote=remote,
                    today=today_str,
                    max_tail_days=max_tail_days,
                    ledger_count=ledger_count,
                    file_count=file_count,
                    previous_tip=old_tip,
                    commit_sha=None,
                    tree_sha=None,
                    duration_ms=max(0, int((time.monotonic() - started) * 1000)),
                    consented_ledger_count=snapshot.consented_ledger_count,
                    ledgers_packed=ledgers_packed,
                    ledgers_changed=ledgers_changed,
                    files_packed=files_packed,
                    rows_packed=rows_packed,
                    bytes_packed=bytes_packed,
                    set_aside_count=snapshot.set_aside_count,
                    failed_ledger_count=snapshot.failed_ledger_count,
                )
            )

        commit_env = git_identity_env(load_publication_identity(resolved_root))
        tree_sha, commit_sha = _build_orphan_commit(
            resolved_root,
            output_dir,
            snapshot,
            temp_dir=temp_dir,
            today_str=today_str,
            commit_instant=instant,
            commit_env=commit_env,
        )
        lease = f"--force-with-lease=refs/heads/{target_branch}:{old_tip or ''}"
        _git(
            resolved_root,
            "push",
            "--no-thin",
            lease,
            remote,
            f"{commit_sha}:refs/heads/{target_branch}",
        )
        return _emit(
            LivePublishResult(
                event="live-telemetry-publish",
                status="pushed",
                branch=target_branch,
                remote=remote,
                today=today_str,
                max_tail_days=max_tail_days,
                ledger_count=ledger_count,
                file_count=file_count,
                previous_tip=old_tip,
                commit_sha=commit_sha,
                tree_sha=tree_sha,
                duration_ms=max(0, int((time.monotonic() - started) * 1000)),
                consented_ledger_count=snapshot.consented_ledger_count,
                ledgers_packed=ledgers_packed,
                ledgers_changed=ledgers_changed,
                files_packed=files_packed,
                rows_packed=rows_packed,
                bytes_packed=bytes_packed,
                set_aside_count=snapshot.set_aside_count,
                failed_ledger_count=snapshot.failed_ledger_count,
            )
        )


def _parse_args(argv: Sequence[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Build and publish the uncompacted live telemetry snapshot branch."
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Build and compare the live snapshot without creating a commit or pushing.",
    )
    parser.add_argument(
        "--today",
        default=None,
        help="UTC calendar day (YYYY-MM-DD) anchoring the tail window. Defaults to UTC today.",
    )
    parser.add_argument(
        "--repo-root",
        type=Path,
        default=REPO_ROOT,
        help="Checkout directory holding config/ and state/. Defaults to the repository root.",
    )
    parser.add_argument(
        "--remote",
        default=DEFAULT_REMOTE,
        help="Git remote name to query and push the orphan branch to. Defaults to origin.",
    )
    parser.add_argument(
        "--result-file",
        type=Path,
        default=None,
        help="Optional path to write the JSON LivePublishResult payload.",
    )
    return parser.parse_args(argv)


def main(argv: Sequence[str] | None = None) -> int:
    """CLI entry point configuring structured stderr logging once."""
    configure_command_logging(logging.INFO)
    args = _parse_args(argv)
    publish_live_telemetry(
        repo_root=args.repo_root,
        remote=args.remote,
        today=args.today,
        dry_run=args.dry_run,
        result_file=args.result_file,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
