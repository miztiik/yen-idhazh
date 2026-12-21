"""Can an automatic live telemetry run reuse the last confirmed snapshot?"""

from __future__ import annotations

import argparse
import hashlib
import json
import logging
import os
import re
import sys
from collections.abc import Sequence
from datetime import date
from importlib.metadata import version
from pathlib import Path
from typing import Final

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from idhazh.command_logging import configure_command_logging
from idhazh.contracts.app_config import AppConfig
from idhazh.ledger.live_snapshot_inputs import LiveSnapshotInputs, select_live_snapshot_inputs
from utilities import publish_live_telemetry as publisher
from utilities.publication_git import Repository

# Named Git objects cover the publisher and its Python and native writer inputs.
_REVISION_PATHS: Final = (
    ".gitattributes",
    ".github/actions/publication-runtime",
    ".github/workflows/live-telemetry.yml",
    "backend/idhazh",
    "backend/utilities",
    "config/data-delivery.json",
    "config/idhazh.json",
    "config/ledgers.json",
    "config/push-retry.json",
    "packages/common-contracts",
    "packages/data-delivery",
    "packages/ledger-file-writer",
    "pyproject.toml",
)
_OBJECT_ID: Final = re.compile(r"(?:[0-9a-f]{40}|[0-9a-f]{64})")
logger = logging.getLogger("idhazh.live_telemetry_delivery")


def _source_names(inputs: LiveSnapshotInputs) -> tuple[str, ...] | None:
    root = inputs.state_dir.parent
    data_paths = (path.relative_to(root).as_posix() for path in inputs.source_paths())
    sources = tuple(sorted({*_REVISION_PATHS, *data_paths}))
    for name in sources:
        path = root / name
        if path.resolve() != path:
            logger.warning("live telemetry cannot certify linked input path=%s", name)
            return None
    return sources


def _objects(git: Repository, commit: str, sources: tuple[str, ...]) -> tuple[str | None, ...]:
    if not _OBJECT_ID.fullmatch(commit):
        raise ValueError("live telemetry evidence requires a full Git commit ID")
    queries = tuple(f"{commit}:{name}" for name in sources)
    replies = git.git(
        "cat-file", "--batch-check=%(objectname)", data="\n".join((*queries, "")).encode()
    ).splitlines()
    if len(replies) != len(queries):
        raise RuntimeError("Git returned an incomplete live telemetry input inventory")
    objects: list[str | None] = []
    for query, reply in zip(queries, replies, strict=True):
        if reply == f"{query} missing":
            objects.append(None)
        elif _OBJECT_ID.fullmatch(reply):
            objects.append(reply)
        else:
            raise RuntimeError("Git returned an invalid live telemetry input object")
    return tuple(objects)


def _checkout_tip(git: Repository) -> str:
    return git.git("rev-parse", "--verify", "HEAD").strip()


def _key(
    inputs: LiveSnapshotInputs,
    live_tip: str,
    sources: tuple[str, ...],
    objects: tuple[str | None, ...],
) -> str:
    evidence = (
        inputs.today.isoformat(),
        inputs.max_tail_days,
        live_tip,
        sys.version_info[:3],
        tuple(version(package) for package in ("pyarrow", "pydantic", "pydantic-core")),
        tuple(zip(sources, objects, strict=True)),
    )
    encoded = json.dumps(evidence, separators=(",", ":")).encode()
    return f"live-telemetry-{hashlib.sha256(encoded).hexdigest()}"


def lookup_key(repo_root: Path, *, today: date | str | None = None) -> str | None:
    """Name the evidence required to skip a build from this fresh checkout."""
    root = repo_root.resolve()
    config_dir = root / "config"
    config = AppConfig.from_json((config_dir / "idhazh.json").read_text(encoding="utf-8"))
    branch = config.ledger.live_branch
    publisher.validate_target_branch(root, publisher.DEFAULT_REMOTE, branch)
    tip = publisher.remote_branch_tip(root, publisher.DEFAULT_REMOTE, branch)
    if tip is None:
        return None
    inputs = select_live_snapshot_inputs(
        state_dir=root / "state", config_dir=config_dir, today=today
    )
    sources = _source_names(inputs) if inputs.indexes_readable else None
    if sources is None:
        return None
    git = Repository(root)
    return _key(inputs, tip, sources, _objects(git, _checkout_tip(git), sources))


def publish_completed_run(
    repo_root: Path,
    *,
    record_base: str,
    record_commit: str,
    today: date | str | None = None,
) -> str | None:
    """Do the final pass and certify only the exact committed inputs it consumed."""
    git = Repository(repo_root.resolve())
    key: str | None = None

    def confirm(inputs: LiveSnapshotInputs, tip: str) -> None:
        nonlocal key
        if not record_base or not record_commit:
            return
        sources = _source_names(inputs)
        if sources is None:
            return
        head = _checkout_tip(git)
        # The record publisher overlays only this run's receipt on its chosen base.
        # The working checkout has that receipt, but none of any other new main data.
        if head != record_base and _objects(git, head, sources) != _objects(
            git, record_base, sources
        ):
            logger.info("live telemetry delivery not cached: inputs moved while recording the run")
            return
        key = _key(inputs, tip, sources, _objects(git, record_commit, sources))

    publisher.publish_live_telemetry(repo_root=git.repo, today=today, confirm_delivery=confirm)
    return key


def main(argv: Sequence[str] | None = None) -> int:
    configure_command_logging(logging.INFO)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operation", choices=("lookup", "publish-completed-run"))
    args = parser.parse_args(argv)
    if args.operation == "lookup":
        key = lookup_key(publisher.REPO_ROOT)
    else:
        key = publish_completed_run(
            publisher.REPO_ROOT,
            record_base=os.environ.get("LIVE_RECORD_BASE", ""),
            record_commit=os.environ.get("LIVE_RECORD_COMMIT", ""),
        )
    if key is not None:
        print(f"key={key}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
